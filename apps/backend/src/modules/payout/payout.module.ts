import crypto from 'crypto';
import { z } from 'zod';
import { LedgerCategory, LedgerEntryType, Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { getPaymentConfig } from '../../config/payment';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { addMoney, roundMoney, subMoney, toDecimal } from '../../utils/money';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller, requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';
import { ACCOUNT_CODES, AccountingService } from '../accounting/accounting.module';

export const requestPayoutSchema = z.object({
  amount: z.number().positive(),
  bankAccountNumber: z.string().trim().min(6).max(32),
  bankIfscCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Invalid IFSC code format'),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const reviewPayoutSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(500).optional(),
});

export class PayoutService {
  /**
   * Lists seller payout requests (strictly scoped to authenticated seller's store).
   */
  public static async listForStore(storeId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const [total, payouts] = await prisma.$transaction([
      prisma.sellerPayout.count({ where: { storeId } }),
      prisma.sellerPayout.findMany({
        where: { storeId },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { payouts, meta: buildPaginationMeta(page, limit, total) };
  }

  /**
   * Requests a payout while strictly preventing concurrent requests from exceeding availableBalance.
   * Row-locks `StoreBalance` and subtracts open `PENDING`/`ELIGIBLE`/`PROCESSING` payouts.
   */
  public static async requestPayout(
    storeId: string,
    input: z.infer<typeof requestPayoutSchema>,
    headerIdempotencyKey?: string
  ) {
    const idempotencyKey = headerIdempotencyKey?.trim() || input.idempotencyKey?.trim() || null;

    if (idempotencyKey) {
      const existing = await prisma.sellerPayout.findUnique({
        where: { storeId_idempotencyKey: { storeId, idempotencyKey } },
      });
      if (existing) return { payout: existing, idempotentReplay: true };
    }

    const payout = await prisma.$transaction(async (tx) => {
      await tx.storeBalance.upsert({
        where: { storeId },
        create: { storeId },
        update: {},
      });

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          availableBalance: Prisma.Decimal;
          pendingSettlementBalance: Prisma.Decimal;
        }>
      >`
        SELECT "id", "availableBalance", "pendingSettlementBalance"
        FROM "StoreBalance"
        WHERE "storeId" = ${storeId}
        FOR UPDATE
      `;
      const bal = locked[0]!;

      const openPayouts = await tx.sellerPayout.findMany({
        where: { storeId, status: { in: ['PENDING', 'ELIGIBLE', 'PROCESSING'] } },
        select: { amount: true },
      });
      const reservedForPayout = openPayouts.reduce(
        (acc, p) => acc.plus(toDecimal(p.amount)),
        new Prisma.Decimal(0)
      );
      const effectiveAvailable = subMoney(bal.availableBalance, reservedForPayout);
      const requested = roundMoney(input.amount);

      if (requested.greaterThan(effectiveAvailable)) {
        throw new ConflictError(
          `Insufficient available balance: requested ${requested.toFixed(2)}, eligible available ${Prisma.Decimal.max(0, effectiveAvailable).toFixed(2)}`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      return tx.sellerPayout.create({
        data: {
          storeId,
          amount: requested,
          status: 'PENDING',
          bankAccountNumber: input.bankAccountNumber,
          bankIfscCode: input.bankIfscCode,
          idempotencyKey,
          isSimulated: false,
        },
      });
    });

    return { payout, idempotentReplay: false };
  }

  public static async listAdmin(query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const status =
      typeof query.status === 'string' &&
      ['PENDING', 'ELIGIBLE', 'PROCESSING', 'COMPLETED', 'FAILED'].includes(query.status)
        ? (query.status as 'PENDING' | 'ELIGIBLE' | 'PROCESSING' | 'COMPLETED' | 'FAILED')
        : undefined;

    const where = status ? { status } : {};
    const [total, payouts] = await prisma.$transaction([
      prisma.sellerPayout.count({ where }),
      prisma.sellerPayout.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { store: { select: { id: true, name: true, slug: true } } },
      }),
    ]);
    return { payouts, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async reviewPayout(payoutId: string, input: z.infer<typeof reviewPayoutSchema>) {
    const payout = await prisma.sellerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundError('Payout request not found', ErrorCode.RESOURCE_NOT_FOUND);
    if (payout.status !== 'PENDING') {
      throw new ConflictError(
        `Cannot review payout in status "${payout.status}"`,
        ErrorCode.CONFLICT_ERROR
      );
    }

    return prisma.sellerPayout.update({
      where: { id: payoutId },
      data:
        input.action === 'APPROVE'
          ? { status: 'ELIGIBLE', failureReason: null }
          : { status: 'FAILED', failureReason: input.reason ?? 'Rejected by administrator' },
    });
  }

  /**
   * Explicit DEVELOPMENT/TEST ONLY simulated payout settlement.
   * Hard-blocked in production; never performs real bank transfers or RazorpayX calls.
   * Posts balanced double-entry accounting:
   *   DEBIT  2010-SELLER-PAYABLE-<storeId>
   *   CREDIT 1020-PAYOUT-CLEARING
   */
  public static async simulateSettle(payoutId: string, currency = 'INR') {
    const cfg = getPaymentConfig();
    if (!cfg.allowSimulatedPayouts) {
      throw new ForbiddenError(
        'Simulated payout settlement is strictly disabled in production',
        ErrorCode.FORBIDDEN_ACCESS
      );
    }

    return prisma.$transaction(async (tx) => {
      const payout = await tx.sellerPayout.findUnique({
        where: { id: payoutId },
        include: { store: true },
      });
      if (!payout) throw new NotFoundError('Payout not found', ErrorCode.RESOURCE_NOT_FOUND);

      if (payout.status === 'COMPLETED') {
        return { payout, alreadyCompleted: true, simulated: true };
      }
      if (payout.status !== 'ELIGIBLE' && payout.status !== 'PENDING') {
        throw new ConflictError(
          `Cannot settle payout in status "${payout.status}"`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          availableBalance: Prisma.Decimal;
          pendingSettlementBalance: Prisma.Decimal;
          totalPaidOut: Prisma.Decimal;
        }>
      >`
        SELECT "id", "availableBalance", "pendingSettlementBalance", "totalPaidOut"
        FROM "StoreBalance"
        WHERE "storeId" = ${payout.storeId}
        FOR UPDATE
      `;
      const bal = locked[0];
      if (!bal || toDecimal(bal.availableBalance).lessThan(payout.amount)) {
        throw new ConflictError(
          'Store available balance is insufficient to settle this payout',
          ErrorCode.CONFLICT_ERROR
        );
      }

      const core = await AccountingService.ensureCoreAccounts(tx, currency);
      const sellerAcct = await AccountingService.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.sellerPayable(payout.storeId),
        name: `Seller Payable - ${payout.store.name}`,
        type: 'LIABILITY',
        currency,
        storeId: payout.storeId,
      });

      const { transaction } = await AccountingService.postJournalTransaction(tx, {
        referenceKey: `PAYOUT_SIM_${payout.id}`,
        description: `SIMULATED payout settlement for store ${payout.store.name}`,
        currency,
        source: 'PAYOUT_SIMULATED',
        entries: [
          { accountId: sellerAcct.id, direction: 'DEBIT', amount: payout.amount, currency },
          {
            accountId: core.payoutClearing.id,
            direction: 'CREDIT',
            amount: payout.amount,
            currency,
          },
        ],
      });

      const nextAvailable = subMoney(bal.availableBalance, payout.amount);
      const nextPaidOut = addMoney(bal.totalPaidOut, payout.amount);

      await tx.storeBalance.update({
        where: { id: bal.id },
        data: { availableBalance: nextAvailable, totalPaidOut: nextPaidOut },
      });

      await tx.sellerLedgerEntry.create({
        data: {
          storeId: payout.storeId,
          payoutId: payout.id,
          journalTransactionId: transaction.id,
          type: LedgerEntryType.PAYOUT,
          category: LedgerCategory.PAYOUT_DISBURSEMENT,
          amount: payout.amount,
          balanceAfter: addMoney(nextAvailable, bal.pendingSettlementBalance),
          description: `SIMULATED payout settlement (dev/test only)`,
          referenceId: `LEDGER_PAYOUT_${payout.id}`,
        },
      });

      const completed = await tx.sellerPayout.update({
        where: { id: payout.id },
        data: {
          status: 'COMPLETED',
          isSimulated: true,
          bankReferenceNumber: `SIMUTR-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
          processedAt: new Date(),
        },
      });

      return { payout: completed, alreadyCompleted: false, simulated: true };
    });
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

// Seller routes
router.get(
  '/me',
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { payouts, meta } = await PayoutService.listForStore(
        req.user!.storeId!,
        req.query as Record<string, unknown>
      );
      ApiResponseBuilder.success(res, payouts, HttpStatus.OK, 'Seller payouts retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/request',
  requireApprovedSeller,
  validateBody(requestPayoutSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const headerKey =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key']
          : undefined;
      const result = await PayoutService.requestPayout(req.user!.storeId!, req.body, headerKey);
      ApiResponseBuilder.success(
        res,
        result,
        result.idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED,
        result.idempotentReplay ? 'Existing payout request returned' : 'Payout request created'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Admin routes
router.get(
  '/admin/all',
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { payouts, meta } = await PayoutService.listAdmin(req.query as Record<string, unknown>);
      ApiResponseBuilder.success(res, payouts, HttpStatus.OK, 'All payouts retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:payoutId/review',
  requireRole('ADMIN'),
  validateBody(reviewPayoutSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await PayoutService.reviewPayout(req.params.payoutId!, req.body);
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Payout reviewed');
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:payoutId/simulate-settle',
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await PayoutService.simulateSettle(req.params.payoutId!);
      ApiResponseBuilder.success(
        res,
        result,
        HttpStatus.OK,
        'Simulated payout settlement processed'
      );
    } catch (err) {
      next(err);
    }
  }
);

export const payoutRoutes: Router = router;
