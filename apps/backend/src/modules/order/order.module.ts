import crypto from 'crypto';
import { z } from 'zod';
import { OrderStatus, Prisma, SellerOrderStatus } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { getCommerceConfig } from '../../config/commerce';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { addMoney, mulMoney, pctOf, roundMoney, subMoney, sumMoney } from '../../utils/money';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireApprovedSeller, requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';
import { CouponService, type CouponEvaluation } from '../coupon/coupon.module';
import { InventoryService } from '../inventory/inventory.module';

export const checkoutItemSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().positive().max(100),
});

export const checkoutPreviewSchema = z.object({
  shippingAddressId: z.string().uuid().optional(),
  couponCode: z.string().trim().max(40).optional().nullable(),
  items: z.array(checkoutItemSchema).min(1).max(100).optional(),
});

export const checkoutCreateSchema = z.object({
  shippingAddressId: z.string().uuid(),
  couponCode: z.string().trim().max(40).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  useCart: z.boolean().default(true),
  items: z.array(checkoutItemSchema).min(1).max(100).optional(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export const updateSellerOrderStatusSchema = z.object({
  status: z.enum(['PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED']),
  trackingNumber: z.string().trim().max(120).optional(),
  courierName: z.string().trim().max(120).optional(),
  cancellationReason: z.string().trim().max(500).optional(),
});

const SELLER_ORDER_TRANSITIONS: Record<SellerOrderStatus, SellerOrderStatus[]> = {
  PENDING_PAYMENT: ['CANCELLED'],
  PAID: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

function generateOrderNumber(prefix: string): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

export function rollupParentOrderStatus(childStatuses: SellerOrderStatus[]): OrderStatus {
  if (childStatuses.length === 0) return 'CANCELLED';
  const total = childStatuses.length;
  const count = (s: SellerOrderStatus) => childStatuses.filter((x) => x === s).length;

  if (count('CANCELLED') === total) return 'CANCELLED';
  if (count('PENDING_PAYMENT') === total) return 'PENDING_PAYMENT';
  if (count('DELIVERED') === total) return 'DELIVERED';
  if (count('SHIPPED') === total) return 'SHIPPED';
  if (count('PAID') === total) return 'PAID';

  if (count('CANCELLED') > 0 && count('DELIVERED') + count('CANCELLED') === total) {
    return 'PARTIALLY_CANCELLED';
  }
  if (count('CANCELLED') > 0) return 'PARTIALLY_CANCELLED';
  if (count('DELIVERED') > 0) return 'PARTIALLY_DELIVERED';
  if (count('SHIPPED') > 0) return 'PARTIALLY_SHIPPED';
  if (count('PROCESSING') > 0) return 'PROCESSING';
  return 'PAID';
}

const fullOrderInclude = {
  sellerOrders: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      store: { select: { id: true, name: true, slug: true } },
      items: { orderBy: { createdAt: 'asc' as const } },
    },
  },
} satisfies Prisma.OrderInclude;

export class OrderService {
  private static async buildCheckoutPlan(
    tx: Prisma.TransactionClient | typeof prisma,
    userId: string,
    params: {
      couponCode?: string | null;
      items?: Array<{ variantId: string; quantity: number }>;
      useCart?: boolean;
    }
  ) {
    const config = getCommerceConfig();
    let requestedItems: Array<{ variantId: string; quantity: number }> = [];

    if (params.items && params.items.length > 0 && params.useCart === false) {
      requestedItems = params.items;
    } else if (params.items && params.items.length > 0) {
      requestedItems = params.items;
    } else {
      const cart = await tx.cart.findUnique({
        where: { userId },
        include: { items: true },
      });
      if (!cart || cart.items.length === 0) {
        throw new BadRequestError('Your cart is empty', ErrorCode.BAD_REQUEST);
      }
      requestedItems = cart.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity }));
    }

    // Merge duplicate variantIds deterministically
    const mergedMap = new Map<string, number>();
    for (const item of requestedItems) {
      mergedMap.set(item.variantId, (mergedMap.get(item.variantId) ?? 0) + item.quantity);
    }

    const variantIds = [...mergedMap.keys()];
    const variants = await tx.productVariant.findMany({
      where: { id: { in: variantIds } },
      include: {
        inventory: true,
        product: {
          include: {
            store: true,
            category: true,
            images: { where: { isPrimary: true }, take: 1 },
          },
        },
      },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    type PlannedItem = {
      variantId: string;
      productName: string;
      variantSku: string;
      variantAttributes: Prisma.JsonValue;
      unitPrice: Prisma.Decimal;
      quantity: number;
      lineSubtotal: Prisma.Decimal;
      taxRate: Prisma.Decimal;
      tax: Prisma.Decimal;
      discount: Prisma.Decimal;
      totalPrice: Prisma.Decimal;
      imageUrl: string | null;
      storeId: string;
      storeName: string;
      commissionRate: Prisma.Decimal;
    };

    const storeGroups = new Map<
      string,
      {
        storeId: string;
        storeName: string;
        storeSlug: string;
        storeCommissionRate: Prisma.Decimal;
        items: PlannedItem[];
        subtotal: Prisma.Decimal;
      }
    >();

    for (const [variantId, quantity] of mergedMap.entries()) {
      const v = variantMap.get(variantId);
      if (!v) {
        throw new NotFoundError(
          `Product variant ${variantId} not found`,
          ErrorCode.RESOURCE_NOT_FOUND
        );
      }
      if (
        !v.isAvailable ||
        v.product.isDeleted ||
        v.product.status !== 'ACTIVE' ||
        v.product.store.status !== 'ACTIVE' ||
        !v.product.category.isActive
      ) {
        throw new ConflictError(
          `Product "${v.product.name}" (${v.sku}) is no longer available`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const available = v.inventory ? v.inventory.quantity - v.inventory.reservedQuantity : 0;
      if (available < quantity) {
        throw new ConflictError(
          `Insufficient stock for "${v.product.name}" (${v.sku}): requested ${quantity}, available ${Math.max(0, available)}`,
          ErrorCode.INSUFFICIENT_STOCK
        );
      }

      const lineSubtotal = mulMoney(v.price, quantity);
      const group = storeGroups.get(v.product.storeId) ?? {
        storeId: v.product.storeId,
        storeName: v.product.store.name,
        storeSlug: v.product.store.slug,
        storeCommissionRate:
          v.product.category.commissionRate ??
          v.product.store.commissionRate ??
          config.defaultCommissionRatePercent,
        items: [],
        subtotal: new Prisma.Decimal(0),
      };

      group.items.push({
        variantId: v.id,
        productName: v.product.name,
        variantSku: v.sku,
        variantAttributes: v.attributes,
        unitPrice: roundMoney(v.price),
        quantity,
        lineSubtotal,
        taxRate: config.defaultTaxRatePercent,
        tax: new Prisma.Decimal(0),
        discount: new Prisma.Decimal(0),
        totalPrice: lineSubtotal,
        imageUrl: v.product.images[0]?.url ?? null,
        storeId: v.product.storeId,
        storeName: v.product.store.name,
        commissionRate: v.product.category.commissionRate ?? v.product.store.commissionRate,
      });
      group.subtotal = addMoney(group.subtotal, lineSubtotal);
      storeGroups.set(v.product.storeId, group);
    }

    // Evaluate optional coupon
    let couponEval: CouponEvaluation | null = null;
    if (params.couponCode && params.couponCode.trim().length > 0) {
      const subtotalsMap = new Map<string, Prisma.Decimal>();
      for (const [sid, g] of storeGroups.entries()) {
        subtotalsMap.set(sid, g.subtotal);
      }
      couponEval = await CouponService.evaluateForSubtotals(tx, params.couponCode, subtotalsMap);
    }

    const sellerPlans = [...storeGroups.values()].map((g) => {
      const storeDiscount = couponEval?.allocations.get(g.storeId) ?? new Prisma.Decimal(0);
      const shippingFee = g.subtotal.greaterThanOrEqualTo(config.freeShippingThresholdPerStore)
        ? new Prisma.Decimal(0)
        : config.flatShippingFeePerStore;

      // Allocate store discount proportionally across its items & compute tax
      let remainingDiscount = storeDiscount;
      let storeTax = new Prisma.Decimal(0);
      let storeCommission = new Prisma.Decimal(0);

      for (let i = 0; i < g.items.length; i++) {
        const item = g.items[i]!;
        let itemDiscount = new Prisma.Decimal(0);
        if (storeDiscount.greaterThan(0) && g.subtotal.greaterThan(0)) {
          if (i === g.items.length - 1) {
            itemDiscount = roundMoney(remainingDiscount);
          } else {
            itemDiscount = roundMoney(storeDiscount.times(item.lineSubtotal).dividedBy(g.subtotal));
            remainingDiscount = remainingDiscount.minus(itemDiscount);
          }
        }
        const taxableBase = Prisma.Decimal.max(0, subMoney(item.lineSubtotal, itemDiscount));
        const itemTax = pctOf(taxableBase, item.taxRate);
        const itemTotal = addMoney(taxableBase, itemTax);
        const itemCommission = pctOf(item.lineSubtotal, item.commissionRate);

        item.discount = itemDiscount;
        item.tax = itemTax;
        item.totalPrice = itemTotal;
        storeTax = addMoney(storeTax, itemTax);
        storeCommission = addMoney(storeCommission, itemCommission);
      }

      const commissionGst = pctOf(storeCommission, config.commissionGstRatePercent);
      const totalDeduction = addMoney(storeCommission, commissionGst);
      const sellerEarnings = Prisma.Decimal.max(0, subMoney(g.subtotal, totalDeduction));

      return {
        storeId: g.storeId,
        storeName: g.storeName,
        storeSlug: g.storeSlug,
        subtotal: g.subtotal,
        discountAmount: storeDiscount,
        shippingFee,
        taxAmount: storeTax,
        platformFee: storeCommission,
        commissionGst,
        sellerEarnings,
        items: g.items,
      };
    });

    const subtotal = sumMoney(sellerPlans.map((p) => p.subtotal));
    const shippingFee = sumMoney(sellerPlans.map((p) => p.shippingFee));
    const discountAmount = sumMoney(sellerPlans.map((p) => p.discountAmount));
    const taxAmount = sumMoney(sellerPlans.map((p) => p.taxAmount));
    const totalAmount = Prisma.Decimal.max(
      0,
      addMoney(addMoney(subMoney(subtotal, discountAmount), shippingFee), taxAmount)
    );

    return {
      currency: config.currency,
      subtotal,
      shippingFee,
      discountAmount,
      taxAmount,
      totalAmount,
      couponEval,
      sellerPlans,
      reservationTtlMinutes: config.reservationTtlMinutes,
    };
  }

  public static async previewCheckout(
    userId: string,
    input: z.infer<typeof checkoutPreviewSchema>
  ) {
    if (input.shippingAddressId) {
      const addr = await prisma.address.findFirst({
        where: { id: input.shippingAddressId, userId },
      });
      if (!addr) {
        throw new NotFoundError('Shipping address not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
    }

    const plan = await this.buildCheckoutPlan(prisma, userId, {
      couponCode: input.couponCode,
      items: input.items,
      useCart: !input.items,
    });

    return {
      currency: plan.currency,
      subtotal: plan.subtotal.toFixed(2),
      shippingFee: plan.shippingFee.toFixed(2),
      discountAmount: plan.discountAmount.toFixed(2),
      taxAmount: plan.taxAmount.toFixed(2),
      totalAmount: plan.totalAmount.toFixed(2),
      appliedCoupon: plan.couponEval ? plan.couponEval.code : null,
      reservationTtlMinutes: plan.reservationTtlMinutes,
      sellerGroups: plan.sellerPlans.map((g) => ({
        storeId: g.storeId,
        storeName: g.storeName,
        storeSlug: g.storeSlug,
        subtotal: g.subtotal.toFixed(2),
        discountAmount: g.discountAmount.toFixed(2),
        shippingFee: g.shippingFee.toFixed(2),
        taxAmount: g.taxAmount.toFixed(2),
        items: g.items.map((i) => ({
          variantId: i.variantId,
          productName: i.productName,
          variantSku: i.variantSku,
          quantity: i.quantity,
          unitPrice: i.unitPrice.toFixed(2),
          discount: i.discount.toFixed(2),
          taxRate: i.taxRate.toFixed(2),
          tax: i.tax.toFixed(2),
          totalPrice: i.totalPrice.toFixed(2),
          imageUrl: i.imageUrl,
        })),
      })),
    };
  }

  public static async createCheckoutOrder(
    userId: string,
    input: z.infer<typeof checkoutCreateSchema>,
    headerIdempotencyKey?: string
  ) {
    const idempotencyKey = headerIdempotencyKey?.trim() || input.idempotencyKey?.trim() || null;

    if (idempotencyKey) {
      const existing = await prisma.order.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
        include: fullOrderInclude,
      });
      if (existing) {
        return { order: existing, idempotentReplay: true };
      }
    }

    try {
      const order = await prisma.$transaction(async (tx) => {
        // 1. Validate shipping address ownership & capture immutable snapshot
        const address = await tx.address.findFirst({
          where: { id: input.shippingAddressId, userId },
        });
        if (!address) {
          throw new NotFoundError('Shipping address not found', ErrorCode.RESOURCE_NOT_FOUND);
        }

        const shippingAddressSnapshot = {
          recipientName: address.recipientName,
          phone: address.phone,
          street: address.street,
          city: address.city,
          state: address.state,
          postalCode: address.postalCode,
          country: address.country,
        };

        // 2. Build authoritative server-side checkout plan
        const usingCart = !input.items || input.items.length === 0;
        const plan = await this.buildCheckoutPlan(tx, userId, {
          couponCode: input.couponCode,
          items: input.items,
          useCart: usingCart,
        });

        // 3. Atomically consume coupon usage slot if applied
        if (plan.couponEval) {
          await CouponService.consumeInTx(tx, plan.couponEval.couponId);
        }

        // 4. Create parent Order (strictly PENDING_PAYMENT; no fake paid marking)
        const orderNumber = generateOrderNumber('KIV');
        const createdOrder = await tx.order.create({
          data: {
            orderNumber,
            userId,
            idempotencyKey,
            couponCode: plan.couponEval?.code ?? null,
            shippingAddressId: address.id,
            shippingAddressSnapshot: shippingAddressSnapshot as Prisma.InputJsonValue,
            status: 'PENDING_PAYMENT',
            subtotal: plan.subtotal,
            shippingFee: plan.shippingFee,
            discountAmount: plan.discountAmount,
            totalAmount: plan.totalAmount,
            currency: plan.currency,
          },
        });

        // 5. Create child SellerOrders, immutable OrderItems, and reserve inventory atomically
        for (const sp of plan.sellerPlans) {
          const sellerOrder = await tx.sellerOrder.create({
            data: {
              subOrderNumber: generateOrderNumber('SUB'),
              orderId: createdOrder.id,
              storeId: sp.storeId,
              status: 'PENDING_PAYMENT',
              currency: plan.currency,
              subtotal: sp.subtotal,
              shippingFee: sp.shippingFee,
              platformFee: sp.platformFee,
              commissionGst: sp.commissionGst,
              sellerEarnings: sp.sellerEarnings,
              items: {
                create: sp.items.map((item) => ({
                  variantId: item.variantId,
                  productName: item.productName,
                  variantSku: item.variantSku,
                  variantAttributes: item.variantAttributes as Prisma.InputJsonValue,
                  unitPrice: item.unitPrice,
                  quantity: item.quantity,
                  discount: item.discount,
                  taxRate: item.taxRate,
                  tax: item.tax,
                  totalPrice: item.totalPrice,
                  imageUrl: item.imageUrl,
                  storeId: item.storeId,
                  storeName: item.storeName,
                })),
              },
            },
          });

          for (const item of sp.items) {
            await InventoryService.reserveInTx(tx, {
              variantId: item.variantId,
              quantity: item.quantity,
              orderId: createdOrder.id,
              ttlMinutes: plan.reservationTtlMinutes,
            });
          }

          void sellerOrder;
        }

        // 6. Clear customer cart items when checking out from cart
        if (usingCart) {
          const cart = await tx.cart.findUnique({ where: { userId } });
          if (cart) {
            await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
          }
        }

        return tx.order.findUniqueOrThrow({
          where: { id: createdOrder.id },
          include: fullOrderInclude,
        });
      });

      return { order, idempotentReplay: false };
    } catch (err) {
      // Handle concurrent duplicate checkout request hitting unique (userId, idempotencyKey)
      if (
        idempotencyKey &&
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const existing = await prisma.order.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey } },
          include: fullOrderInclude,
        });
        if (existing) {
          return { order: existing, idempotentReplay: true };
        }
      }
      throw err;
    }
  }

  public static async listCustomerOrders(userId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const where: Prisma.OrderWhereInput = { userId };

    const [total, orders] = await prisma.$transaction([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: fullOrderInclude,
      }),
    ]);

    return { orders, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async getCustomerOrder(userId: string, orderId: string) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, userId },
      include: fullOrderInclude,
    });
    if (!order) {
      throw new NotFoundError('Order not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return order;
  }

  public static async cancelCustomerOrder(userId: string, orderId: string, reason?: string) {
    return prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({
        where: { id: orderId, userId },
        include: { sellerOrders: true },
      });
      if (!order) {
        throw new NotFoundError('Order not found', ErrorCode.RESOURCE_NOT_FOUND);
      }

      // Idempotent repeat cancellation
      if (order.status === 'CANCELLED') {
        return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: fullOrderInclude });
      }

      if (order.status !== 'PENDING_PAYMENT') {
        throw new ConflictError(
          `Orders in status "${order.status}" cannot be self-cancelled`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const now = new Date();
      await tx.sellerOrder.updateMany({
        where: { orderId, status: { not: 'CANCELLED' } },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancellationReason: reason ?? 'Cancelled by customer',
        },
      });

      await tx.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED' },
      });

      await InventoryService.releaseByOrderInTx(tx, orderId);

      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: fullOrderInclude });
    });
  }

  public static async listSellerOrders(storeId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const status =
      typeof query.status === 'string' &&
      ['PENDING_PAYMENT', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].includes(
        query.status
      )
        ? (query.status as SellerOrderStatus)
        : undefined;

    const where: Prisma.SellerOrderWhereInput = {
      storeId,
      ...(status ? { status } : {}),
    };

    const [total, orders] = await prisma.$transaction([
      prisma.sellerOrder.count({ where }),
      prisma.sellerOrder.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          items: true,
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              shippingAddressSnapshot: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);

    return { orders, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async getSellerOrder(
    sellerOrderId: string,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    const sellerOrder = await prisma.sellerOrder.findUnique({
      where: { id: sellerOrderId },
      include: {
        items: true,
        store: { select: { id: true, name: true, slug: true } },
        order: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            shippingAddressSnapshot: true,
            currency: true,
            createdAt: true,
          },
        },
      },
    });
    if (!sellerOrder) {
      throw new NotFoundError('Seller order not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (actor.role !== 'ADMIN' && sellerOrder.storeId !== actor.storeId) {
      throw new ForbiddenError(
        'Access denied: you do not own this seller order',
        ErrorCode.UNAUTHORIZED_STORE_ACCESS
      );
    }
    return sellerOrder;
  }

  public static async updateSellerOrderStatus(
    sellerOrderId: string,
    input: z.infer<typeof updateSellerOrderStatusSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    return prisma.$transaction(async (tx) => {
      const sellerOrder = await tx.sellerOrder.findUnique({
        where: { id: sellerOrderId },
        include: { items: true, order: { include: { sellerOrders: true } } },
      });
      if (!sellerOrder) {
        throw new NotFoundError('Seller order not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
      if (actor.role !== 'ADMIN' && sellerOrder.storeId !== actor.storeId) {
        throw new ForbiddenError(
          'Access denied: you do not own this seller order',
          ErrorCode.UNAUTHORIZED_STORE_ACCESS
        );
      }

      // Idempotent repeat cancellation
      if (input.status === 'CANCELLED' && sellerOrder.status === 'CANCELLED') {
        return tx.sellerOrder.findUniqueOrThrow({
          where: { id: sellerOrderId },
          include: { items: true, order: true },
        });
      }

      const allowed = SELLER_ORDER_TRANSITIONS[sellerOrder.status];
      if (!allowed.includes(input.status)) {
        throw new ConflictError(
          `Invalid order transition from "${sellerOrder.status}" to "${input.status}"`,
          ErrorCode.CONFLICT_ERROR
        );
      }

      const now = new Date();
      const updated = await tx.sellerOrder.update({
        where: { id: sellerOrderId },
        data: {
          status: input.status,
          ...(input.status === 'SHIPPED'
            ? {
                trackingNumber: input.trackingNumber ?? sellerOrder.trackingNumber,
                courierName: input.courierName ?? sellerOrder.courierName,
                shippedAt: now,
              }
            : {}),
          ...(input.status === 'DELIVERED' ? { deliveredAt: now } : {}),
          ...(input.status === 'CANCELLED'
            ? {
                cancelledAt: now,
                cancellationReason:
                  input.cancellationReason ??
                  (actor.role === 'ADMIN' ? 'Cancelled by admin' : 'Cancelled by seller'),
              }
            : {}),
        },
        include: { items: true },
      });

      if (input.status === 'CANCELLED') {
        // Release active reservations for this seller's variants on the parent order
        const variantIds = sellerOrder.items
          .map((i) => i.variantId)
          .filter((id): id is string => Boolean(id));
        if (sellerOrder.status === 'PENDING_PAYMENT') {
          if (variantIds.length > 0) {
            const active = await tx.inventoryReservation.findMany({
              where: {
                orderId: sellerOrder.orderId,
                variantId: { in: variantIds },
                status: 'ACTIVE',
              },
              select: { id: true },
            });
            for (const r of active) {
              await InventoryService.releaseInTx(tx, r.id);
            }
          }
        } else {
          // Paid/Processing cancellation restores committed physical stock
          await InventoryService.restoreCommittedStockInTx(tx, sellerOrder.items);
        }
      }

      // Roll up parent order status
      const siblingStatuses = sellerOrder.order.sellerOrders.map((so) =>
        so.id === sellerOrderId ? input.status : so.status
      );
      const nextParentStatus = rollupParentOrderStatus(siblingStatuses);
      await tx.order.update({
        where: { id: sellerOrder.orderId },
        data: { status: nextParentStatus },
      });

      return updated;
    });
  }

  public static async listAdminOrders(query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const status =
      typeof query.status === 'string' &&
      [
        'PENDING_PAYMENT',
        'PAID',
        'PROCESSING',
        'PARTIALLY_SHIPPED',
        'SHIPPED',
        'PARTIALLY_DELIVERED',
        'DELIVERED',
        'PARTIALLY_CANCELLED',
        'CANCELLED',
        'EXPIRED',
      ].includes(query.status)
        ? (query.status as OrderStatus)
        : undefined;

    const where: Prisma.OrderWhereInput = status ? { status } : {};

    const [total, orders] = await prisma.$transaction([
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          ...fullOrderInclude,
          user: { select: { id: true, email: true, phone: true } },
        },
      }),
    ]);

    return { orders, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async getAdminOrder(orderId: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        ...fullOrderInclude,
        user: { select: { id: true, email: true, phone: true } },
        payment: true,
      },
    });
    if (!order) {
      throw new NotFoundError('Order not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return order;
  }
}

// ==============================================================================
// ROUTERS: /api/v1/checkout and /api/v1/orders
// ==============================================================================

const checkoutRouter: Router = Router();
checkoutRouter.use(authenticateAccessToken);

checkoutRouter.post(
  '/preview',
  validateBody(checkoutPreviewSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const preview = await OrderService.previewCheckout(req.user!.userId, req.body);
      ApiResponseBuilder.success(res, preview, HttpStatus.OK, 'Checkout preview calculated');
    } catch (err) {
      next(err);
    }
  }
);

