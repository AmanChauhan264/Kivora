import crypto from 'crypto';
import { z } from 'zod';
import { PaymentStatus, Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { env } from '../../config/env';
import { getPaymentConfig } from '../../config/payment';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { addMoney, roundMoney, subMoney, toDecimal } from '../../utils/money';
import { logger } from '../../utils/logger';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';
import { AccountingService } from '../accounting/accounting.module';
import { InventoryService } from '../inventory/inventory.module';
import { NotificationService } from '../notification/notification.module';
import {
  fromMinorUnits,
  getPaymentProvider,
  MockPaymentProvider,
  toMinorUnits,
} from './payment-provider';

export const verifyPaymentSchema = z.object({
  razorpayOrderId: z.string().min(1),
  razorpayPaymentId: z.string().min(1),
  razorpaySignature: z.string().min(1),
});

export const createRefundSchema = z.object({
  amount: z.number().positive().optional(), // omit for full refundable balance
  sellerOrderId: z.string().uuid().optional().nullable(),
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  restoreInventory: z.boolean().optional(),
});

export const mockSimulateSchema = z.object({
  event: z.enum(['payment.captured', 'payment.failed', 'refund.processed', 'refund.failed']),
  orderId: z.string().uuid().optional(),
  razorpayOrderId: z.string().min(1).optional(),
  razorpayPaymentId: z.string().min(1).optional(),
  razorpayRefundId: z.string().min(1).optional(),
  amountMinorUnits: z.number().int().positive().optional(),
  currency: z.string().min(3).max(10).optional(),
  errorCode: z.string().optional(),
  errorDescription: z.string().optional(),
  eventId: z.string().min(1).optional(),
});

interface NormalizedWebhookEvent {
  eventId: string;
  eventType: string;
  paymentEntity?: {
    id: string;
    order_id: string;
    amount: number;
    currency: string;
    status: string;
    error_code?: string;
    error_description?: string;
  };
  refundEntity?: {
    id: string;
    payment_id: string;
    amount: number;
    currency: string;
    status: string;
  };
}

export class PaymentService {
  /**
   * Initiates a payment (or returns existing active payment for safe retry).
   * External provider API call ALWAYS happens outside any PostgreSQL transaction.
   */
  public static async initiatePayment(userId: string, orderId: string, actorRole: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (!order) {
      throw new NotFoundError('Order not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (actorRole !== 'ADMIN' && order.userId !== userId) {
      throw new ForbiddenError('You do not own this order', ErrorCode.FORBIDDEN_ACCESS);
    }
    if (order.status !== 'PENDING_PAYMENT') {
      throw new ConflictError(
        `Cannot initiate payment for order in status "${order.status}"`,
        ErrorCode.CONFLICT_ERROR
      );
    }

    const amountMinorUnits = toMinorUnits(order.totalAmount);
    const provider = getPaymentProvider();

    if (order.payment && order.payment.status === 'CAPTURED') {
      throw new ConflictError('Order has already been paid', ErrorCode.CONFLICT_ERROR);
    }

    // Reuse existing provider order if payment is still CREATED/PENDING and matches authoritative amount
    if (
      order.payment &&
      (order.payment.status === 'CREATED' || order.payment.status === 'PENDING') &&
      order.payment.amount.equals(order.totalAmount) &&
      order.payment.currency === order.currency
    ) {
      const cfg = getPaymentConfig();
      return {
        payment: order.payment,
        checkout: {
          provider: order.payment.provider,
          isSimulated: order.payment.provider === 'mock',
          keyId:
            order.payment.provider === 'razorpay'
              ? (cfg.razorpayKeyId ?? '')
              : 'mock_test_key_dev_only',
          orderId: order.payment.razorpayOrderId,
          amountMinorUnits,
          currency: order.currency,
          name: 'Kivora Marketplace',
          description: `Order ${order.orderNumber}`,
        },
        reused: true,
      };
    }

    // External provider call outside DB transaction
    const providerOrder = await provider.createOrder({
      orderId: order.id,
      orderNumber: order.orderNumber,
      amountMinorUnits,
      currency: order.currency,
    });

    const payment = await prisma.$transaction(async (tx) => {
      const savedPayment = order.payment
        ? await tx.payment.update({
            where: { id: order.payment.id },
            data: {
              razorpayOrderId: providerOrder.providerOrderId,
              amount: order.totalAmount,
              currency: order.currency,
              provider: providerOrder.provider,
              status: 'CREATED',
              errorMessage: null,
            },
          })
        : await tx.payment.create({
            data: {
              orderId: order.id,
              razorpayOrderId: providerOrder.providerOrderId,
              amount: order.totalAmount,
              currency: order.currency,
              provider: providerOrder.provider,
              status: 'CREATED',
            },
          });

      await tx.order.update({
        where: { id: order.id },
        data: { paymentId: savedPayment.id },
      });

      await tx.paymentAttempt.create({
        data: {
          paymentId: savedPayment.id,
          amount: order.totalAmount,
          currency: order.currency,
          status: 'PENDING',
        },
      });

      return savedPayment;
    });

    return {
      payment,
      checkout: {
        provider: providerOrder.provider,
        isSimulated: providerOrder.isSimulated,
        keyId: providerOrder.checkoutKeyId,
        orderId: providerOrder.providerOrderId,
        amountMinorUnits: providerOrder.amountMinorUnits,
        currency: providerOrder.currency,
        name: 'Kivora Marketplace',
        description: `Order ${order.orderNumber}`,
      },
      reused: false,
    };
  }

  public static async getOrderPayment(userId: string, orderId: string, actorRole: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        payment: {
          include: {
            attempts: { orderBy: { createdAt: 'desc' } },
            refunds: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });
    if (!order) throw new NotFoundError('Order not found', ErrorCode.RESOURCE_NOT_FOUND);
    if (actorRole !== 'ADMIN' && order.userId !== userId) {
      throw new ForbiddenError('You do not own this order', ErrorCode.FORBIDDEN_ACCESS);
    }
    return { orderId: order.id, orderStatus: order.status, payment: order.payment };
  }

  /**
   * Verifies client checkout signature and queries authoritative provider status.
   * NEVER marks an order paid based solely on client callback!
   */
  public static async verifyCheckoutCallback(
    userId: string,
    input: z.infer<typeof verifyPaymentSchema>
  ) {
    const payment = await prisma.payment.findUnique({
      where: { razorpayOrderId: input.razorpayOrderId },
      include: { order: true },
    });
    if (!payment) {
      throw new NotFoundError('Payment record not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (payment.order.userId !== userId) {
      throw new ForbiddenError('You do not own this payment', ErrorCode.FORBIDDEN_ACCESS);
    }

    const provider = getPaymentProvider();
    const isSigValid = provider.verifyCheckoutSignature({
      providerOrderId: input.razorpayOrderId,
      providerPaymentId: input.razorpayPaymentId,
      signature: input.razorpaySignature,
    });
    if (!isSigValid) {
      throw new BadRequestError('Invalid payment signature', ErrorCode.PAYMENT_FAILED);
    }

    // Fetch authoritative status from provider outside DB tx
    const providerStatus = await provider.fetchPayment(input.razorpayPaymentId);

    // If mock provider (simulated), signature verification acknowledges client callback
    // while actual capture must still arrive via authenticated webhook (or simulate endpoint)
    if (provider.isSimulated) {
      return {
        verifiedSignature: true,
        isSimulated: true,
        paymentStatus: payment.status,
        orderStatus: payment.order.status,
        message:
          'Signature verified for mock payment. Authoritative capture must be completed via signed webhook simulation.',
      };
    }

    // Real Razorpay TEST MODE: validate orderId, amount, currency, and captured status
    if (providerStatus.providerOrderId !== payment.razorpayOrderId) {
      throw new BadRequestError('Provider order ID mismatch', ErrorCode.PAYMENT_FAILED);
    }
    if (providerStatus.amountMinorUnits !== toMinorUnits(payment.amount)) {
      throw new BadRequestError('Payment amount mismatch', ErrorCode.PAYMENT_FAILED);
    }
    if (providerStatus.currency !== payment.currency) {
      throw new BadRequestError('Payment currency mismatch', ErrorCode.PAYMENT_FAILED);
    }

    if (providerStatus.status === 'authorized') {
      await prisma.payment.updateMany({
        where: { id: payment.id, status: { in: ['CREATED', 'FAILED'] } },
        data: { status: 'PENDING', razorpaySignature: input.razorpaySignature },
      });
      return {
        verifiedSignature: true,
        isSimulated: false,
        paymentStatus: 'PENDING',
        orderStatus: payment.order.status,
        message: 'Payment authorized but not yet captured; awaiting capture webhook.',
      };
    }

    if (providerStatus.status !== 'captured') {
      throw new ConflictError(
        `Payment is in status "${providerStatus.status}", not captured`,
        ErrorCode.PAYMENT_FAILED
      );
    }

    const result = await this.applyCapturedPayment({
      razorpayOrderId: payment.razorpayOrderId,
      razorpayPaymentId: providerStatus.providerPaymentId,
      amountMinorUnits: providerStatus.amountMinorUnits,
      currency: providerStatus.currency,
      razorpaySignature: input.razorpaySignature,
    });

    return {
      verifiedSignature: true,
      isSimulated: false,
      ...result,
    };
  }

  /**
   * Authoritative transactional state transition for a captured payment.
   * - Validates exact amount & currency against persisted Payment.
   * - Handles duplicate captures idempotently.
   * - Confirms inventory reservations EXACTLY ONCE.
   * - Detects late payments arriving after expiry/cancellation (never fulfills without stock!).
   * - Posts balanced double-entry JournalTransaction + SellerLedgerEntry + StoreBalance.
   */
  public static async applyCapturedPayment(params: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    amountMinorUnits: number;
    currency: string;
    razorpaySignature?: string;
    rawPayload?: Prisma.InputJsonValue;
  }) {
    const notifications: Array<{
      userId: string;
      title: string;
      message: string;
      type: string;
      data?: Prisma.InputJsonValue;
    }> = [];

    const outcome = await prisma.$transaction(async (tx) => {
      // Lock Payment row strictly
      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: string;
          orderId: string;
          amount: Prisma.Decimal;
          currency: string;
          status: PaymentStatus;
          razorpayPaymentId: string | null;
        }>
      >`
        SELECT "id", "orderId", "amount", "currency", "status", "razorpayPaymentId"
        FROM "Payment"
        WHERE "razorpayOrderId" = ${params.razorpayOrderId}
        FOR UPDATE
      `;
      const payment = lockedPayments[0];
      if (!payment) {
        throw new NotFoundError(
          `Payment not found for provider order ${params.razorpayOrderId}`,
          ErrorCode.RESOURCE_NOT_FOUND
        );
      }

      // Validate exact amount & currency before any mutation
      const expectedMinor = toMinorUnits(payment.amount);
      if (params.amountMinorUnits !== expectedMinor) {
        throw new BadRequestError(
          `Payment amount mismatch: expected ${expectedMinor} minor units, got ${params.amountMinorUnits}`,
          ErrorCode.PAYMENT_FAILED
        );
      }
      if (params.currency !== payment.currency) {
        throw new BadRequestError(
          `Payment currency mismatch: expected ${payment.currency}, got ${params.currency}`,
          ErrorCode.PAYMENT_FAILED
        );
      }

      // Duplicate capture protection
      if (
        payment.status === 'CAPTURED' ||
        payment.status === 'PARTIALLY_REFUNDED' ||
        payment.status === 'REFUNDED'
      ) {
        if (payment.razorpayPaymentId && payment.razorpayPaymentId !== params.razorpayPaymentId) {
          // Different payment ID trying to capture an already-captured order -> flag reconciliation
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              reconciliationRequired: true,
              reconciliationNotes: `Duplicate capture attempt with second payment ID ${params.razorpayPaymentId} (original: ${payment.razorpayPaymentId}). Refund required.`,
            },
          });
          return {
            outcome: 'DUPLICATE_DIFFERENT_PAYMENT' as const,
            paymentStatus: payment.status,
            orderId: payment.orderId,
          };
        }
        return {
          outcome: 'ALREADY_CAPTURED' as const,
          paymentStatus: payment.status,
          orderId: payment.orderId,
        };
      }

      const order = await tx.order.findUniqueOrThrow({
        where: { id: payment.orderId },
        include: {
          sellerOrders: {
            include: {
              store: { include: { sellerProfile: true } },
            },
          },
        },
      });

      const now = new Date();
      // Record attempt idempotently
      const existingAttempt = await tx.paymentAttempt.findUnique({
        where: { gatewayAttemptId: params.razorpayPaymentId },
      });
      if (!existingAttempt) {
        await tx.paymentAttempt.create({
          data: {
            paymentId: payment.id,
            gatewayAttemptId: params.razorpayPaymentId,
            amount: fromMinorUnits(params.amountMinorUnits),
            currency: params.currency,
            status: 'CAPTURED',
            rawResponse: params.rawPayload ?? Prisma.JsonNull,
          },
        });
      }

      // Check whether order is still eligible for fulfillment (late payment protection!)
      const activeReservations = await tx.inventoryReservation.findMany({
        where: { orderId: order.id, status: 'ACTIVE' },
        select: { id: true, expiresAt: true },
      });
      const hasExpiredReservation = activeReservations.some((r) => r.expiresAt <= now);

      if (
        order.status !== 'PENDING_PAYMENT' ||
        activeReservations.length === 0 ||
        hasExpiredReservation
      ) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: 'CAPTURED',
            razorpayPaymentId: params.razorpayPaymentId,
            razorpaySignature: params.razorpaySignature ?? undefined,
            capturedAt: now,
            reconciliationRequired: true,
            reconciliationNotes: `Late payment captured when order status was "${order.status}" with ${activeReservations.length} active reservation(s) (expired=${hasExpiredReservation}). Manual or automated refund required.`,
          },
        });

        notifications.push({
          userId: order.userId,
          title: 'Payment requires reconciliation',
          message: `We received your payment for order ${order.orderNumber}, but inventory reservation had expired. A refund will be processed.`,
          type: 'PAYMENT_RECONCILIATION',
          data: { orderId: order.id, paymentId: payment.id },
        });

        return {
          outcome: 'LATE_PAYMENT_RECONCILIATION_REQUIRED' as const,
          paymentStatus: 'CAPTURED' as const,
          orderId: order.id,
          orderStatus: order.status,
          reconciliationRequired: true,
        };
      }

      // Commit every ACTIVE reservation exactly once
      for (const r of activeReservations) {
        await InventoryService.commitInTx(tx, r.id);
      }

      // Transition Payment, Order, and SellerOrders atomically
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'CAPTURED',
          razorpayPaymentId: params.razorpayPaymentId,
          razorpaySignature: params.razorpaySignature ?? undefined,
          capturedAt: now,
          errorMessage: null,
        },
      });

      await tx.order.update({
        where: { id: order.id },
        data: { status: 'PAID' },
      });

      await tx.sellerOrder.updateMany({
        where: { orderId: order.id, status: 'PENDING_PAYMENT' },
        data: { status: 'PAID' },
      });

      // Post balanced double-entry accounting & update seller balance projections
      const { transaction } = await AccountingService.recordOrderCaptureAccounting(tx, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentId: payment.id,
        capturedAmount: payment.amount,
        currency: payment.currency,
      });

      notifications.push({
        userId: order.userId,
        title: 'Payment successful',
        message: `Payment confirmed for order ${order.orderNumber}.`,
        type: 'PAYMENT_CAPTURED',
        data: { orderId: order.id, paymentId: payment.id },
      });

      for (const so of order.sellerOrders) {
        notifications.push({
          userId: so.store.sellerProfile.userId,
          title: 'New paid order received',
          message: `Sub-order ${so.subOrderNumber} is confirmed and ready for processing.`,
          type: 'NEW_SELLER_ORDER',
          data: { orderId: order.id, sellerOrderId: so.id },
        });
      }

      return {
        outcome: 'CAPTURED' as const,
        paymentStatus: 'CAPTURED' as const,
        orderId: order.id,
        orderStatus: 'PAID' as const,
        journalTransactionId: transaction.id,
        reconciliationRequired: false,
      };
    });

    await NotificationService.notifyManySafe(notifications);
    return outcome;
  }

  public static async applyFailedPayment(params: {
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    errorCode?: string;
    errorDescription?: string;
    rawPayload?: Prisma.InputJsonValue;
  }) {
    let userToNotify: { userId: string; orderNumber: string; orderId: string } | null = null;

    const outcome = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { razorpayOrderId: params.razorpayOrderId },
        include: { order: true },
      });
      if (!payment) return { outcome: 'IGNORED_UNKNOWN_ORDER' as const };

      // Out-of-order protection: never downgrade a CAPTURED/REFUNDED payment to FAILED
      if (
        payment.status === 'CAPTURED' ||
        payment.status === 'PARTIALLY_REFUNDED' ||
        payment.status === 'REFUNDED'
      ) {
        return { outcome: 'IGNORED_ALREADY_CAPTURED' as const };
      }

      if (params.razorpayPaymentId) {
        const exists = await tx.paymentAttempt.findUnique({
          where: { gatewayAttemptId: params.razorpayPaymentId },
        });
        if (!exists) {
          await tx.paymentAttempt.create({
            data: {
              paymentId: payment.id,
              gatewayAttemptId: params.razorpayPaymentId,
              amount: payment.amount,
              currency: payment.currency,
              status: 'FAILED',
              errorCode: params.errorCode ?? null,
              errorMessage: params.errorDescription ?? 'Payment failed',
              rawResponse: params.rawPayload ?? Prisma.JsonNull,
            },
          });
        }
      }

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'FAILED',
          errorMessage: params.errorDescription ?? 'Payment failed',
        },
      });

      userToNotify = {
        userId: payment.order.userId,
        orderNumber: payment.order.orderNumber,
        orderId: payment.order.id,
      };

      return { outcome: 'FAILED' as const, paymentId: payment.id };
    });

    if (userToNotify) {
      const target = userToNotify as { userId: string; orderNumber: string; orderId: string };
      await NotificationService.notifySafe({
        userId: target.userId,
        title: 'Payment failed',
        message: `Payment attempt failed for order ${target.orderNumber}. You can safely retry before reservation expires.`,
        type: 'PAYMENT_FAILED',
        data: { orderId: target.orderId },
      });
    }

    return outcome;
  }

  /**
   * Processes a verified webhook event with durable ProcessedWebhook idempotency.
   * Failed processing leaves event status FAILED so retries can safely recover.
   */
  public static async processVerifiedWebhook(
    rawBody: Buffer,
    signature: string,
    headerEventId?: string
  ) {
    const provider = getPaymentProvider();
    if (!provider.verifyWebhookSignature(rawBody, signature)) {
      throw new BadRequestError('Invalid webhook signature', ErrorCode.PAYMENT_FAILED);
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      throw new BadRequestError('Malformed webhook JSON payload', ErrorCode.BAD_REQUEST);
    }

    const eventType = typeof body.event === 'string' ? body.event : '';
    const eventId =
      headerEventId?.trim() ||
      (typeof body.event_id === 'string' ? body.event_id.trim() : '') ||
      crypto.createHash('sha256').update(rawBody).digest('hex');

    if (!eventType) {
      throw new BadRequestError('Webhook event type missing', ErrorCode.BAD_REQUEST);
    }

    // Durable idempotency claim in ProcessedWebhook
    let shouldProcess = false;
    try {
      await prisma.processedWebhook.create({
        data: {
          eventId,
          eventType,
          status: 'PROCESSING',
          attempts: 1,
          payload: body as Prisma.InputJsonValue,
        },
      });
      shouldProcess = true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await prisma.processedWebhook.findUnique({ where: { eventId } });
        if (existing?.status === 'COMPLETED' || existing?.status === 'PROCESSING') {
          return { status: 'ALREADY_PROCESSED' as const, eventId, eventType };
        }
        // Recoverable retry if previously FAILED
        const reclaimed = await prisma.processedWebhook.updateMany({
          where: { eventId, status: 'FAILED' },
          data: { status: 'PROCESSING', attempts: { increment: 1 } },
        });
        if (reclaimed.count !== 1) {
          return { status: 'ALREADY_PROCESSED' as const, eventId, eventType };
        }
        shouldProcess = true;
      } else {
        throw err;
      }
    }

    if (!shouldProcess) {
      return { status: 'ALREADY_PROCESSED' as const, eventId, eventType };
    }

    try {
      const normalized: NormalizedWebhookEvent = {
        eventId,
        eventType,
        paymentEntity: (
          body.payload as
            { payment?: { entity?: NormalizedWebhookEvent['paymentEntity'] } } | undefined
        )?.payment?.entity,
        refundEntity: (
          body.payload as
            { refund?: { entity?: NormalizedWebhookEvent['refundEntity'] } } | undefined
        )?.refund?.entity,
      };

      let result: unknown = { outcome: 'IGNORED_UNHANDLED_EVENT' };

      if (eventType === 'payment.captured' && normalized.paymentEntity) {
        const p = normalized.paymentEntity;
        result = await this.applyCapturedPayment({
          razorpayOrderId: p.order_id,
          razorpayPaymentId: p.id,
          amountMinorUnits: p.amount,
          currency: p.currency,
          rawPayload: body as Prisma.InputJsonValue,
        });
      } else if (eventType === 'payment.failed' && normalized.paymentEntity) {
        const p = normalized.paymentEntity;
        result = await this.applyFailedPayment({
          razorpayOrderId: p.order_id,
          razorpayPaymentId: p.id,
          errorCode: p.error_code,
          errorDescription: p.error_description,
          rawPayload: body as Prisma.InputJsonValue,
        });
      } else if (eventType === 'refund.processed' && normalized.refundEntity) {
        result = await this.finalizeRefundStatus(normalized.refundEntity.id, 'PROCESSED');
      } else if (eventType === 'refund.failed' && normalized.refundEntity) {
        result = await this.finalizeRefundStatus(
          normalized.refundEntity.id,
          'FAILED',
          'Provider reported refund failed'
        );
      }

      await prisma.processedWebhook.update({
        where: { eventId },
        data: { status: 'COMPLETED', errorLog: null },
      });

      return { status: 'COMPLETED' as const, eventId, eventType, result };
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await prisma.processedWebhook.update({
        where: { eventId },
        data: { status: 'FAILED', errorLog: errorMsg.slice(0, 1000) },
      });
      logger.error('Webhook processing failed; left recoverable for retry', {
        eventId,
        eventType,
        error: errorMsg,
      });
      throw err;
    }
  }

  /**
   * Creates a durable refund intent (row-locked against concurrent over-refund including PENDING),
   * invokes external provider refund OUTSIDE DB transaction, then finalizes refund + accounting.
   */
  public static async initiateRefund(
    paymentId: string,
    input: z.infer<typeof createRefundSchema>,
    actor: { userId: string; role: string },
    headerIdempotencyKey?: string
  ) {
    if (actor.role !== 'ADMIN') {
      throw new ForbiddenError(
        'Only administrators can initiate refunds',
        ErrorCode.FORBIDDEN_ACCESS
      );
    }

    const idempotencyKey = headerIdempotencyKey?.trim() || input.idempotencyKey?.trim() || null;

    if (idempotencyKey) {
      const existing = await prisma.paymentRefund.findUnique({
        where: { paymentId_idempotencyKey: { paymentId, idempotencyKey } },
      });
      if (existing) return { refund: existing, idempotentReplay: true };
    }

    // Step 1: Validate & reserve refundable balance inside row lock (creates PENDING durable intent)
    const intent = await prisma.$transaction(async (tx) => {
      const lockedPayments = await tx.$queryRaw<
        Array<{
          id: string;
          orderId: string;
          amount: Prisma.Decimal;
          currency: string;
          status: PaymentStatus;
          razorpayPaymentId: string | null;
        }>
      >`
        SELECT "id", "orderId", "amount", "currency", "status", "razorpayPaymentId"
        FROM "Payment"
        WHERE "id" = ${paymentId}
        FOR UPDATE
      `;
      const payment = lockedPayments[0];
      if (!payment) {
        throw new NotFoundError('Payment not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      if (
        (payment.status !== 'CAPTURED' && payment.status !== 'PARTIALLY_REFUNDED') ||
        !payment.razorpayPaymentId
      ) {
        throw new ConflictError(
          `Payment in status "${payment.status}" cannot be refunded`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const existingRefunds = await tx.paymentRefund.findMany({
        where: { paymentId, status: { in: ['PENDING', 'PROCESSED'] } },
        select: { amount: true },
      });
      const alreadyCommitted = existingRefunds.reduce(
        (acc, r) => acc.plus(toDecimal(r.amount)),
        new Prisma.Decimal(0)
      );
      const refundable = subMoney(payment.amount, alreadyCommitted);

      const requestedAmount = input.amount !== undefined ? roundMoney(input.amount) : refundable;

      if (requestedAmount.lessThanOrEqualTo(0) || requestedAmount.greaterThan(refundable)) {
        throw new ConflictError(
          `Refund amount ${requestedAmount.toFixed(2)} exceeds remaining refundable balance ${refundable.toFixed(2)}`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const tempRefundRef = `pending_${crypto.randomUUID()}`;
      const created = await tx.paymentRefund.create({
        data: {
          paymentId,
          sellerOrderId: input.sellerOrderId ?? null,
          razorpayRefundId: tempRefundRef,
          idempotencyKey,
          amount: requestedAmount,
          reason: input.reason,
          status: 'PENDING',
        },
      });

      return {
        refund: created,
        payment,
        refundableAfter: subMoney(refundable, requestedAmount),
      };
    });

    // Step 2: External provider refund call strictly OUTSIDE DB transaction
    const provider = getPaymentProvider();
    try {
      const providerRefund = await provider.createRefund({
        providerPaymentId: intent.payment.razorpayPaymentId!,
        amountMinorUnits: toMinorUnits(intent.refund.amount),
        currency: intent.payment.currency,
        reason: input.reason,
        idempotencyKey: idempotencyKey ?? intent.refund.id,
      });

      // Persist provider refund ID
      await prisma.paymentRefund.update({
        where: { id: intent.refund.id },
        data: { razorpayRefundId: providerRefund.providerRefundId },
      });

      if (providerRefund.status === 'processed') {
        const finalized = await this.finalizeRefundStatus(
          providerRefund.providerRefundId,
          'PROCESSED',
          undefined,
          input.restoreInventory ?? false
        );
        return { refund: finalized, idempotentReplay: false };
      }

      if (providerRefund.status === 'failed') {
        const failed = await this.finalizeRefundStatus(
          providerRefund.providerRefundId,
          'FAILED',
          'Provider rejected refund'
        );
        return { refund: failed, idempotentReplay: false };
      }

      const updated = await prisma.paymentRefund.findUniqueOrThrow({
        where: { id: intent.refund.id },
      });
      return { refund: updated, idempotentReplay: false };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await prisma.paymentRefund.update({
        where: { id: intent.refund.id },
        data: { status: 'FAILED', failureReason: msg.slice(0, 500) },
      });
      throw err;
    }
  }

  /**
   * Idempotently finalizes a refund as PROCESSED or FAILED, posts balanced reversal accounting,
   * updates Payment status (`PARTIALLY_REFUNDED`/`REFUNDED`), and optionally restores inventory once.
   */
  public static async finalizeRefundStatus(
    providerRefundId: string,
    targetStatus: 'PROCESSED' | 'FAILED',
    failureReason?: string,
    restoreInventory = false
  ) {
    let userToNotify: { userId: string; orderId: string; status: string; amount: string } | null =
      null;

    const refund = await prisma.$transaction(async (tx) => {
      const existing = await tx.paymentRefund.findUnique({
        where: { razorpayRefundId: providerRefundId },
        include: { payment: { include: { order: true } } },
      });
      if (!existing) {
        throw new NotFoundError(
          `Refund not found for provider ID ${providerRefundId}`,
          ErrorCode.RESOURCE_NOT_FOUND
        );
      }

      if (existing.status === targetStatus) {
        return existing;
      }
      if (existing.status === 'PROCESSED' && targetStatus === 'FAILED') {
        // Never downgrade a processed refund
        return existing;
      }

      if (targetStatus === 'FAILED') {
        const failed = await tx.paymentRefund.update({
          where: { id: existing.id },
          data: { status: 'FAILED', failureReason: failureReason ?? 'Refund failed' },
        });
        userToNotify = {
          userId: existing.payment.order.userId,
          orderId: existing.payment.orderId,
          status: 'FAILED',
          amount: existing.amount.toFixed(2),
        };
        return failed;
      }

      // PROCESSED path (conditional transition prevents double-accounting / double-restock)
      const transitioned = await tx.paymentRefund.updateMany({
        where: { id: existing.id, status: { in: ['PENDING', 'FAILED'] } },
        data: { status: 'PROCESSED', processedAt: new Date(), failureReason: null },
      });
      if (transitioned.count !== 1) {
        return tx.paymentRefund.findUniqueOrThrow({ where: { id: existing.id } });
      }

      // Post balanced refund journal entries + seller balance adjustment
      await AccountingService.recordRefundAccounting(tx, {
        refundId: existing.id,
        paymentId: existing.paymentId,
        orderId: existing.payment.orderId,
        sellerOrderId: existing.sellerOrderId,
        amount: existing.amount,
        currency: existing.payment.currency,
        reason: existing.reason,
      });

      // Recalculate total processed refunds -> PARTIALLY_REFUNDED or REFUNDED
      const processedRefunds = await tx.paymentRefund.findMany({
        where: { paymentId: existing.paymentId, status: 'PROCESSED' },
        select: { amount: true },
      });
      const totalRefunded = processedRefunds.reduce(
        (acc, r) => acc.plus(toDecimal(r.amount)),
        new Prisma.Decimal(0)
      );
      const isFullRefund = totalRefunded.greaterThanOrEqualTo(existing.payment.amount);

      await tx.payment.update({
        where: { id: existing.paymentId },
        data: { status: isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED' },
      });

      if (restoreInventory && existing.sellerOrderId) {
        const so = await tx.sellerOrder.findUnique({
          where: { id: existing.sellerOrderId },
          include: { items: true },
        });
        if (so && so.status !== 'CANCELLED') {
          await tx.sellerOrder.update({
            where: { id: so.id },
            data: {
              status: 'CANCELLED',
              cancelledAt: new Date(),
              cancellationReason: existing.reason,
            },
          });
          await InventoryService.restoreCommittedStockInTx(tx, so.items);
        }
      }

      userToNotify = {
        userId: existing.payment.order.userId,
        orderId: existing.payment.orderId,
        status: 'PROCESSED',
        amount: existing.amount.toFixed(2),
      };

      return tx.paymentRefund.findUniqueOrThrow({ where: { id: existing.id } });
    });

    if (userToNotify) {
      const target = userToNotify as {
        userId: string;
        orderId: string;
        status: string;
        amount: string;
      };
      await NotificationService.notifySafe({
        userId: target.userId,
        title: target.status === 'PROCESSED' ? 'Refund processed' : 'Refund failed',
        message:
          target.status === 'PROCESSED'
            ? `Your refund of ${target.amount} has been processed.`
            : `Your refund of ${target.amount} failed and is under review.`,
        type: target.status === 'PROCESSED' ? 'REFUND_PROCESSED' : 'REFUND_FAILED',
        data: { orderId: target.orderId },
      });
    }

    return refund;
  }

  public static async listRefunds(paymentId: string, actor: { userId: string; role: string }) {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: { order: true },
    });
    if (!payment) throw new NotFoundError('Payment not found', ErrorCode.RESOURCE_NOT_FOUND);
    if (actor.role !== 'ADMIN' && payment.order.userId !== actor.userId) {
      throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
    }
    return prisma.paymentRefund.findMany({
      where: { paymentId },
      orderBy: { createdAt: 'desc' },
    });
  }

  public static async getRefundableBalance(paymentId: string) {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    const refunds = await prisma.paymentRefund.findMany({
      where: { paymentId, status: { in: ['PENDING', 'PROCESSED'] } },
      select: { amount: true },
    });
    const used = refunds.reduce((acc, r) => acc.plus(toDecimal(r.amount)), new Prisma.Decimal(0));
    return {
      captured: payment.amount.toFixed(2),
      refundedOrPending: used.toFixed(2),
      remaining: addMoney(0, subMoney(payment.amount, used)).toFixed(2),
    };
  }
}

const router: Router = Router();

// Public webhook endpoint (rawBody signature verification — NO JWT auth)
router.post('/webhooks/razorpay', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const signature =
      typeof req.headers['x-razorpay-signature'] === 'string'
        ? req.headers['x-razorpay-signature']
        : '';
    const eventId =
      typeof req.headers['x-razorpay-event-id'] === 'string'
        ? req.headers['x-razorpay-event-id']
        : undefined;
    const rawBody =
      (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body));

    const result = await PaymentService.processVerifiedWebhook(rawBody, signature, eventId);
    ApiResponseBuilder.success(res, result, HttpStatus.OK, 'Webhook processed');
  } catch (err) {
    next(err);
  }
});

