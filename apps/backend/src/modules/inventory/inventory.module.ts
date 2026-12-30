import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { getCommerceConfig } from '../../config/commerce';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller, requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';

export const adjustInventorySchema = z.object({
  quantity: z.number().int().nonnegative(),
  lowStockThreshold: z.number().int().nonnegative().optional(),
});

export const deltaInventorySchema = z.object({
  delta: z.number().int(),
  lowStockThreshold: z.number().int().nonnegative().optional(),
});

export class InventoryService {
  /**
   * Look up authoritative inventory for a variant (including derived availableQuantity).
   */
  public static async getByVariant(variantId: string) {
    const item = await prisma.inventoryItem.findUnique({
      where: { variantId },
      include: {
        variant: {
          select: { id: true, sku: true, productId: true, product: { select: { storeId: true } } },
        },
      },
    });
    if (!item) {
      throw new NotFoundError(
        'Inventory record not found for variant',
        ErrorCode.RESOURCE_NOT_FOUND
      );
    }
    return {
      ...item,
      availableQuantity: item.quantity - item.reservedQuantity,
    };
  }

  /**
   * Sets physical on-hand stock while strictly preserving active reservations:
   * new physical quantity must be >= reservedQuantity.
   */
  public static async setQuantity(
    variantId: string,
    input: z.infer<typeof adjustInventorySchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    return prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findUnique({
        where: { id: variantId },
        include: { product: { select: { storeId: true } } },
      });
      if (!variant) {
        throw new NotFoundError('Product variant not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      if (actor.role !== 'ADMIN' && (!actor.storeId || variant.product.storeId !== actor.storeId)) {
        throw new ForbiddenError(
          'Access denied: variant does not belong to your store',
          ErrorCode.UNAUTHORIZED_STORE_ACCESS
        );
      }

      // Lock inventory row if it exists
      const existingRows = await tx.$queryRaw<
        Array<{ id: string; quantity: number; reservedQuantity: number; lowStockThreshold: number }>
      >`
        SELECT "id", "quantity", "reservedQuantity", "lowStockThreshold"
        FROM "InventoryItem"
        WHERE "variantId" = ${variantId}
        FOR UPDATE
      `;
      const existing = existingRows[0];

      if (!existing) {
        const created = await tx.inventoryItem.create({
          data: {
            variantId,
            quantity: input.quantity,
            reservedQuantity: 0,
            lowStockThreshold: input.lowStockThreshold ?? 5,
          },
        });
        return { ...created, availableQuantity: created.quantity };
      }

      if (input.quantity < existing.reservedQuantity) {
        throw new ConflictError(
          `Cannot set stock to ${input.quantity}: ${existing.reservedQuantity} units are currently reserved`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const updated = await tx.inventoryItem.update({
        where: { id: existing.id },
        data: {
          quantity: input.quantity,
          ...(input.lowStockThreshold !== undefined
            ? { lowStockThreshold: input.lowStockThreshold }
            : {}),
        },
      });
      return {
        ...updated,
        availableQuantity: updated.quantity - updated.reservedQuantity,
      };
    });
  }

  /**
   * Adjusts physical stock by a signed delta inside a row lock while preserving invariants.
   */
  public static async adjustByDelta(
    variantId: string,
    input: z.infer<typeof deltaInventorySchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    return prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.findUnique({
        where: { id: variantId },
        include: { product: { select: { storeId: true } } },
      });
      if (!variant) {
        throw new NotFoundError('Product variant not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      if (actor.role !== 'ADMIN' && (!actor.storeId || variant.product.storeId !== actor.storeId)) {
        throw new ForbiddenError(
          'Access denied: variant does not belong to your store',
          ErrorCode.UNAUTHORIZED_STORE_ACCESS
        );
      }

      const rows = await tx.$queryRaw<
        Array<{ id: string; quantity: number; reservedQuantity: number }>
      >`
        SELECT "id", "quantity", "reservedQuantity"
        FROM "InventoryItem"
        WHERE "variantId" = ${variantId}
        FOR UPDATE
      `;
      const existing = rows[0];
      if (!existing) {
        throw new NotFoundError('Inventory record not initialized', ErrorCode.RESOURCE_NOT_FOUND);
      }

      const nextQty = existing.quantity + input.delta;
      if (nextQty < 0 || nextQty < existing.reservedQuantity) {
        throw new ConflictError(
          `Adjustment would result in invalid stock (${nextQty}) with ${existing.reservedQuantity} reserved`,
          ErrorCode.INSUFFICIENT_STOCK
        );
      }

      const updated = await tx.inventoryItem.update({
        where: { id: existing.id },
        data: {
          quantity: nextQty,
          ...(input.lowStockThreshold !== undefined
            ? { lowStockThreshold: input.lowStockThreshold }
            : {}),
        },
      });
      return {
        ...updated,
        availableQuantity: updated.quantity - updated.reservedQuantity,
      };
    });
  }

