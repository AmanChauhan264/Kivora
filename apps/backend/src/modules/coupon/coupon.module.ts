import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { minMoney, pctOf, roundMoney, toDecimal } from '../../utils/money';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';

export const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(3)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/, 'Coupon code may only contain uppercase letters, numbers, - and _'),
  discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
  discountValue: z.number().positive(),
  minOrderAmount: z.number().nonnegative().optional().nullable(),
  maxDiscountAmount: z.number().positive().optional().nullable(),
  storeId: z.string().uuid().optional().nullable(),
  usageLimit: z.number().int().positive().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  isActive: z.boolean().optional(),
});

export const updateCouponSchema = z.object({
  discountType: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']).optional(),
  discountValue: z.number().positive().optional(),
  minOrderAmount: z.number().nonnegative().optional().nullable(),
  maxDiscountAmount: z.number().positive().optional().nullable(),
  usageLimit: z.number().int().positive().optional().nullable(),
  expiresAt: z.string().datetime().optional().nullable(),
  isActive: z.boolean().optional(),
});

export const validateCouponSchema = z.object({
  code: z.string().trim().toUpperCase().min(1),
  storeSubtotals: z
    .array(
      z.object({
        storeId: z.string().uuid(),
        subtotal: z.number().nonnegative(),
      })
    )
    .min(1),
});

export interface CouponEvaluation {
  couponId: string;
  code: string;
  storeId: string | null;
  discountAmount: Prisma.Decimal;
  allocations: Map<string, Prisma.Decimal>;
}

export class CouponService {
  /**
   * Computes exact Decimal discount and per-store allocation without mutating usage count.
   */
  public static async evaluateForSubtotals(
    tx: Prisma.TransactionClient | typeof prisma,
    rawCode: string,
    storeSubtotals: Map<string, Prisma.Decimal>
  ): Promise<CouponEvaluation> {
    const code = rawCode.trim().toUpperCase();
    const coupon = await tx.coupon.findUnique({ where: { code } });

    if (!coupon || !coupon.isActive) {
      throw new NotFoundError(`Coupon "${code}" is invalid or inactive`, ErrorCode.BAD_REQUEST);
    }

    if (coupon.expiresAt && coupon.expiresAt <= new Date()) {
      throw new BadRequestError(`Coupon "${code}" has expired`, ErrorCode.BAD_REQUEST);
    }

    if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
      throw new ConflictError(
        `Coupon "${code}" usage limit has been reached`,
        ErrorCode.CONFLICT_ERROR
      );
    }

    // Determine eligible subtotal (store-scoped vs platform-wide)
    let eligibleTotal = new Prisma.Decimal(0);
    if (coupon.storeId) {
      const storeSubtotal = storeSubtotals.get(coupon.storeId);
      if (!storeSubtotal || storeSubtotal.lessThanOrEqualTo(0)) {
        throw new BadRequestError(
          `Coupon "${code}" is not applicable to the stores in your cart`,
          ErrorCode.BAD_REQUEST
        );
      }
      eligibleTotal = storeSubtotal;
    } else {
      for (const amt of storeSubtotals.values()) {
        eligibleTotal = eligibleTotal.plus(amt);
      }
    }

    if (coupon.minOrderAmount && eligibleTotal.lessThan(coupon.minOrderAmount)) {
      throw new BadRequestError(
        `Minimum eligible order amount of ${coupon.minOrderAmount.toFixed(2)} required for coupon "${code}"`,
        ErrorCode.BAD_REQUEST
      );
    }

    let discount =
      coupon.discountType === 'PERCENTAGE'
        ? pctOf(eligibleTotal, coupon.discountValue)
        : roundMoney(coupon.discountValue);

    if (coupon.maxDiscountAmount) {
      discount = minMoney(discount, coupon.maxDiscountAmount);
    }
    discount = minMoney(discount, eligibleTotal);

