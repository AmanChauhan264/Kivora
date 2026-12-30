import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { generateUniqueSlug } from '../../utils/slug';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import {
  requireApprovedSeller,
  requireRole,
  requireStoreOwnership,
} from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';
import { ImageStorageService } from '../../services/image-storage.service';

export const variantAttributeSchema = z.object({
  attributeName: z.string().trim().min(1).max(60),
  value: z.string().trim().min(1).max(120),
});

export const createVariantSchema = z.object({
  sku: z.string().trim().min(3).max(80),
  price: z.number().positive(),
  compareAtPrice: z.number().positive().optional().nullable(),
  attributes: z.array(variantAttributeSchema).min(1),
  isAvailable: z.boolean().optional(),
  quantity: z.number().int().nonnegative().default(0),
  lowStockThreshold: z.number().int().nonnegative().default(5),
});

export const updateVariantSchema = z.object({
  sku: z.string().trim().min(3).max(80).optional(),
  price: z.number().positive().optional(),
  compareAtPrice: z.number().positive().optional().nullable(),
  attributes: z.array(variantAttributeSchema).min(1).optional(),
  isAvailable: z.boolean().optional(),
});

export const productImageInputSchema = z.object({
  url: z.string().url(),
  publicId: z.string().trim().min(1).max(255),
  isPrimary: z.boolean().optional(),
  order: z.number().int().nonnegative().optional(),
});

export const createProductSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(5000),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
  variants: z.array(createVariantSchema).min(1).max(100),
  images: z.array(productImageInputSchema).max(20).optional(),
});

export const updateProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  name: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(10).max(5000).optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']).optional(),
});

export const signUploadSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().positive(),
});

export const adminModerateProductSchema = z.object({
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']),
});

const publicProductInclude = {
  category: { select: { id: true, name: true, slug: true, commissionRate: true } },
  store: { select: { id: true, name: true, slug: true, logoUrl: true, status: true } },
  images: { orderBy: [{ isPrimary: 'desc' as const }, { order: 'asc' as const }] },
  variants: {
    where: { isAvailable: true },
    orderBy: { price: 'asc' as const },
    include: { inventory: true },
  },
} satisfies Prisma.ProductInclude;

