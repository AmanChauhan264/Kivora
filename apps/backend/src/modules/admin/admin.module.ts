import { Request, Response, NextFunction, Router } from 'express';
import { z } from 'zod';
import { Prisma, ProductStatus, UserRole } from '@prisma/client';
import { updateKycStatusSchema } from '@kivora/validation';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { ConflictError, NotFoundError } from '../../utils/errors';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/authorize';
import { validateBody } from '../auth/auth.validation';
import { StoreService } from '../store/store.module';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';

const router: Router = Router();

router.use(authenticateAccessToken, requireRole('ADMIN'));

// List sellers (optionally filter by kycVerified=true|false)
router.get('/sellers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const kycFilter =
      req.query.kycVerified === 'true'
        ? true
        : req.query.kycVerified === 'false'
          ? false
          : undefined;

    const where = kycFilter === undefined ? {} : { kycVerified: kycFilter };

    const [total, sellers] = await prisma.$transaction([
      prisma.sellerProfile.count({ where }),
      prisma.sellerProfile.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              phone: true,
              isActive: true,
              customerProfile: true,
            },
          },
          store: true,
        },
      }),
    ]);

    ApiResponseBuilder.success(
      res,
      sellers,
      HttpStatus.OK,
      'Sellers retrieved',
      buildPaginationMeta(page, limit, total)
    );
  } catch (err) {
    next(err);
  }
});

// Approve or reject seller KYC & store
router.patch(
  '/sellers/:sellerProfileId/kyc',
  validateBody(updateKycStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const updated = await StoreService.approveSellerByProfileId(
        req.params.sellerProfileId!,
        req.body.status,
        req.body.reason
      );
      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'Seller KYC status updated');
    } catch (err) {
      next(err);
    }
  }
);

const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

// List users (paginated, safe projection — never returns passwordHash)
router.get('/users', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const roleFilter =
      typeof req.query.role === 'string' && ['CUSTOMER', 'SELLER', 'ADMIN'].includes(req.query.role)
        ? (req.query.role as UserRole)
        : undefined;
    const isActiveFilter =
      req.query.isActive === 'true' ? true : req.query.isActive === 'false' ? false : undefined;

    const where: Prisma.UserWhereInput = {
      ...(roleFilter ? { role: roleFilter } : {}),
      ...(isActiveFilter !== undefined ? { isActive: isActiveFilter } : {}),
      ...(q ? { email: { contains: q, mode: 'insensitive' } } : {}),
    };

    const [total, users] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          customerProfile: { select: { firstName: true, lastName: true } },
          sellerProfile: {
            select: {
              id: true,
              kycVerified: true,
              store: { select: { id: true, name: true, status: true } },
            },
          },
        },
      }),
    ]);

    ApiResponseBuilder.success(
      res,
      users,
      HttpStatus.OK,
      'Users retrieved',
      buildPaginationMeta(page, limit, total)
    );
  } catch (err) {
    next(err);
  }
});

// Activate / deactivate user account (increments tokenVersion on deactivation)
router.patch(
  '/users/:userId/status',
  validateBody(updateUserStatusSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetId = req.params.userId!;
      if (targetId === req.user!.userId && !req.body.isActive) {
        throw new ConflictError(
          'Administrators cannot deactivate their own account',
          ErrorCode.CONFLICT_ERROR
        );
      }

      const existing = await prisma.user.findUnique({ where: { id: targetId } });
      if (!existing) {
        throw new NotFoundError('User not found', ErrorCode.RESOURCE_NOT_FOUND);
      }

      const updated = await prisma.user.update({
        where: { id: targetId },
        data: {
          isActive: req.body.isActive,
          ...(!req.body.isActive
            ? {
                tokenVersion: { increment: 1 },
                sessionsInvalidatedAt: new Date(),
              }
            : {}),
        },
        select: { id: true, email: true, role: true, isActive: true, updatedAt: true },
      });

      ApiResponseBuilder.success(res, updated, HttpStatus.OK, 'User status updated');
    } catch (err) {
      next(err);
    }
  }
);

// List all products across all statuses for admin moderation
router.get('/products', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status =
      typeof req.query.status === 'string' &&
      ['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(req.query.status)
        ? (req.query.status as ProductStatus)
        : undefined;

    const where: Prisma.ProductWhereInput = {
      isDeleted: false,
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { slug: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, products] = await prisma.$transaction([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          store: { select: { id: true, name: true, slug: true, status: true } },
          category: { select: { id: true, name: true, slug: true } },
          images: { take: 1, orderBy: { order: 'asc' } },
          variants: {
            select: {
              id: true,
              sku: true,
              price: true,
              isAvailable: true,
              inventory: { select: { quantity: true, reservedQuantity: true } },
            },
          },
        },
      }),
    ]);

    ApiResponseBuilder.success(
      res,
      products,
      HttpStatus.OK,
      'Admin products retrieved',
      buildPaginationMeta(page, limit, total)
    );
  } catch (err) {
    next(err);
  }
});

// List all payments with reconciliation flags & refund summaries (no provider secrets)
router.get('/payments', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const reconciliationOnly = req.query.reconciliationRequired === 'true';
    const statusFilter =
      typeof req.query.status === 'string' &&
      ['CREATED', 'PENDING', 'CAPTURED', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(
        req.query.status
      )
        ? (req.query.status as
            'CREATED' | 'PENDING' | 'CAPTURED' | 'FAILED' | 'PARTIALLY_REFUNDED' | 'REFUNDED')
        : undefined;

    const where: Prisma.PaymentWhereInput = {
      ...(reconciliationOnly ? { reconciliationRequired: true } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
    };

    const [total, payments] = await prisma.$transaction([
      prisma.payment.count({ where }),
      prisma.payment.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          order: {
            select: {
              id: true,
              orderNumber: true,
              status: true,
              user: { select: { id: true, email: true } },
            },
          },
          refunds: {
            select: {
              id: true,
              amount: true,
              status: true,
              reason: true,
              createdAt: true,
              sellerOrderId: true,
            },
          },
        },
      }),
    ]);

    ApiResponseBuilder.success(
      res,
      payments,
      HttpStatus.OK,
      'Admin payments retrieved',
      buildPaginationMeta(page, limit, total)
    );
  } catch (err) {
    next(err);
  }
});

// List basic platform stats
router.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [users, stores, pendingStores, products, orders] = await prisma.$transaction([
      prisma.user.count(),
      prisma.store.count(),
      prisma.store.count({ where: { status: 'PENDING' } }),
      prisma.product.count({ where: { isDeleted: false } }),
      prisma.order.count(),
    ]);

    ApiResponseBuilder.success(
      res,
      { users, stores, pendingStores, products, orders },
      HttpStatus.OK,
      'Marketplace statistics retrieved'
    );
  } catch (err) {
    next(err);
  }
});

export const adminRoutes: Router = router;
