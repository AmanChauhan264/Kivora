import {
  AccountType,
  EntryDirection,
  LedgerCategory,
  LedgerEntryType,
  Prisma,
} from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors';
import { addMoney, roundMoney, subMoney, toDecimal } from '../../utils/money';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller, requireRole } from '../../middleware/authorize';

/**
 * Kivora Chart of Accounts (MVP Settlement Clearing Model — NOT a statutory banking escrow).
 * Double-entry convention:
 *   DEBIT  = increases ASSET / EXPENSE, decreases LIABILITY / REVENUE
 *   CREDIT = increases LIABILITY / REVENUE, decreases ASSET / EXPENSE
 */
export const ACCOUNT_CODES = {
  PLATFORM_CLEARING: '1010-PLATFORM-CLEARING', // ASSET: Funds collected via payment gateway
  PAYOUT_CLEARING: '1020-PAYOUT-CLEARING', // ASSET: Outbound payout settlement bank clearing
  TAX_PAYABLE: '2020-TAX-PAYABLE', // LIABILITY: Output tax collected on orders
  COMMISSION_GST_PAYABLE: '2030-COMMISSION-GST-PAYABLE', // LIABILITY: GST charged on platform commission
  PLATFORM_COMMISSION: '4010-PLATFORM-COMMISSION', // REVENUE: Gross commission fee revenue
  SHIPPING_REVENUE: '4020-SHIPPING-REVENUE', // REVENUE: Collected shipping fee allocation
  PLATFORM_DISCOUNT_EXPENSE: '5020-PLATFORM-DISCOUNT', // EXPENSE: Platform-funded coupon discount subsidy
  REFUND_CONTRA_CLEARING: '2040-REFUND-LIABILITY', // LIABILITY/CONTRA: Customer refund payable/disbursed
  sellerPayable: (storeId: string) => `2010-SELLER-PAYABLE-${storeId}`, // LIABILITY: Amount owed to seller
};

export interface JournalLineInput {
  accountId: string;
  direction: EntryDirection;
  amount: Prisma.Decimal | string | number;
  currency: string;
}

export interface PostJournalInput {
  referenceKey: string;
  description: string;
  currency: string;
  source: string;
  reversalOfId?: string;
  entries: JournalLineInput[];
}

export class AccountingService {
  /**
   * Idempotently ensures a system or store-specific FinancialAccount exists.
   */
  public static async ensureAccount(
    tx: Prisma.TransactionClient,
    params: {
      accountNumber: string;
      name: string;
      type: AccountType;
      currency: string;
      storeId?: string | null;
    }
  ) {
    const existing = await tx.financialAccount.findUnique({
      where: { accountNumber: params.accountNumber },
    });
    if (existing) {
      if (existing.currency !== params.currency) {
        throw new ConflictError(
          `Account ${params.accountNumber} currency mismatch (expected ${existing.currency}, got ${params.currency})`,
          ErrorCode.CONFLICT_ERROR
        );
      }
      return existing;
    }
    return tx.financialAccount.create({
      data: {
        accountNumber: params.accountNumber,
        name: params.name,
        type: params.type,
        currency: params.currency,
        storeId: params.storeId ?? null,
        isActive: true,
      },
    });
  }