export class ProductService {
  /**
   * Public catalog search, filtering, sorting, and bounded pagination.
   * Exposes ONLY ACTIVE, non-deleted products from ACTIVE stores in ACTIVE categories.
   */
  public static async searchPublic(query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const q = typeof query.q === 'string' && query.q.trim() ? query.q.trim() : undefined;
    const categoryId =
      typeof query.categoryId === 'string' && query.categoryId.trim()
        ? query.categoryId.trim()
        : undefined;
    const categorySlug =
      typeof query.categorySlug === 'string' && query.categorySlug.trim()
        ? query.categorySlug.trim()
        : undefined;
    const storeId =
      typeof query.storeId === 'string' && query.storeId.trim() ? query.storeId.trim() : undefined;
    const minPriceRaw = query.minPrice !== undefined ? Number(query.minPrice) : undefined;
    const maxPriceRaw = query.maxPrice !== undefined ? Number(query.maxPrice) : undefined;
    const minPrice =
      minPriceRaw !== undefined && Number.isFinite(minPriceRaw) && minPriceRaw >= 0
        ? minPriceRaw
        : undefined;
    const maxPrice =
      maxPriceRaw !== undefined && Number.isFinite(maxPriceRaw) && maxPriceRaw >= 0
        ? maxPriceRaw
        : undefined;
    const inStock = query.inStock === 'true';
    const sort = typeof query.sort === 'string' ? query.sort : 'newest';

    const variantSome: Prisma.ProductVariantWhereInput = {
      isAvailable: true,
      ...(minPrice !== undefined || maxPrice !== undefined
        ? {
            price: {
              ...(minPrice !== undefined ? { gte: minPrice } : {}),
              ...(maxPrice !== undefined ? { lte: maxPrice } : {}),
            },
          }
        : {}),
      ...(inStock ? { inventory: { quantity: { gt: 0 } } } : {}),
    };

    const where: Prisma.ProductWhereInput = {
      status: 'ACTIVE',
      isDeleted: false,
      store: { status: 'ACTIVE' },
      category: {
        isActive: true,
        ...(categorySlug ? { slug: categorySlug } : {}),
      },
      ...(categoryId ? { categoryId } : {}),
      ...(storeId ? { storeId } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { description: { contains: q, mode: 'insensitive' } },
              { variants: { some: { sku: { contains: q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
      ...(minPrice !== undefined || maxPrice !== undefined || inStock
        ? { variants: { some: variantSome } }
        : {}),
    };

    let orderBy: Prisma.ProductOrderByWithRelationInput[] = [{ createdAt: 'desc' }];
    if (sort === 'price_asc' || sort === 'price_desc') {
      // Sort by createdAt deterministically after JS-level min-variant sort within page,
      // OR fetch matching IDs ordered via aggregate variant price (simple & indexed).
      const matching = await prisma.product.findMany({
        where,
        select: {
          id: true,
          createdAt: true,
          variants: {
            where: { isAvailable: true },
            select: {
              price: true,
              inventory: { select: { quantity: true, reservedQuantity: true } },
            },
            orderBy: { price: 'asc' },
            take: 1,
          },
        },
      });

      const filtered = inStock
        ? matching.filter((p) =>
            p.variants.some(
              (v) => v.inventory && v.inventory.quantity - v.inventory.reservedQuantity > 0
            )
          )
        : matching;

      filtered.sort((a, b) => {
        const pa = a.variants[0] ? Number(a.variants[0].price) : Number.MAX_SAFE_INTEGER;
        const pb = b.variants[0] ? Number(b.variants[0].price) : Number.MAX_SAFE_INTEGER;
        return sort === 'price_asc' ? pa - pb : pb - pa;
      });

      const total = filtered.length;
      const pageIds = filtered.slice(skip, skip + limit).map((p) => p.id);
      const rows = pageIds.length
        ? await prisma.product.findMany({
            where: { id: { in: pageIds } },
            include: publicProductInclude,
          })
        : [];
      const rowMap = new Map(rows.map((r) => [r.id, r]));
      const ordered = pageIds
        .map((id) => rowMap.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .map((p) => this.attachAvailableStock(p));

      return { products: ordered, meta: buildPaginationMeta(page, limit, total) };
    }

    if (sort === 'oldest') {
      orderBy = [{ createdAt: 'asc' }];
    }

    const [total, products] = await prisma.$transaction([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: publicProductInclude,
      }),
    ]);

    return {
      products: products.map((p) => this.attachAvailableStock(p)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  public static async getPublicByIdOrSlug(idOrSlug: string) {
    const product = await prisma.product.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        status: 'ACTIVE',
        isDeleted: false,
        store: { status: 'ACTIVE' },
        category: { isActive: true },
      },
      include: {
        ...publicProductInclude,
        reviews: {
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            user: {
              select: {
                id: true,
                customerProfile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
    });
    if (!product) {
      throw new NotFoundError('Product not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return this.attachAvailableStock(product);
  }

  public static async listForSellerStore(storeId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const status =
      typeof query.status === 'string' && ['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(query.status)
        ? (query.status as 'DRAFT' | 'ACTIVE' | 'ARCHIVED')
        : undefined;

    const where: Prisma.ProductWhereInput = {
      storeId,
      isDeleted: false,
      ...(status ? { status } : {}),
    };

    const [total, products] = await prisma.$transaction([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          category: { select: { id: true, name: true, slug: true } },
          images: { orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }] },
          variants: { include: { inventory: true } },
        },
      }),
    ]);

    return {
      products: products.map((p) => this.attachAvailableStock(p)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  public static async create(storeId: string, input: z.infer<typeof createProductSchema>) {
    const category = await prisma.category.findUnique({ where: { id: input.categoryId } });
    if (!category || !category.isActive) {
      throw new NotFoundError('Active category not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    // Check duplicate SKUs inside request payload
    const skuSet = new Set<string>();
    for (const v of input.variants) {
      const normalized = v.sku.toUpperCase();
      if (skuSet.has(normalized)) {
        throw new BadRequestError(
          `Duplicate SKU "${v.sku}" in request`,
          ErrorCode.VALIDATION_ERROR
        );
      }
      skuSet.add(normalized);
    }

    if (input.images) {
      for (const img of input.images) {
        ImageStorageService.validateAssetReference(img.url, img.publicId);
      }
    }

    const slug = await generateUniqueSlug(input.name, async (c) => {
      return Boolean(await prisma.product.findUnique({ where: { slug: c }, select: { id: true } }));
    });

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          storeId,
          categoryId: input.categoryId,
          name: input.name,
          slug,
          description: input.description,
          status: input.status ?? 'DRAFT',
          images: input.images?.length
            ? {
                create: input.images.map((img, idx) => ({
                  url: img.url,
                  publicId: img.publicId,
                  isPrimary: img.isPrimary ?? idx === 0,
                  order: img.order ?? idx,
                })),
              }
            : undefined,
        },
      });

      for (const v of input.variants) {
        const variant = await tx.productVariant.create({
          data: {
            productId: product.id,
            sku: v.sku.toUpperCase(),
            price: v.price,
            compareAtPrice: v.compareAtPrice ?? null,
            attributes: v.attributes as unknown as Prisma.InputJsonValue,
            isAvailable: v.isAvailable ?? true,
          },
        });
        await tx.inventoryItem.create({
          data: {
            variantId: variant.id,
            quantity: v.quantity,
            reservedQuantity: 0,
            lowStockThreshold: v.lowStockThreshold,
          },
        });
      }

      return tx.product.findUniqueOrThrow({
        where: { id: product.id },
        include: {
          category: true,
          store: { select: { id: true, name: true, slug: true, status: true } },
          images: { orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }] },
          variants: { include: { inventory: true } },
        },
      });
    });

    return this.attachAvailableStock(created);
  }

  public static async assertProductAccess(
    productId: string,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    const product = await prisma.product.findFirst({
      where: { id: productId, isDeleted: false },
      include: { store: true },
    });
    if (!product) {
      throw new NotFoundError('Product not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (actor.role !== 'ADMIN') {
      if (!actor.storeId || product.storeId !== actor.storeId) {
        throw new ForbiddenError(
          'Access denied: you do not own this product',
          ErrorCode.UNAUTHORIZED_STORE_ACCESS
        );
      }
    }
    return product;
  }

  public static async update(
    productId: string,
    input: z.infer<typeof updateProductSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    const existing = await this.assertProductAccess(productId, actor);

    if (input.categoryId) {
      const cat = await prisma.category.findUnique({ where: { id: input.categoryId } });
      if (!cat || !cat.isActive) {
        throw new NotFoundError('Active category not found', ErrorCode.RESOURCE_NOT_FOUND);
      }
    }

    let nextSlug: string | undefined;
    if (input.name && input.name !== existing.name) {
      nextSlug = await generateUniqueSlug(input.name, async (c) => {
        const hit = await prisma.product.findUnique({ where: { slug: c }, select: { id: true } });
        return Boolean(hit && hit.id !== productId);
      });
    }

    const updated = await prisma.product.update({
      where: { id: productId },
      data: {
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      include: {
        category: true,
        images: { orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }] },
        variants: { include: { inventory: true } },
      },
    });
    return this.attachAvailableStock(updated);
  }

  public static async addVariant(
    productId: string,
    input: z.infer<typeof createVariantSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    await this.assertProductAccess(productId, actor);
    const normalizedSku = input.sku.toUpperCase();
    const existingSku = await prisma.productVariant.findUnique({ where: { sku: normalizedSku } });
    if (existingSku) {
      throw new ConflictError(`SKU "${normalizedSku}" already exists`, ErrorCode.CONFLICT_ERROR);
    }

    return prisma.$transaction(async (tx) => {
      const variant = await tx.productVariant.create({
        data: {
          productId,
          sku: normalizedSku,
          price: input.price,
          compareAtPrice: input.compareAtPrice ?? null,
          attributes: input.attributes as unknown as Prisma.InputJsonValue,
          isAvailable: input.isAvailable ?? true,
        },
      });
      const inventory = await tx.inventoryItem.create({
        data: {
          variantId: variant.id,
          quantity: input.quantity,
          reservedQuantity: 0,
          lowStockThreshold: input.lowStockThreshold,
        },
      });
      return {
        ...variant,
        inventory: {
          ...inventory,
          availableQuantity: inventory.quantity - inventory.reservedQuantity,
        },
      };
    });
  }

  public static async updateVariant(
    productId: string,
    variantId: string,
    input: z.infer<typeof updateVariantSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    await this.assertProductAccess(productId, actor);
    const variant = await prisma.productVariant.findFirst({
      where: { id: variantId, productId },
    });
    if (!variant) {
      throw new NotFoundError('Product variant not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    return prisma.productVariant.update({
      where: { id: variantId },
      data: {
        ...(input.sku !== undefined ? { sku: input.sku.toUpperCase() } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}),
        ...(input.compareAtPrice !== undefined ? { compareAtPrice: input.compareAtPrice } : {}),
        ...(input.attributes !== undefined
          ? { attributes: input.attributes as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
      },
      include: { inventory: true },
    });
  }

  public static async addImage(
    productId: string,
    input: z.infer<typeof productImageInputSchema>,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    await this.assertProductAccess(productId, actor);
    ImageStorageService.validateAssetReference(input.url, input.publicId);

    return prisma.$transaction(async (tx) => {
      if (input.isPrimary) {
        await tx.productImage.updateMany({
          where: { productId },
          data: { isPrimary: false },
        });
      }
      return tx.productImage.create({
        data: {
          productId,
          url: input.url,
          publicId: input.publicId,
          isPrimary: input.isPrimary ?? false,
          order: input.order ?? 0,
        },
      });
    });
  }

  public static async deleteImage(
    productId: string,
    imageId: string,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    await this.assertProductAccess(productId, actor);
    const image = await prisma.productImage.findFirst({ where: { id: imageId, productId } });
    if (!image) {
      throw new NotFoundError('Product image not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    await prisma.productImage.delete({ where: { id: imageId } });
    return { deleted: true, id: imageId };
  }

  public static async archive(
    productId: string,
    actor: { userId: string; role: string; storeId?: string }
  ) {
    await this.assertProductAccess(productId, actor);
    return prisma.product.update({
      where: { id: productId },
      data: { status: 'ARCHIVED' },
    });
  }

  private static attachAvailableStock<
    T extends {
      variants?: Array<{
        inventory?: { quantity: number; reservedQuantity: number } | null;
      }>;
    },
  >(product: T): T {
    if (!product.variants) return product;
    return {
      ...product,
      variants: product.variants.map((v) => ({
        ...v,
        ...(v.inventory
          ? {
              inventory: {
                ...v.inventory,
                availableQuantity: Math.max(0, v.inventory.quantity - v.inventory.reservedQuantity),
              },
            }
          : {}),
      })),
    };
  }
}

const router: Router = Router();

// Public discovery & search
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { products, meta } = await ProductService.searchPublic(
      req.query as Record<string, unknown>
    );
    ApiResponseBuilder.success(res, products, HttpStatus.OK, 'Products retrieved', meta);
  } catch (err) {
    next(err);
  }
});

// Seller list own store products
router.get(
  '/seller/me',
  authenticateAccessToken,
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { products, meta } = await ProductService.listForSellerStore(
        req.user!.storeId!,
        req.query as Record<string, unknown>
      );
      ApiResponseBuilder.success(res, products, HttpStatus.OK, 'Seller products retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

// Seller create product (always uses verified req.user.storeId, never trusts client storeId)
router.post(
  '/',
  authenticateAccessToken,
  requireApprovedSeller,
  validateBody(createProductSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const product = await ProductService.create(req.user!.storeId!, req.body);
      ApiResponseBuilder.success(res, product, HttpStatus.CREATED, 'Product created');
    } catch (err) {
      next(err);
    }
  }
);

// Store-scoped create route (checks store ownership)
router.post(
  '/stores/:storeId',
  authenticateAccessToken,
  requireApprovedSeller,
  requireStoreOwnership('storeId'),
  validateBody(createProductSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const product = await ProductService.create(req.params.storeId!, req.body);
      ApiResponseBuilder.success(res, product, HttpStatus.CREATED, 'Product created');
    } catch (err) {
      next(err);
    }
  }
);

// Public product detail by ID or slug
router.get('/:idOrSlug', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const product = await ProductService.getPublicByIdOrSlug(req.params.idOrSlug!);
    ApiResponseBuilder.success(res, product, HttpStatus.OK, 'Product details retrieved');
  } catch (err) {
    next(err);
  }
});

// Seller or Admin update product
router.patch(
  '/:productId',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const parsed = updateProductSchema.parse(req.body);
      const updated = await ProductService.update(req.params.productId!, parsed, req.user!);
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Product updated');
    } catch (err) {
      next(err);
    }
  }
);