checkoutRouter.post(
  '/',
  validateBody(checkoutCreateSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const headerKey =
        typeof req.headers['idempotency-key'] === 'string'
          ? req.headers['idempotency-key']
          : undefined;
      const { order, idempotentReplay } = await OrderService.createCheckoutOrder(
        req.user!.userId,
        req.body,
        headerKey
      );
      ApiResponseBuilder.success(
        res,
        { order, idempotentReplay },
        idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED,
        idempotentReplay
          ? 'Existing order returned for idempotency key'
          : 'Order created (pending payment)'
      );
    } catch (err) {
      next(err);
    }
  }
);

const orderRouter: Router = Router();
orderRouter.use(authenticateAccessToken);

// Customer orders
orderRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { orders, meta } = await OrderService.listCustomerOrders(
      req.user!.userId,
      req.query as Record<string, unknown>
    );
    ApiResponseBuilder.success(res, orders, HttpStatus.OK, 'Orders retrieved', meta);
  } catch (err) {
    next(err);
  }
});

// Seller orders
orderRouter.get(
  '/seller/me',
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { orders, meta } = await OrderService.listSellerOrders(
        req.user!.storeId!,
        req.query as Record<string, unknown>
      );
      ApiResponseBuilder.success(res, orders, HttpStatus.OK, 'Seller orders retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

orderRouter.get(
  '/seller/:sellerOrderId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const order = await OrderService.getSellerOrder(req.params.sellerOrderId!, req.user!);
      ApiResponseBuilder.success(res, order, HttpStatus.OK, 'Seller order retrieved');
    } catch (err) {
      next(err);
    }
  }
);