  public static async ensureCoreAccounts(tx: Prisma.TransactionClient, currency: string) {
    const [
      platformClearing,
      payoutClearing,
      taxPayable,
      commissionGstPayable,
      platformCommission,
      shippingRevenue,
      platformDiscountExpense,
    ] = await Promise.all([
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.PLATFORM_CLEARING,
        name: 'Platform Payment Settlement Clearing',
        type: 'ASSET',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.PAYOUT_CLEARING,
        name: 'Platform Outbound Payout Clearing',
        type: 'ASSET',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.TAX_PAYABLE,
        name: 'Order Output Tax Payable',
        type: 'LIABILITY',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.COMMISSION_GST_PAYABLE,
        name: 'GST on Platform Commission Payable',
        type: 'LIABILITY',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.PLATFORM_COMMISSION,
        name: 'Platform Commission Revenue',
        type: 'REVENUE',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.SHIPPING_REVENUE,
        name: 'Platform Shipping Clearing Revenue',
        type: 'REVENUE',
        currency,
      }),
      this.ensureAccount(tx, {
        accountNumber: ACCOUNT_CODES.PLATFORM_DISCOUNT_EXPENSE,
        name: 'Promotional Discount Expense',
        type: 'EXPENSE',
        currency,
      }),
    ]);

    return {
      platformClearing,
      payoutClearing,
      taxPayable,
      commissionGstPayable,
      platformCommission,
      shippingRevenue,
      platformDiscountExpense,
    };
  }

  /**
   * Posts a balanced, immutable double-entry JournalTransaction inside an existing Prisma tx.
   * Idempotent on `referenceKey`: if a transaction with that referenceKey already exists,
   * returns `{ transaction, duplicate: true }` without inserting duplicate entries.
   */
  public static async postJournalTransaction(
    tx: Prisma.TransactionClient,
    input: PostJournalInput
  ) {
    const existing = await tx.journalTransaction.findUnique({
      where: { referenceKey: input.referenceKey },
      include: { entries: true },
    });
    if (existing) {
      return { transaction: existing, duplicate: true };
    }

    if (input.entries.length < 2) {
      throw new BadRequestError(
        'Journal transaction must contain at least two entries',
        ErrorCode.BAD_REQUEST
      );
    }

    const netByCurrency = new Map<string, Prisma.Decimal>();
    const normalizedEntries: Array<{
      accountId: string;
      direction: EntryDirection;
      amount: Prisma.Decimal;
      currency: string;
    }> = [];

    for (const line of input.entries) {
      const amount = roundMoney(line.amount);
      if (amount.lessThanOrEqualTo(0)) {
        throw new BadRequestError(
          'Journal entry amount must be strictly positive',
          ErrorCode.VALIDATION_ERROR
        );
      }
      if (line.currency !== input.currency) {
        throw new BadRequestError(
          `Journal entry currency (${line.currency}) must match transaction currency (${input.currency})`,
          ErrorCode.VALIDATION_ERROR
        );
      }

      const signed = line.direction === 'DEBIT' ? amount : amount.negated();
      const prev = netByCurrency.get(line.currency) ?? new Prisma.Decimal(0);
      netByCurrency.set(line.currency, prev.plus(signed));
      normalizedEntries.push({
        accountId: line.accountId,
        direction: line.direction,
        amount,
        currency: line.currency,
      });
    }

    for (const [currency, net] of netByCurrency.entries()) {
      if (!net.isZero()) {
        throw new BadRequestError(
          `Journal transaction is unbalanced for currency ${currency}: net difference = ${net.toFixed(2)}`,
          ErrorCode.BAD_REQUEST
        );
      }
    }

    const created = await tx.journalTransaction.create({
      data: {
        referenceKey: input.referenceKey,
        description: input.description,
        currency: input.currency,
        source: input.source,
        reversalOfId: input.reversalOfId ?? null,
        entries: {
          create: normalizedEntries,
        },
      },
      include: { entries: true },
    });

    return { transaction: created, duplicate: false };
  }

  /**
   * Reverses a previously posted JournalTransaction by creating a mirrored balanced entry
   * (never updates or deletes historical entries).
   */
  public static async reverseJournalTransaction(
    tx: Prisma.TransactionClient,
    originalTransactionId: string,
    referenceKey: string,
    reason: string
  ) {
    const original = await tx.journalTransaction.findUnique({
      where: { id: originalTransactionId },
      include: { entries: true },
    });
    if (!original) {
      throw new NotFoundError(
        'Original journal transaction not found',
        ErrorCode.RESOURCE_NOT_FOUND
      );
    }

    return this.postJournalTransaction(tx, {
      referenceKey,
      description: `Reversal of ${original.referenceKey}: ${reason}`,
      currency: original.currency,
      source: 'REVERSAL',
      reversalOfId: original.id,
      entries: original.entries.map((e) => ({
        accountId: e.accountId,
        direction: e.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
        amount: e.amount,
        currency: e.currency,
      })),
    });
  }

  /**
   * Posts balanced double-entry accounting for a captured order payment and updates
   * StoreBalance + SellerLedgerEntry projections idempotently.
   *
   * Entry structure per captured order:
   *   DEBIT  Platform Clearing                 = capturedAmount
   *   DEBIT  Promotional Discount Expense      = discountAmount (if > 0)
   *   CREDIT Seller Payable (per store)        = sellerEarnings
   *   CREDIT Platform Commission Revenue       = sum(platformFee)
   *   CREDIT Commission GST Payable            = sum(commissionGst)
   *   CREDIT Shipping Revenue                  = sum(shippingFee)
   *   CREDIT Order Output Tax Payable          = sum(tax)
   *   (Any sub-cent/residual difference is allocated deterministically to Shipping/Commission.)
   */
  public static async recordOrderCaptureAccounting(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      orderNumber: string;
      paymentId: string;
      capturedAmount: Prisma.Decimal;
      currency: string;
    }
  ) {
    const referenceKey = `ORDER_CAPTURE_${params.orderId}`;
    const existingTx = await tx.journalTransaction.findUnique({
      where: { referenceKey },
      include: { entries: true },
    });
    if (existingTx) {
      return { transaction: existingTx, duplicate: true };
    }

    const order = await tx.order.findUniqueOrThrow({
      where: { id: params.orderId },
      include: {
        sellerOrders: {
          orderBy: { createdAt: 'asc' },
          include: { items: true, store: true },
        },
      },
    });

    const core = await this.ensureCoreAccounts(tx, params.currency);
    const entries: JournalLineInput[] = [];

    const capturedAmt = roundMoney(params.capturedAmount);
    const discountAmt = roundMoney(order.discountAmount);

    entries.push({
      accountId: core.platformClearing.id,
      direction: 'DEBIT',
      amount: capturedAmt,
      currency: params.currency,
    });
    if (discountAmt.greaterThan(0)) {
      entries.push({
        accountId: core.platformDiscountExpense.id,
        direction: 'DEBIT',
        amount: discountAmt,
        currency: params.currency,
      });
    }

    const totalDebit = addMoney(capturedAmt, discountAmt);
    let totalCredit = new Prisma.Decimal(0);

    let totalCommission = new Prisma.Decimal(0);
    let totalCommissionGst = new Prisma.Decimal(0);
    let totalShipping = new Prisma.Decimal(0);
    let totalTax = new Prisma.Decimal(0);

    const sellerCredits: Array<{
      storeId: string;
      storeName: string;
      sellerOrderId: string;
      earnings: Prisma.Decimal;
      platformFee: Prisma.Decimal;
      commissionGst: Prisma.Decimal;
    }> = [];

    for (const so of order.sellerOrders) {
      const earnings = roundMoney(so.sellerEarnings);
      const fee = roundMoney(so.platformFee);
      const feeGst = roundMoney(so.commissionGst);
      const shipping = roundMoney(so.shippingFee);
      const tax = so.items.reduce(
        (acc, item) => acc.plus(toDecimal(item.tax)),
        new Prisma.Decimal(0)
      );

      totalCommission = addMoney(totalCommission, fee);
      totalCommissionGst = addMoney(totalCommissionGst, feeGst);
      totalShipping = addMoney(totalShipping, shipping);
      totalTax = addMoney(totalTax, tax);

      if (earnings.greaterThan(0)) {
        const sellerAcct = await this.ensureAccount(tx, {
          accountNumber: ACCOUNT_CODES.sellerPayable(so.storeId),
          name: `Seller Payable - ${so.store.name}`,
          type: 'LIABILITY',
          currency: params.currency,
          storeId: so.storeId,
        });
        entries.push({
          accountId: sellerAcct.id,
          direction: 'CREDIT',
          amount: earnings,
          currency: params.currency,
        });
        totalCredit = addMoney(totalCredit, earnings);
      }

      sellerCredits.push({
        storeId: so.storeId,
        storeName: so.store.name,
        sellerOrderId: so.id,
        earnings,
        platformFee: fee,
        commissionGst: feeGst,
      });
    }

    // Reconcile any rounding residual deterministically into platform commission (or shipping)
    const preResidualCredits = addMoney(
      totalCredit,
      addMoney(addMoney(totalCommission, totalCommissionGst), addMoney(totalShipping, totalTax))
    );
    const residual = subMoney(totalDebit, preResidualCredits);
    if (!residual.isZero()) {
      const adjustedCommission = addMoney(totalCommission, residual);
      if (adjustedCommission.greaterThanOrEqualTo(0)) {
        totalCommission = adjustedCommission;
      } else {
        totalShipping = addMoney(totalShipping, residual);
      }
    }

    if (totalCommission.greaterThan(0)) {
      entries.push({
        accountId: core.platformCommission.id,
        direction: 'CREDIT',
        amount: totalCommission,
        currency: params.currency,
      });
    }
    if (totalCommissionGst.greaterThan(0)) {
      entries.push({
        accountId: core.commissionGstPayable.id,
        direction: 'CREDIT',
        amount: totalCommissionGst,
        currency: params.currency,
      });
    }
    if (totalShipping.greaterThan(0)) {
      entries.push({
        accountId: core.shippingRevenue.id,
        direction: 'CREDIT',
        amount: totalShipping,
        currency: params.currency,
      });
    }
    if (totalTax.greaterThan(0)) {
      entries.push({
        accountId: core.taxPayable.id,
        direction: 'CREDIT',
        amount: totalTax,
        currency: params.currency,
      });
    }

    const { transaction, duplicate } = await this.postJournalTransaction(tx, {
      referenceKey,
      description: `Payment captured for order ${params.orderNumber} (payment ${params.paymentId})`,
      currency: params.currency,
      source: 'ORDER_CAPTURE',
      entries,
    });

    if (!duplicate) {
      for (const sc of sellerCredits) {
        if (sc.earnings.lessThanOrEqualTo(0)) continue;
        // Row-lock StoreBalance to prevent lost updates under concurrency
        await tx.storeBalance.upsert({
          where: { storeId: sc.storeId },
          create: {
            storeId: sc.storeId,
            availableBalance: 0,
            pendingSettlementBalance: 0,
            totalPaidOut: 0,
          },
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
          WHERE "storeId" = ${sc.storeId}
          FOR UPDATE
        `;
        const currentBal = locked[0]!;
        const nextPending = addMoney(currentBal.pendingSettlementBalance, sc.earnings);

        await tx.storeBalance.update({
          where: { id: currentBal.id },
          data: { pendingSettlementBalance: nextPending },
        });

        await tx.sellerLedgerEntry.create({
          data: {
            storeId: sc.storeId,
            sellerOrderId: sc.sellerOrderId,
            journalTransactionId: transaction.id,
            type: LedgerEntryType.CREDIT,
            category: LedgerCategory.ORDER_EARNINGS,
            amount: sc.earnings,
            balanceAfter: addMoney(currentBal.availableBalance, nextPending),
            description: `Order earnings (pending settlement) for ${params.orderNumber}`,
            referenceId: `LEDGER_EARN_${sc.sellerOrderId}`,
          },
        });
      }
    }

    return { transaction, duplicate };
  }

  /**
   * Posts balanced refund accounting & adjusts seller balance/ledger projections idempotently.
   * Debits Seller Payable (proportional to refund) + Platform Commission/Shipping proportionally,
   * Credits Platform Clearing.
   */
  public static async recordRefundAccounting(
    tx: Prisma.TransactionClient,
    params: {
      refundId: string;
      paymentId: string;
      orderId: string;
      sellerOrderId?: string | null;
      amount: Prisma.Decimal;
      currency: string;
      reason: string;
    }
  ) {
    const referenceKey = `REFUND_PROCESSED_${params.refundId}`;
    const existing = await tx.journalTransaction.findUnique({ where: { referenceKey } });
    if (existing) return { transaction: existing, duplicate: true };

    const core = await this.ensureCoreAccounts(tx, params.currency);
    const refundAmount = roundMoney(params.amount);

    const order = await tx.order.findUniqueOrThrow({
      where: { id: params.orderId },
      include: { sellerOrders: { include: { store: true } } },
    });

    const entries: JournalLineInput[] = [
      {
        accountId: core.platformClearing.id,
        direction: 'CREDIT',
        amount: refundAmount,
        currency: params.currency,
      },
    ];

    const sellerDebits: Array<{ storeId: string; sellerOrderId: string; amount: Prisma.Decimal }> =
      [];

    if (params.sellerOrderId) {
      const targetSo = order.sellerOrders.find((so) => so.id === params.sellerOrderId);
      if (targetSo) {
        const debitAmt = refundAmount.lessThanOrEqualTo(targetSo.sellerEarnings)
          ? refundAmount
          : roundMoney(targetSo.sellerEarnings);
        if (debitAmt.greaterThan(0)) {
          const acct = await this.ensureAccount(tx, {
            accountNumber: ACCOUNT_CODES.sellerPayable(targetSo.storeId),
            name: `Seller Payable - ${targetSo.store.name}`,
            type: 'LIABILITY',
            currency: params.currency,
            storeId: targetSo.storeId,
          });
          entries.push({
            accountId: acct.id,
            direction: 'DEBIT',
            amount: debitAmt,
            currency: params.currency,
          });
          sellerDebits.push({
            storeId: targetSo.storeId,
            sellerOrderId: targetSo.id,
            amount: debitAmt,
          });
        }
        const platformShare = subMoney(refundAmount, debitAmt);
        if (platformShare.greaterThan(0)) {
          entries.push({
            accountId: core.platformCommission.id,
            direction: 'DEBIT',
            amount: platformShare,
            currency: params.currency,
          });
        }
      }
    } else {
      // Full / order-level refund: allocate across seller payables proportionally, remainder to platform commission
      const totalSellerEarnings = order.sellerOrders.reduce(
        (acc, so) => acc.plus(toDecimal(so.sellerEarnings)),
        new Prisma.Decimal(0)
      );
      let allocatedToSellers = new Prisma.Decimal(0);

      for (const so of order.sellerOrders) {
        if (totalSellerEarnings.lessThanOrEqualTo(0) || so.sellerEarnings.lessThanOrEqualTo(0)) {
          continue;
        }
        const ratio = toDecimal(so.sellerEarnings).dividedBy(
          Prisma.Decimal.max(order.totalAmount, totalSellerEarnings)
        );
        const share = Prisma.Decimal.min(
          roundMoney(so.sellerEarnings),
          roundMoney(refundAmount.times(ratio))
        );
        if (share.greaterThan(0)) {
          const acct = await this.ensureAccount(tx, {
            accountNumber: ACCOUNT_CODES.sellerPayable(so.storeId),
            name: `Seller Payable - ${so.store.name}`,
            type: 'LIABILITY',
            currency: params.currency,
            storeId: so.storeId,
          });
          entries.push({
            accountId: acct.id,
            direction: 'DEBIT',
            amount: share,
            currency: params.currency,
          });
          sellerDebits.push({ storeId: so.storeId, sellerOrderId: so.id, amount: share });
          allocatedToSellers = addMoney(allocatedToSellers, share);
        }
      }

      const residual = subMoney(refundAmount, allocatedToSellers);
      if (residual.greaterThan(0)) {
        entries.push({
          accountId: core.platformCommission.id,
          direction: 'DEBIT',
          amount: residual,
          currency: params.currency,
        });
      }
    }

    const { transaction, duplicate } = await this.postJournalTransaction(tx, {
      referenceKey,
      description: `Refund processed (${params.reason})`,
      currency: params.currency,
      source: 'REFUND',
      entries,
    });

    if (!duplicate) {
      for (const sd of sellerDebits) {
        await tx.storeBalance.upsert({
          where: { storeId: sd.storeId },
          create: { storeId: sd.storeId },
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
          WHERE "storeId" = ${sd.storeId}
          FOR UPDATE
        `;
        const bal = locked[0]!;
        let remainingDebit = sd.amount;
        let nextPending = toDecimal(bal.pendingSettlementBalance);
        let nextAvailable = toDecimal(bal.availableBalance);

        // Deduct from pendingSettlementBalance first, then availableBalance (never go negative)
        const fromPending = Prisma.Decimal.min(nextPending, remainingDebit);
        nextPending = subMoney(nextPending, fromPending);
        remainingDebit = subMoney(remainingDebit, fromPending);

        if (remainingDebit.greaterThan(0)) {
          const fromAvail = Prisma.Decimal.min(nextAvailable, remainingDebit);
          nextAvailable = subMoney(nextAvailable, fromAvail);
        }

        await tx.storeBalance.update({
          where: { id: bal.id },
          data: {
            pendingSettlementBalance: nextPending,
            availableBalance: nextAvailable,
          },
        });

        await tx.sellerLedgerEntry.create({
          data: {
            storeId: sd.storeId,
            sellerOrderId: sd.sellerOrderId,
            journalTransactionId: transaction.id,
            type: LedgerEntryType.DEBIT,
            category: LedgerCategory.REFUND_REVERSAL,
            amount: sd.amount,
            balanceAfter: addMoney(nextAvailable, nextPending),
            description: `Refund reversal: ${params.reason}`,
            referenceId: `LEDGER_REFUND_${params.refundId}_${sd.storeId}`,
          },
        });
      }
    }

    return { transaction, duplicate };
  }

  /**
   * Reconciles a StoreBalance projection against authoritative JournalEntry sums
   * without mutating any historical record.
   */
  public static async reconcileStore(storeId: string) {
    const [balance, account, ledgerSums] = await Promise.all([
      prisma.storeBalance.findUnique({ where: { storeId } }),
      prisma.financialAccount.findUnique({
        where: { accountNumber: ACCOUNT_CODES.sellerPayable(storeId) },
      }),
      prisma.sellerLedgerEntry.findMany({
        where: { storeId },
        select: { type: true, amount: true },
      }),
    ]);

    let journalNetPayable = new Prisma.Decimal(0);
    if (account) {
      const entries = await prisma.journalEntry.findMany({
        where: { accountId: account.id },
        select: { direction: true, amount: true },
      });
      for (const e of entries) {
        journalNetPayable =
          e.direction === 'CREDIT'
            ? journalNetPayable.plus(e.amount)
            : journalNetPayable.minus(e.amount);
      }
    }
    journalNetPayable = roundMoney(journalNetPayable);

    let ledgerNet = new Prisma.Decimal(0);
    for (const l of ledgerSums) {
      ledgerNet = l.type === 'CREDIT' ? ledgerNet.plus(l.amount) : ledgerNet.minus(l.amount);
    }
    ledgerNet = roundMoney(ledgerNet);

    const storeBalanceTotal = balance
      ? addMoney(balance.availableBalance, balance.pendingSettlementBalance)
      : new Prisma.Decimal(0);

    const journalMatchesBalance = journalNetPayable.equals(storeBalanceTotal);
    const ledgerMatchesBalance = ledgerNet.equals(storeBalanceTotal);

    return {
      storeId,
      journalNetPayable: journalNetPayable.toFixed(2),
      ledgerNet: ledgerNet.toFixed(2),
      storeBalanceTotal: storeBalanceTotal.toFixed(2),
      availableBalance: balance ? balance.availableBalance.toFixed(2) : '0.00',
      pendingSettlementBalance: balance ? balance.pendingSettlementBalance.toFixed(2) : '0.00',
      totalPaidOut: balance ? balance.totalPaidOut.toFixed(2) : '0.00',
      isConsistent: journalMatchesBalance && ledgerMatchesBalance,
      journalMatchesBalance,
      ledgerMatchesBalance,
    };
  }

  public static async reconcileAllStores() {
    const stores = await prisma.store.findMany({ select: { id: true, name: true } });
    const results = [];
    for (const s of stores) {
      results.push({ storeName: s.name, ...(await this.reconcileStore(s.id)) });
    }
    const inconsistentCount = results.filter((r) => !r.isConsistent).length;
    return {
      storesChecked: results.length,
      inconsistentCount,
      allConsistent: inconsistentCount === 0,
      results,
    };
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

// Seller ledger & earnings summary
router.get(
  '/seller/summary',
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = req.user!.storeId!;
      const [balance, orderAgg, reconciliation] = await Promise.all([
        prisma.storeBalance.findUnique({ where: { storeId } }),
        prisma.sellerOrder.aggregate({
          where: { storeId, status: { in: ['PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED'] } },
          _sum: { subtotal: true, platformFee: true, commissionGst: true, sellerEarnings: true },
          _count: { id: true },
        }),
        AccountingService.reconcileStore(storeId),
      ]);

      ApiResponseBuilder.success(
        res,
        {
          storeId,
          availableBalance: balance ? balance.availableBalance.toFixed(2) : '0.00',
          pendingSettlementBalance: balance ? balance.pendingSettlementBalance.toFixed(2) : '0.00',
          totalPaidOut: balance ? balance.totalPaidOut.toFixed(2) : '0.00',
          paidOrdersCount: orderAgg._count.id,
          grossSales: (orderAgg._sum.subtotal ?? new Prisma.Decimal(0)).toFixed(2),
          totalCommission: (orderAgg._sum.platformFee ?? new Prisma.Decimal(0)).toFixed(2),
          totalCommissionGst: (orderAgg._sum.commissionGst ?? new Prisma.Decimal(0)).toFixed(2),
          totalEarnings: (orderAgg._sum.sellerEarnings ?? new Prisma.Decimal(0)).toFixed(2),
          isReconciled: reconciliation.isConsistent,
        },
        HttpStatus.OK,
        'Seller financial summary retrieved'
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/seller/ledger',
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const storeId = req.user!.storeId!;
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const [total, entries] = await prisma.$transaction([
        prisma.sellerLedgerEntry.count({ where: { storeId } }),
        prisma.sellerLedgerEntry.findMany({
          where: { storeId },
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      ApiResponseBuilder.success(
        res,
        entries,
        HttpStatus.OK,
        'Seller ledger retrieved',
        buildPaginationMeta(page, limit, total)
      );
    } catch (err) {
      next(err);
    }
  }
);

// Admin reconciliation & overview
router.get(
  '/admin/reconcile',
  requireRole('ADMIN'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const report = await AccountingService.reconcileAllStores();
      ApiResponseBuilder.success(res, report, HttpStatus.OK, 'Financial reconciliation completed');
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/admin/journals',
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
      const [total, journals] = await prisma.$transaction([
        prisma.journalTransaction.count(),
        prisma.journalTransaction.findMany({
          skip,
          take: limit,
          orderBy: { postedAt: 'desc' },
          include: {
            entries: {
              include: { account: { select: { accountNumber: true, name: true, type: true } } },
            },
          },
        }),
      ]);

      ApiResponseBuilder.success(
        res,
        journals,
        HttpStatus.OK,
        'Journal transactions retrieved',
        buildPaginationMeta(page, limit, total)
      );
    } catch (err) {
      next(err);
    }
  }
);

export const accountingRoutes: Router = router;