// Archive product
router.post(
  '/:productId/archive',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user!.role === 'SELLER') {
        await new Promise<void>((resolve, reject) =>
          requireApprovedSeller(req, res, (err) => (err ? reject(err) : resolve()))
        );
      } else if (req.user!.role !== 'ADMIN') {
        throw new ForbiddenError('Access forbidden', ErrorCode.FORBIDDEN_ACCESS);
      }
      const archived = await ProductService.archive(req.params.productId!, req.user!);
      ApiResponseBuilder.success(res, archived, HttpStatus.OK, 'Product archived');
    } catch (err) {
      next(err);
    }
  }
);

// Admin moderation
router.patch(
  '/:productId/moderate',
  authenticateAccessToken,
  requireRole('ADMIN'),
  validateBody(adminModerateProductSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await ProductService.update(
        req.params.productId!,
        { status: req.body.status },
        req.user!
      );
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Product status moderated');
    } catch (err) {
      next(err);
    }
  }
);

// Variant management
router.post(
  '/:productId/variants',
  authenticateAccessToken,
  requireApprovedSeller,
  validateBody(createVariantSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const variant = await ProductService.addVariant(req.params.productId!, req.body, req.user!);
      ApiResponseBuilder.success(res, variant, HttpStatus.CREATED, 'Variant added');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:productId/variants/:variantId',
  authenticateAccessToken,
  requireApprovedSeller,
  validateBody(updateVariantSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const variant = await ProductService.updateVariant(
        req.params.productId!,
        req.params.variantId!,
        req.body,
        req.user!
      );
      ApiResponseBuilder.success(res, variant, HttpStatus.OK, 'Variant updated');
    } catch (err) {
      next(err);
    }
  }
);

// Image upload signing + metadata registration
router.post(
  '/:productId/images/sign-upload',
  authenticateAccessToken,
  requireApprovedSeller,
  validateBody(signUploadSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const product = await ProductService.assertProductAccess(req.params.productId!, req.user!);
      const signed = ImageStorageService.createSignedUpload(product.storeId, product.id, req.body);
      ApiResponseBuilder.success(res, signed, HttpStatus.OK, 'Signed upload generated');
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:productId/images',
  authenticateAccessToken,
  requireApprovedSeller,
  validateBody(productImageInputSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const img = await ProductService.addImage(req.params.productId!, req.body, req.user!);
      ApiResponseBuilder.success(res, img, HttpStatus.CREATED, 'Product image added');
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:productId/images/:imageId',
  authenticateAccessToken,
  requireApprovedSeller,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await ProductService.deleteImage(
        req.params.productId!,
        req.params.imageId!,
        req.user!
      );
      ApiResponseBuilder.success(res, result, HttpStatus.OK, 'Product image removed');
    } catch (err) {
      next(err);
    }
  }
);

export const productRoutes: Router = router;