  /**
   * Atomically reserves stock inside an existing Prisma transaction.
   * Uses conditional UPDATE (`quantity - reservedQuantity >= requested`) under row-level lock
   * so concurrent checkouts can never oversell.
   */
  public static async reserveInTx(
    tx: Prisma.TransactionClient,
    params: { variantId: string; quantity: number; orderId?: string; ttlMinutes?: number }
  ) {
    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      throw new BadRequestError(
        'Reservation quantity must be a positive integer',
        ErrorCode.VALIDATION_ERROR
      );
    }

    const updatedCount = await tx.$executeRaw`
      UPDATE "InventoryItem"
      SET "reservedQuantity" = "reservedQuantity" + ${params.quantity},
          "updatedAt" = NOW()
      WHERE "variantId" = ${params.variantId}
        AND ("quantity" - "reservedQuantity") >= ${params.quantity}
    `;

    if (updatedCount !== 1) {
      throw new ConflictError(
        `Insufficient available stock for variant ${params.variantId}`,
        ErrorCode.INSUFFICIENT_STOCK
      );
    }

    const ttlMinutes = params.ttlMinutes ?? getCommerceConfig().reservationTtlMinutes;
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

    return tx.inventoryReservation.create({
      data: {
        variantId: params.variantId,
        orderId: params.orderId ?? null,
        quantity: params.quantity,
        status: 'ACTIVE',
        expiresAt,
      },
    });
  }

  /**
   * Releases an ACTIVE reservation idempotently (cannot be released twice).
   */
  public static async releaseInTx(tx: Prisma.TransactionClient, reservationId: string) {
    const updated = await tx.inventoryReservation.updateMany({
      where: { id: reservationId, status: 'ACTIVE' },
      data: { status: 'RELEASED' },
    });

    if (updated.count !== 1) {
      return false;
    }

    const reservation = await tx.inventoryReservation.findUniqueOrThrow({
      where: { id: reservationId },
    });

    await tx.$executeRaw`
      UPDATE "InventoryItem"
      SET "reservedQuantity" = GREATEST(0, "reservedQuantity" - ${reservation.quantity}),
          "updatedAt" = NOW()
      WHERE "variantId" = ${reservation.variantId}
    `;
    return true;
  }

  /**
   * Commits an ACTIVE reservation permanently (decrements physical quantity & reservedQuantity).
   * Cannot be confirmed twice.
   */
  public static async commitInTx(tx: Prisma.TransactionClient, reservationId: string) {
    const updated = await tx.inventoryReservation.updateMany({
      where: { id: reservationId, status: 'ACTIVE' },
      data: { status: 'COMMITTED' },
    });
    if (updated.count !== 1) {
      throw new ConflictError(
        `Reservation ${reservationId} is not ACTIVE and cannot be committed`,
        ErrorCode.CONFLICT_ERROR
      );
    }

    const reservation = await tx.inventoryReservation.findUniqueOrThrow({
      where: { id: reservationId },
    });

    const decremented = await tx.$executeRaw`
      UPDATE "InventoryItem"
      SET "quantity" = "quantity" - ${reservation.quantity},
          "reservedQuantity" = "reservedQuantity" - ${reservation.quantity},
          "updatedAt" = NOW()
      WHERE "variantId" = ${reservation.variantId}
        AND "quantity" >= ${reservation.quantity}
        AND "reservedQuantity" >= ${reservation.quantity}
    `;
    if (decremented !== 1) {
      throw new ConflictError(
        `Inventory invariant violated while committing reservation ${reservationId}`,
        ErrorCode.INSUFFICIENT_STOCK
      );
    }
    return true;
  }

  /**
   * Releases all ACTIVE reservations linked to an orderId inside a transaction.
   */
  public static async releaseByOrderInTx(tx: Prisma.TransactionClient, orderId: string) {
    const active = await tx.inventoryReservation.findMany({
      where: { orderId, status: 'ACTIVE' },
      select: { id: true },
    });
    let releasedCount = 0;
    for (const r of active) {
      if (await this.releaseInTx(tx, r.id)) {
        releasedCount += 1;
      }
    }
    return releasedCount;
  }

  /**
   * Restores physical stock for cancelled items that had already been committed.
   */
  public static async restoreCommittedStockInTx(
    tx: Prisma.TransactionClient,
    items: Array<{ variantId: string | null; quantity: number }>
  ) {
    for (const item of items) {
      if (!item.variantId || item.quantity <= 0) continue;
      await tx.$executeRaw`
        UPDATE "InventoryItem"
        SET "quantity" = "quantity" + ${item.quantity},
            "updatedAt" = NOW()
        WHERE "variantId" = ${item.variantId}
      `;
    }
  }

  /**
   * Sweeps expired ACTIVE reservations, transitions them to EXPIRED, releases reservedQuantity,
   * and marks associated PENDING_PAYMENT orders as EXPIRED. Safe to run repeatedly.
   */
  public static async expireOverdueReservations(limit = 100) {
    const now = new Date();
    const expiredIds = await prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<
        Array<{ id: string; variantId: string; quantity: number; orderId: string | null }>
      >`
        SELECT "id", "variantId", "quantity", "orderId"
        FROM "InventoryReservation"
        WHERE "status" = 'ACTIVE'
          AND "expiresAt" <= ${now}
        ORDER BY "expiresAt" ASC
        LIMIT ${Math.max(1, Math.min(500, limit))}
        FOR UPDATE SKIP LOCKED
      `;

      const affectedOrders = new Set<string>();
      for (const r of due) {
        const updated = await tx.inventoryReservation.updateMany({
          where: { id: r.id, status: 'ACTIVE' },
          data: { status: 'EXPIRED' },
        });
        if (updated.count === 1) {
          await tx.$executeRaw`
            UPDATE "InventoryItem"
            SET "reservedQuantity" = GREATEST(0, "reservedQuantity" - ${r.quantity}),
                "updatedAt" = NOW()
            WHERE "variantId" = ${r.variantId}
          `;
          if (r.orderId) affectedOrders.add(r.orderId);
        }
      }

      if (affectedOrders.size > 0) {
        const orderIds = [...affectedOrders];
        await tx.order.updateMany({
          where: { id: { in: orderIds }, status: 'PENDING_PAYMENT' },
          data: { status: 'EXPIRED' },
        });
        await tx.sellerOrder.updateMany({
          where: { orderId: { in: orderIds }, status: 'PENDING_PAYMENT' },
          data: {
            status: 'CANCELLED',
            cancelledAt: now,
            cancellationReason: 'Reservation expired',
          },
        });
      }

      return due.map((d) => d.id);
    });

    return { expiredCount: expiredIds.length, reservationIds: expiredIds };
  }
}

