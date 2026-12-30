import { z } from 'zod';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';
import { validateBody } from '../auth/auth.validation';

export const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(150).optional().nullable(),
  comment: z.string().trim().min(3).max(2000),
  orderItemId: z.string().uuid().optional().nullable(),
});

export const updateReviewSchema = z.object({
  rating: z.number().int().min(1).max(5).optional(),
  title: z.string().trim().max(150).optional().nullable(),
  comment: z.string().trim().min(3).max(2000).optional(),
});

export class ReviewService {
  public static async listForProduct(productId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const [total, reviews, agg] = await prisma.$transaction([
      prisma.review.count({ where: { productId } }),
      prisma.review.findMany({
        where: { productId },
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              customerProfile: { select: { firstName: true, lastName: true, avatarUrl: true } },
            },
          },
        },
      }),
      prisma.review.aggregate({
        where: { productId },
        _avg: { rating: true },
        _count: { rating: true },
      }),
    ]);

    return {
      reviews,
      stats: {
        averageRating: agg._avg.rating ? Number(agg._avg.rating.toFixed(2)) : 0,
        totalReviews: agg._count.rating,
      },
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  public static async create(
    userId: string,
    productId: string,
    input: z.infer<typeof createReviewSchema>
  ) {
    const product = await prisma.product.findFirst({ where: { id: productId, isDeleted: false } });
    if (!product) {
      throw new NotFoundError('Product not found', ErrorCode.RESOURCE_NOT_FOUND);
    }

    const existing = await prisma.review.findUnique({
      where: { userId_productId: { userId, productId } },
    });
    if (existing) {
      throw new ConflictError('You have already reviewed this product', ErrorCode.CONFLICT_ERROR);
    }

    let isVerified = false;
    let verifiedOrderItemId: string | null = null;

    if (input.orderItemId) {
      const orderItem = await prisma.orderItem.findUnique({
        where: { id: input.orderItemId },
        include: {
          sellerOrder: { include: { order: true } },
          variant: { select: { productId: true } },
        },
      });
      if (
        !orderItem ||
        orderItem.sellerOrder.order.userId !== userId ||
        orderItem.variant?.productId !== productId ||
        orderItem.sellerOrder.status !== 'DELIVERED'
      ) {
        throw new ForbiddenError(
          'Verified review requires a delivered order item owned by you for this product',
          ErrorCode.FORBIDDEN_ACCESS
        );
      }
      isVerified = true;
      verifiedOrderItemId = orderItem.id;
    }

    return prisma.review.create({
      data: {
        userId,
        productId,
        orderItemId: verifiedOrderItemId,
        rating: input.rating,
        title: input.title ?? null,
        comment: input.comment,
        isVerified,
      },
    });
  }

  public static async update(
    actor: { userId: string; role: string },
    reviewId: string,
    input: z.infer<typeof updateReviewSchema>
  ) {
    const review = await prisma.review.findUnique({ where: { id: reviewId } });
    if (!review) throw new NotFoundError('Review not found', ErrorCode.RESOURCE_NOT_FOUND);
    if (review.userId !== actor.userId && actor.role !== 'ADMIN') {
      throw new ForbiddenError('You can only update your own review', ErrorCode.FORBIDDEN_ACCESS);
    }

    return prisma.review.update({
      where: { id: reviewId },
      data: {
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
      },
    });
  }

  public static async remove(actor: { userId: string; role: string }, reviewId: string) {
    const review = await prisma.review.findUnique({ where: { id: reviewId } });
    if (!review) throw new NotFoundError('Review not found', ErrorCode.RESOURCE_NOT_FOUND);
    if (review.userId !== actor.userId && actor.role !== 'ADMIN') {
      throw new ForbiddenError('You can only delete your own review', ErrorCode.FORBIDDEN_ACCESS);
    }
    await prisma.review.delete({ where: { id: reviewId } });
    return { deleted: true, id: reviewId };
  }
}

const router: Router = Router();

// Public list reviews for a product
router.get('/product/:productId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await ReviewService.listForProduct(
      req.params.productId!,
      req.query as Record<string, unknown>
    );
    ApiResponseBuilder.success(
      res,
      { reviews: result.reviews, stats: result.stats },
      HttpStatus.OK,
      'Reviews retrieved',
      result.meta
    );
  } catch (err) {
    next(err);
  }
});

// Create review
router.post(
  '/product/:productId',
  authenticateAccessToken,
  validateBody(createReviewSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const review = await ReviewService.create(req.user!.userId, req.params.productId!, req.body);
      ApiResponseBuilder.success(res, review, HttpStatus.CREATED, 'Review created');
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/:reviewId',
  authenticateAccessToken,
  validateBody(updateReviewSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const review = await ReviewService.update(req.user!, req.params.reviewId!, req.body);
      ApiResponseBuilder.success(res, review, HttpStatus.OK, 'Review updated');
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  '/:reviewId',
  authenticateAccessToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await ReviewService.remove(req.user!, req.params.reviewId!);
      ApiResponseBuilder.success(res, result, HttpStatus.OK, 'Review deleted');
    } catch (err) {
      next(err);
    }
  }
);

export const reviewRoutes: Router = router;