    const allocations = new Map<string, Prisma.Decimal>();
    if (coupon.storeId) {
      allocations.set(coupon.storeId, discount);
    } else if (eligibleTotal.greaterThan(0)) {
      const entries = [...storeSubtotals.entries()];
      let remaining = discount;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        const [sid, sub] = entry;
        if (i === entries.length - 1) {
          allocations.set(sid, roundMoney(remaining));
        } else {
          const share = roundMoney(discount.times(sub).dividedBy(eligibleTotal));
          allocations.set(sid, share);
          remaining = remaining.minus(share);
        }
      }
    }

    return {
      couponId: coupon.id,
      code: coupon.code,
      storeId: coupon.storeId,
      discountAmount: discount,
      allocations,
    };
  }

  /**
   * Atomically consumes one usage slot of a coupon inside a DB transaction.
   * Prevents concurrent usage-limit overrun via conditional UPDATE.
   */
  public static async consumeInTx(tx: Prisma.TransactionClient, couponId: string) {
    const affected = await tx.$executeRaw`
      UPDATE "Coupon"
      SET "usedCount" = "usedCount" + 1,
          "updatedAt" = NOW()
      WHERE "id" = ${couponId}
        AND "isActive" = true
        AND ("expiresAt" IS NULL OR "expiresAt" > NOW())
        AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")
    `;
    if (affected !== 1) {
      throw new ConflictError(
        'Coupon is no longer valid or its usage limit has been reached',
        ErrorCode.CONFLICT_ERROR
      );
    }
  }

  public static async create(
    input: z.infer<typeof createCouponSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    if (input.discountType === 'PERCENTAGE' && input.discountValue > 100) {
      throw new BadRequestError(
        'Percentage discount cannot exceed 100',
        ErrorCode.VALIDATION_ERROR
      );
    }

    let resolvedStoreId: string | null = null;
    if (actor.role === 'SELLER') {
      resolvedStoreId = actor.storeId ?? null;
      if (!resolvedStoreId) {
        throw new ForbiddenError('Seller store required', ErrorCode.SELLER_NOT_APPROVED);
      }
    } else if (actor.role === 'ADMIN') {
      resolvedStoreId = input.storeId ?? null;
      if (resolvedStoreId) {
        const store = await prisma.store.findUnique({ where: { id: resolvedStoreId } });
        if (!store) throw new NotFoundError('Store not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
    } else {
      throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
    }

    return prisma.coupon.create({
      data: {
        code: input.code,
        discountType: input.discountType,
        discountValue: input.discountValue,
        minOrderAmount: input.minOrderAmount ?? null,
        maxDiscountAmount: input.maxDiscountAmount ?? null,
        storeId: resolvedStoreId,
        usageLimit: input.usageLimit ?? null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        isActive: input.isActive ?? true,
      },
    });
  }

  public static async listForActor(actor: { userId: string; role: string; storeId?: string }) {
    if (actor.role === 'ADMIN') {
      return prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
    }
    return prisma.coupon.findMany({
      where: { storeId: actor.storeId },
      orderBy: { createdAt: 'desc' },
    });
  }

  public static async update(
    id: string,
    input: z.infer<typeof updateCouponSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    const existing = await prisma.coupon.findUnique({ where: { id } });
    if (!existing) throw new NotFoundError('Coupon not found', ErrorCode.RESOURCE_NOT_FOUND);

    if (actor.role !== 'ADMIN' && existing.storeId !== actor.storeId) {
      throw new ForbiddenError('You cannot modify this coupon', ErrorCode.FORBIDDEN_ACCESS);
    }

    const effectiveType = input.discountType ?? existing.discountType;
    const effectiveValue = input.discountValue ?? Number(existing.discountValue);
    if (effectiveType === 'PERCENTAGE' && effectiveValue > 100) {
      throw new BadRequestError(
        'Percentage discount cannot exceed 100',
        ErrorCode.VALIDATION_ERROR
      );
    }

    return prisma.coupon.update({
      where: { id },
      data: {
        ...(input.discountType !== undefined ? { discountType: input.discountType } : {}),
        ...(input.discountValue !== undefined ? { discountValue: input.discountValue } : {}),
        ...(input.minOrderAmount !== undefined ? { minOrderAmount: input.minOrderAmount } : {}),
        ...(input.maxDiscountAmount !== undefined
          ? { maxDiscountAmount: input.maxDiscountAmount }
          : {}),
        ...(input.usageLimit !== undefined ? { usageLimit: input.usageLimit } : {}),
        ...(input.expiresAt !== undefined
          ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

// Validate coupon against supplied store subtotals (preview only)
router.post(
  '/validate',
  validateBody(validateCouponSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const map = new Map<string, Prisma.Decimal>();
      for (const entry of req.body.storeSubtotals as Array<{ storeId: string; subtotal: number }>) {
        map.set(entry.storeId, toDecimal(entry.subtotal));
      }
      const evaluation = await CouponService.evaluateForSubtotals(prisma, req.body.code, map);
      ApiResponseBuilder.success(
        res,
        {
          code: evaluation.code,
          storeId: evaluation.storeId,
          discountAmount: evaluation.discountAmount.toFixed(2),
          allocations: Object.fromEntries(
            [...evaluation.allocations.entries()].map(([k, v]) => [k, v.toFixed(2)])
          ),
        },
        HttpStatus.OK,
        'Coupon is valid'
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user!.role === 'SELLER') {
      await new Promise<void>((resolve, reject) =>
        requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
      );
    } else if (req.user!.role !== 'ADMIN') {
      throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
    }
    const data = await CouponService.listForActor(req.user!);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Coupons retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/',
  validateBody(createCouponSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const data = await CouponService.create(req.body, req.user!);
      ApiResponseBuilder.success(res, data, HttpStatus.CREATED, 'Coupon created');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:couponId',
  validateBody(updateCouponSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const data = await CouponService.update(req.params.couponId!, req.body, req.user!);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Coupon updated');
    } catch (err) {
      next(err);
    }
  }
);

export const couponRoutes: Router = router;
