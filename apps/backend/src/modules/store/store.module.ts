import { z } from 'zod';
import { Request, Response, NextFunction, Router } from 'express';
import { updateStoreProfileSchema } from '@kivora/validation';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { ConflictError, NotFoundError } from '../../utils/errors';
import { generateUniqueSlug } from '../../utils/slug';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import {
  requireApprovedSeller,
  requireRole,
  requireStoreOwnership,
} from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';

export const adminUpdateStoreStatusSchema = z.object({
  status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED']),
  commissionRate: z.number().min(0).max(100).optional(),
  rejectionReason: z.string().trim().max(500).optional(),
});

export class StoreService {
  public static async listPublic(query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const search = typeof query.q === 'string' && query.q.trim() ? query.q.trim() : undefined;

    const where = {
      status: 'ACTIVE' as const,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { description: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [total, stores] = await prisma.$transaction([
      prisma.store.count({ where }),
      prisma.store.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          logoUrl: true,
          bannerUrl: true,
          status: true,
          createdAt: true,
          _count: {
            select: { products: { where: { status: 'ACTIVE', isDeleted: false } } },
          },
        },
      }),
    ]);

    return { stores, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async getPublicByIdOrSlug(idOrSlug: string) {
    const store = await prisma.store.findFirst({
      where: {
        OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        status: 'ACTIVE',
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        logoUrl: true,
        bannerUrl: true,
        status: true,
        createdAt: true,
        _count: {
          select: { products: { where: { status: 'ACTIVE', isDeleted: false } } },
        },
      },
    });
    if (!store) {
      throw new NotFoundError('Active store not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return store;
  }

  public static async getSellerOwnStore(userId: string) {
    const seller = await prisma.sellerProfile.findUnique({
      where: { userId },
      include: {
        store: {
          include: {
            balance: true,
            _count: { select: { products: true, sellerOrders: true } },
          },
        },
      },
    });
    if (!seller || !seller.store) {
      throw new NotFoundError('Seller store not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return seller.store;
  }

  public static async updateStore(
    storeId: string,
    input: z.infer<typeof updateStoreProfileSchema>
  ) {
    const existing = await prisma.store.findUnique({ where: { id: storeId } });
    if (!existing) {
      throw new NotFoundError('Store not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    let nextSlug: string | undefined;
    if (input.name && input.name !== existing.name) {
      nextSlug = await generateUniqueSlug(input.name, async (c) => {
        const hit = await prisma.store.findUnique({ where: { slug: c }, select: { id: true } });
        return Boolean(hit && hit.id !== storeId);
      });
    }

    return prisma.store.update({
      where: { id: storeId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
        ...(input.bannerUrl !== undefined ? { bannerUrl: input.bannerUrl } : {}),
      },
    });
  }

  public static async listAdmin(query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const status =
      typeof query.status === 'string' &&
      ['PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED'].includes(query.status)
        ? (query.status as 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED')
        : undefined;

    const where = status ? { status } : {};

    const [total, stores] = await prisma.$transaction([
      prisma.store.count({ where }),
      prisma.store.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          sellerProfile: {
            include: {
              user: { select: { id: true, email: true, phone: true, isActive: true } },
            },
          },
          _count: { select: { products: true, sellerOrders: true } },
        },
      }),
    ]);

    return { stores, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async adminUpdateStatus(
    storeId: string,
    input: z.infer<typeof adminUpdateStoreStatusSchema>
  ) {
    return prisma.$transaction(async (tx) => {
      const store = await tx.store.findUnique({
        where: { id: storeId },
        include: { sellerProfile: true },
      });
      if (!store) {
        throw new NotFoundError('Store not found', ErrorCode.RESOURCE_NOT_FOUND);
      }

      const now = new Date();
      const updatedStore = await tx.store.update({
        where: { id: storeId },
        data: {
          status: input.status,
          ...(input.commissionRate !== undefined ? { commissionRate: input.commissionRate } : {}),
        },
      });

      if (input.status === 'ACTIVE') {
        await tx.sellerProfile.update({
          where: { id: store.sellerProfileId },
          data: {
            kycVerified: true,
            kycApprovedAt: now,
            rejectionReason: null,
          },
        });
        await tx.storeBalance.upsert({
          where: { storeId: store.id },
          create: { storeId: store.id },
          update: {},
        });
      } else if (input.status === 'REJECTED') {
        await tx.sellerProfile.update({
          where: { id: store.sellerProfileId },
          data: {
            kycVerified: false,
            rejectionReason: input.rejectionReason ?? 'KYC rejected by administrator',
          },
        });
      }

      return updatedStore;
    });
  }

  public static async approveSellerByProfileId(
    sellerProfileId: string,
    status: 'ACTIVE' | 'REJECTED',
    reason?: string
  ) {
    const profile = await prisma.sellerProfile.findUnique({
      where: { id: sellerProfileId },
      include: { store: true },
    });
    if (!profile || !profile.store) {
      throw new NotFoundError('Seller profile or store not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    if (profile.store.status === status && status === 'ACTIVE' && profile.kycVerified) {
      throw new ConflictError('Seller is already approved', ErrorCode.CONFLICT_ERROR);
    }
    return this.adminUpdateStatus(profile.store.id, { status, rejectionReason: reason });
  }
}

const router: Router = Router();

// Public routes
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { stores, meta } = await StoreService.listPublic(req.query as Record<string, unknown>);
    ApiResponseBuilder.success(res, stores, HttpStatus.OK, 'Active stores retrieved', meta);
  } catch (err) {
    next(err);
  }
});

// Seller own store
router.get(
  '/me',
  authenticateAccessToken,
  requireRole('SELLER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const store = await StoreService.getSellerOwnStore(req.user!.userId);
      ApiResponseBuilder.success(res, store, HttpStatus.OK, 'Seller store retrieved');
    } catch (err) {
      next(err);
    }
  }
);

// Admin store listing
router.get(
  '/admin/all',
  authenticateAccessToken,
  requireRole('ADMIN'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { stores, meta } = await StoreService.listAdmin(req.query as Record<string, unknown>);
      ApiResponseBuilder.success(res, stores, HttpStatus.OK, 'All stores retrieved', meta);
    } catch (err) {
      next(err);
    }
  }
);

router.get('/:idOrSlug', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const store = await StoreService.getPublicByIdOrSlug(req.params.idOrSlug!);
    ApiResponseBuilder.success(res, store, HttpStatus.OK, 'Store details retrieved');
  } catch (err) {
    next(err);
  }
});

// Seller update own store (requires approved seller + ownership)
router.patch(
  '/:storeId',
  authenticateAccessToken,
  requireApprovedSeller,
  requireStoreOwnership('storeId'),
  validateBody(updateStoreProfileSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await StoreService.updateStore(req.params.storeId!, req.body);
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Store updated');
    } catch (err) {
      next(err);
    }
  }
);

// Admin store status & commission management
router.patch(
  '/:storeId/status',
  authenticateAccessToken,
  requireRole('ADMIN'),
  validateBody(adminUpdateStoreStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await StoreService.adminUpdateStatus(req.params.storeId!, req.body);
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Store status updated');
    } catch (err) {
      next(err);
    }
  }
);

export const storeRoutes: Router = router;