const router: Router = Router();

// Seller list all inventory records for own store (paginated, supports q & lowStock=true)
router.get(
  '/seller/me',
  authenticateAccessToken,
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = req.user!.storeId!;
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const lowStockOnly = req.query.lowStock === 'true';

      const where: Prisma.InventoryItemWhereInput = {
        variant: {
          product: { storeId, isDeleted: false },
          ...(q
            ? {
                OR: [
                  { sku: { contains: q, mode: 'insensitive' } },
                  { product: { name: { contains: q, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
      };

      const rows = await prisma.inventoryItem.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              price: true,
              isAvailable: true,
              productId: true,
              attributes: true,
              product: { select: { id: true, name: true, status: true, images: { take: 1 } } },
            },
          },
        },
      });

      const enriched = rows
        .map((item) => ({
          ...item,
          availableQuantity: Math.max(0, item.quantity - item.reservedQuantity),
        }))
        .filter((item) => (lowStockOnly ? item.availableQuantity <= item.lowStockThreshold : true));

      const total = enriched.length;
      const paged = enriched.slice(skip, skip + limit);

      ApiResponseBuilder.success(
        res,
        paged,
        HttpStatus.OK,
        'Seller inventory retrieved',
        buildPaginationMeta(page, limit, total)
      );
    } catch (err) {
      next(err);
    }
  }
);

// Lookup inventory (public available stock summary)
router.get('/:variantId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const item = await InventoryService.getByVariant(req.params.variantId!);
    ApiResponseBuilder.success(res, item, HttpStatus.OK, 'Inventory retrieved');
  } catch (err) {
    next(err);
  }
});

// Set physical stock (approved seller own store or admin)
router.put(
  '/:variantId',
  authenticateAccessToken,
  validateBody(adjustInventorySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const updated = await InventoryService.setQuantity(
        req.params.variantId!,
        req.body,
        req.user!
      );
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Inventory updated');
    } catch (err) {
      next(err);
    }
  }
);

// Adjust stock by delta
router.patch(
  '/:variantId/adjust',
  authenticateAccessToken,
  validateBody(deltaInventorySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const updated = await InventoryService.adjustByDelta(
        req.params.variantId!,
        req.body,
        req.user!
      );
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Inventory adjusted');
    } catch (err) {
      next(err);
    }
  }
);

// Admin trigger expiration sweep
router.post(
  '/expire-overdue',
  authenticateAccessToken,
  requireRole('ADMIN'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await InventoryService.expireOverdueReservations();
      ApiResponseBuilder.success(res, result, HttpStatus.OK, 'Expired reservations processed');
    } catch (err) {
      next(err);
    }
  }
);

export const inventoryRoutes: Router = router;
