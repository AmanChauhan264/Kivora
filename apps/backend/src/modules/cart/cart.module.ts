import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { getCommerceConfig } from '../../config/commerce';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { ConflictError, NotFoundError } from '../../utils/errors';
import { addMoney, mulMoney, pctOf, sumMoney } from '../../utils/money';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { validateBody } from '../auth/auth.validation';

export const addCartItemSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().positive().max(100),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().positive().max(100),
});

const cartInclude = {
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      variant: {
        include: {
          inventory: true,
          product: {
            include: {
              store: { select: { id: true, name: true, slug: true, status: true } },
              category: { select: { id: true, name: true, isActive: true, commissionRate: true } },
              images: {
                where: { isPrimary: true },
                take: 1,
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

export class CartService {
  private static async getOrCreateCart(userId: string) {
    const existing = await prisma.cart.findUnique({ where: { userId } });
    if (existing) return existing;
    return prisma.cart.create({ data: { userId } });
  }

  public static async getCartWithSummary(userId: string) {
    await this.getOrCreateCart(userId);
    const cart = await prisma.cart.findUniqueOrThrow({
      where: { userId },
      include: cartInclude,
    });

    const config = getCommerceConfig();
    type GroupItem = {
      id: string;
      variantId: string;
      productId: string;
      productName: string;
      sku: string;
      attributes: Prisma.JsonValue;
      imageUrl: string | null;
      quantity: number;
      unitPrice: string;
      lineTotal: string;
      availableQuantity: number;
      isAvailable: boolean;
      availabilityIssue: string | null;
    };
    const groupMap = new Map<
      string,
      {
        storeId: string;
        storeName: string;
        storeSlug: string;
        items: GroupItem[];
        subtotal: Prisma.Decimal;
      }
    >();

    let itemsCount = 0;
    let hasUnavailableItems = false;

    for (const item of cart.items) {
      const v = item.variant;
      const p = v.product;
      const s = p.store;
      const availableQty = v.inventory
        ? Math.max(0, v.inventory.quantity - v.inventory.reservedQuantity)
        : 0;

      let issue: string | null = null;
      if (s.status !== 'ACTIVE') issue = 'Store is currently unavailable';
      else if (p.status !== 'ACTIVE' || p.isDeleted) issue = 'Product is no longer active';
      else if (!p.category.isActive) issue = 'Category is currently inactive';
      else if (!v.isAvailable) issue = 'Variant is unavailable';
      else if (availableQty < item.quantity) {
        issue = `Only ${availableQty} units available`;
      }

      if (issue) hasUnavailableItems = true;

      const lineTotal = mulMoney(v.price, item.quantity);
      itemsCount += item.quantity;

      const existingGroup = groupMap.get(s.id) ?? {
        storeId: s.id,
        storeName: s.name,
        storeSlug: s.slug,
        items: [],
        subtotal: new Prisma.Decimal(0),
      };

      existingGroup.items.push({
        id: item.id,
        variantId: v.id,
        productId: p.id,
        productName: p.name,
        sku: v.sku,
        attributes: v.attributes,
        imageUrl: p.images[0]?.url ?? null,
        quantity: item.quantity,
        unitPrice: v.price.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
        availableQuantity: availableQty,
        isAvailable: issue === null,
        availabilityIssue: issue,
      });
      existingGroup.subtotal = addMoney(existingGroup.subtotal, lineTotal);
      groupMap.set(s.id, existingGroup);
    }

    const vendorGroups = [...groupMap.values()].map((g) => {
      const estimatedShipping = g.subtotal.greaterThanOrEqualTo(
        config.freeShippingThresholdPerStore
      )
        ? new Prisma.Decimal(0)
        : config.flatShippingFeePerStore;
      return {
        storeId: g.storeId,
        storeName: g.storeName,
        storeSlug: g.storeSlug,
        items: g.items,
        subtotal: g.subtotal.toFixed(2),
        estimatedShipping: estimatedShipping.toFixed(2),
      };
    });

    const subtotal = sumMoney([...groupMap.values()].map((g) => g.subtotal));
    const estimatedShipping = sumMoney(vendorGroups.map((g) => g.estimatedShipping));
    const estimatedTax = pctOf(subtotal, config.defaultTaxRatePercent);
    const total = addMoney(addMoney(subtotal, estimatedShipping), estimatedTax);

    return {
      cartId: cart.id,
      currency: config.currency,
      itemsCount,
      hasUnavailableItems,
      vendorGroups,
      summary: {
        itemsCount,
        subtotal: subtotal.toFixed(2),
        estimatedShipping: estimatedShipping.toFixed(2),
        estimatedTax: estimatedTax.toFixed(2),
        total: total.toFixed(2),
      },
      updatedAt: cart.updatedAt,
    };
  }

  public static async addItem(userId: string, variantId: string, quantity: number) {
    const variant = await prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        inventory: true,
        product: {
          include: {
            store: { select: { status: true } },
            category: { select: { isActive: true } },
          },
        },
      },
    });

    if (
      !variant ||
      !variant.isAvailable ||
      variant.product.isDeleted ||
      variant.product.status !== 'ACTIVE' ||
      variant.product.store.status !== 'ACTIVE' ||
      !variant.product.category.isActive
    ) {
      throw new NotFoundError('Available product variant not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    const availableQty = variant.inventory
      ? variant.inventory.quantity - variant.inventory.reservedQuantity
      : 0;

    const cart = await this.getOrCreateCart(userId);
    const existingItem = await prisma.cartItem.findUnique({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
    });

    const targetQty = existingItem ? existingItem.quantity + quantity : quantity;
    if (availableQty < targetQty) {
      throw new ConflictError(
        `Insufficient stock: requested ${targetQty}, available ${Math.max(0, availableQty)}`,
        ErrorCode.INSUFFICIENT_STOCK
      );
    }

    await prisma.cartItem.upsert({
      where: { cartId_variantId: { cartId: cart.id, variantId } },
      create: { cartId: cart.id, variantId, quantity },
      update: { quantity: targetQty },
    });

    return this.getCartWithSummary(userId);
  }

  public static async updateItem(userId: string, itemId: string, quantity: number) {
    const cart = await this.getOrCreateCart(userId);
    const item = await prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
      include: {
        variant: {
          include: {
            inventory: true,
            product: { include: { store: true, category: true } },
          },
        },
      },
    });
    if (!item) {
      throw new NotFoundError('Cart item not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    const availableQty = item.variant.inventory
      ? item.variant.inventory.quantity - item.variant.inventory.reservedQuantity
      : 0;

    if (
      !item.variant.isAvailable ||
      item.variant.product.status !== 'ACTIVE' ||
      item.variant.product.isDeleted ||
      item.variant.product.store.status !== 'ACTIVE'
    ) {
      throw new ConflictError('Product variant is no longer available', ErrorCode.CONFLICT_ERROR);
    }
    if (availableQty < quantity) {
      throw new ConflictError(
        `Insufficient stock: requested ${quantity}, available ${Math.max(0, availableQty)}`,
        ErrorCode.INSUFFICIENT_STOCK
      );
    }

    await prisma.cartItem.update({
      where: { id: itemId },
      data: { quantity },
    });

    return this.getCartWithSummary(userId);
  }

  public static async removeItem(userId: string, itemId: string) {
    const cart = await this.getOrCreateCart(userId);
    const item = await prisma.cartItem.findFirst({ where: { id: itemId, cartId: cart.id } });
    if (!item) {
      throw new NotFoundError('Cart item not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    await prisma.cartItem.delete({ where: { id: itemId } });
    return this.getCartWithSummary(userId);
  }

  public static async clear(userId: string) {
    const cart = await this.getOrCreateCart(userId);
    await prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    return this.getCartWithSummary(userId);
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await CartService.getCartWithSummary(req.user!.userId);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Cart retrieved');
  } catch (err) {
    next(err);
  }
});

router.get('/summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await CartService.getCartWithSummary(req.user!.userId);
    ApiResponseBuilder.success(res, data.summary, HttpStatus.OK, 'Cart summary retrieved');
  } catch (err) {
    next(err);
  }
});

router.post(
  '/items',
  validateBody(addCartItemSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await CartService.addItem(
        req.user!.userId,
        req.body.variantId,
        req.body.quantity
      );
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Item added to cart');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/items/:itemId',
  validateBody(updateCartItemSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await CartService.updateItem(
        req.user!.userId,
        req.params.itemId!,
        req.body.quantity
      );
      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Cart item updated');
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/items/:itemId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await CartService.removeItem(req.user!.userId, req.params.itemId!);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Cart item removed');
  } catch (err) {
    next(err);
  }
});

router.delete('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await CartService.clear(req.user!.userId);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Cart cleared');
  } catch (err) {
    next(err);
  }
});

export const cartRoutes: Router = router;