// Dev/Test ONLY mock simulation endpoint (routes through the exact same signed webhook pipeline!)
router.post(
  '/mock/simulate',
  validateBody(mockSimulateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (env.NODE_ENV === 'production') {
        throw new ForbiddenError(
          'Mock payment simulation is strictly disabled in production',
          ErrorCode.FORBIDDEN_ACCESS
        );
      }
      const cfg = getPaymentConfig();
      if (cfg.mode !== 'mock') {
        throw new ForbiddenError(
          'Mock simulation is only available when PAYMENT_PROVIDER=mock',
          ErrorCode.FORBIDDEN_ACCESS
        );
      }

      const input = req.body as z.infer<typeof mockSimulateSchema>;
      let razorpayOrderId = input.razorpayOrderId;
      let amountMinorUnits = input.amountMinorUnits;
      let currency = input.currency;

      if (input.orderId) {
        const payment = await prisma.payment.findUnique({ where: { orderId: input.orderId } });
        if (!payment) {
          throw new NotFoundError('Payment not initiated for order', ErrorCode.RESOURCE_NOT_FOUND);
        }
        razorpayOrderId = razorpayOrderId ?? payment.razorpayOrderId;
        amountMinorUnits = amountMinorUnits ?? toMinorUnits(payment.amount);
        currency = currency ?? payment.currency;
      }

      const mockProvider = new MockPaymentProvider(cfg.mockWebhookSecret);
      const eventId = input.eventId ?? `mock_evt_${crypto.randomBytes(8).toString('hex')}`;
      const isRefundEvent = input.event.startsWith('refund.');

      const payload = isRefundEvent
        ? {
            event: input.event,
            event_id: eventId,
            payload: {
              refund: {
                entity: {
                  id:
                    input.razorpayRefundId ?? `mock_rfnd_${crypto.randomBytes(6).toString('hex')}`,
                  payment_id: input.razorpayPaymentId ?? '',
                  amount: amountMinorUnits ?? 0,
                  currency: currency ?? 'INR',
                  status: input.event === 'refund.processed' ? 'processed' : 'failed',
                },
              },
            },
          }
        : {
            event: input.event,
            event_id: eventId,
            payload: {
              payment: {
                entity: {
                  id:
                    input.razorpayPaymentId ?? `mock_pay_${crypto.randomBytes(6).toString('hex')}`,
                  order_id: razorpayOrderId ?? '',
                  amount: amountMinorUnits ?? 0,
                  currency: currency ?? 'INR',
                  status: input.event === 'payment.captured' ? 'captured' : 'failed',
                  error_code: input.errorCode,
                  error_description: input.errorDescription,
                },
              },
            },
          };

      const raw = Buffer.from(JSON.stringify(payload), 'utf8');
      const sig = mockProvider.signWebhookPayload(raw);
      const result = await PaymentService.processVerifiedWebhook(raw, sig, eventId);
      ApiResponseBuilder.success(
        res,
        { simulated: true, ...result },
        HttpStatus.OK,
        'Simulated webhook processed'
      );
    } catch (err) {
      next(err);
    }
  }
);