orderRouter.patch(
  '/seller/:sellerOrderId/status',
  validateBody(updateSellerOrderStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const updated = await OrderService.updateSellerOrderStatus(
        req.params.sellerOrderId!,
        req.body,
        req.user!
      );
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Seller order status updated');
    } catch (err) {
      next(err);
    }
  }
);

// Admin orders
orderRouter.get(
  '/admin/all',
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { orders, meta } = await OrderService.listAdminOrders(
        req.query as Record<string, unknown>
      );
      ApiResponseBuilder.success(res, orders, HttpStatus.OK, 'All orders retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

orderRouter.get(
  '/admin/:orderId',
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const order = await OrderService.getAdminOrder(req.params.orderId!);
      ApiResponseBuilder.success(res, order, HttpStatus.OK, 'Order details retrieved');
    } catch (err) {
      next(err);
    }
  }
);

// Customer order detail & cancellation
orderRouter.get('/:orderId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const order = await OrderService.getCustomerOrder(req.user!.userId, req.params.orderId!);
    ApiResponseBuilder.success(res, order, HttpStatus.OK, 'Order retrieved');
  } catch (err) {
    next(err);
  }
});

orderRouter.post(
  '/:orderId/cancel',
  validateBody(cancelOrderSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const order = await OrderService.cancelCustomerOrder(
        req.user!.userId,
        req.params.orderId!,
        req.body?.reason
      );
      ApiResponseBuilder.success(res, order, HttpStatus.OK, 'Order cancelled');
    } catch (err) {
      next(err);
    }
  }
);

export const checkoutRoutes: Router = checkoutRouter;
export const orderRoutes: Router = orderRouter;