// Authenticated payment routes
router.post(
  '/orders/:orderId/initiate',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await PaymentService.initiatePayment(
        req.user!.userId,
        req.params.orderId!,
        req.user!.role
      );
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Payment initiated');
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/orders/:orderId',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await PaymentService.getOrderPayment(
        req.user!.userId,
        req.params.orderId!,
        req.user!.role
      );
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Payment status retrieved');
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/verify',
  authenticateAccessToken,
  validateBody(verifyPaymentSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await PaymentService.verifyCheckoutCallback(req.user!.userId, req.body);
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Payment verification processed');
    } catch (err) {
      next(err);
    }
  }
);

// Refunds
router.post(
  '/:paymentId/refunds',
  authenticateAccessToken,
  requireRole('ADMIN'),
  validateBody(createRefundSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const headerKey =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key']
          : undefined;
      const result = await PaymentService.initiateRefund(
        req.params.paymentId!,
        req.body,
        req.user!,
        headerKey
      );
      ApiResponseBuilder.success(
        res,
        result,
        result.idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED,
        result.idempotentReplay ? 'Existing refund returned' : 'Refund processed'
      );
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/:paymentId/refunds',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const refunds = await PaymentService.listRefunds(req.params.paymentId!, req.user!);
      const balance = await PaymentService.getRefundableBalance(req.params.paymentId!);
      ApiResponseBuilder.success(res, { refunds, balance }, HttpStatus.OK, 'Refunds retrieved');
    } catch (err) {
      next(err);
    }
  }
);

export const paymentRoutes: Router = router;
