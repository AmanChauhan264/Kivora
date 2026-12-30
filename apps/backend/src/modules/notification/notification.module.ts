import { Prisma } from '@prisma/client';
import { Request, Response, NextFunction, Router } from 'express';
import { prisma } from '../../config/database';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { ErrorCode } from '../../constants/error-codes';
import { NotFoundError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination';
import { authenticateAccessToken } from '../../middleware/authenticate';

export interface NotificationPayload {
  userId: string;
  title: string;
  message: string;
  type: string;
  data?: Prisma.InputJsonValue;
}

export class NotificationService {
  /**
   * Best-effort persistent notification creation.
   * Never throws so notification errors cannot falsely fail a committed order or payment.
   */
  public static async notifySafe(input: NotificationPayload): Promise<void> {
    try {
      await prisma.notification.create({
        data: {
          userId: input.userId,
          title: input.title,
          message: input.message,
          type: input.type,
          data: input.data ?? Prisma.JsonNull,
        },
      });
    } catch (err) {
      logger.warn('Failed to persist in-app notification (non-fatal)', {
        userId: input.userId,
        type: input.type,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  public static async notifyManySafe(inputs: NotificationPayload[]): Promise<void> {
    if (inputs.length === 0) return;
    await Promise.allSettled(inputs.map((n) => this.notifySafe(n)));
  }

  public static async listForUser(userId: string, query: Record<string, unknown>) {
    const { page, limit, skip } = parsePagination(query);
    const unreadOnly = query.unreadOnly === 'true';

    const where = {
      userId,
      ...(unreadOnly ? { isRead: false } : {}),
    };

    const [total, notifications, unreadCount] = await prisma.$transaction([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    return { notifications, unreadCount, meta: buildPaginationMeta(page, limit, total) };
  }

  public static async getUnreadCount(userId: string) {
    const unreadCount = await prisma.notification.count({
      where: { userId, isRead: false },
    });
    return { unreadCount };
  }

  public static async markRead(userId: string, notificationId: string) {
    const existing = await prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!existing) {
      throw new NotFoundError('Notification not found', ErrorCode.RESOURCE_NOT_FOUND);
    }
    return prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true },
    });
  }

  public static async markAllRead(userId: string) {
    const result = await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { updatedCount: result.count };
  }
}

const router: Router = Router();
router.use(authenticateAccessToken);

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { notifications, unreadCount, meta } = await NotificationService.listForUser(
      req.user!.userId,
      req.query as Record<string, unknown>
    );
    ApiResponseBuilder.success(
      res,
      { notifications, unreadCount },
      HttpStatus.OK,
      'Notifications retrieved',
      meta
    );
  } catch (err) {
    next(err);
  }
});

router.get('/unread-count', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await NotificationService.getUnreadCount(req.user!.userId);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Unread count retrieved');
  } catch (err) {
    next(err);
  }
});

router.patch('/read-all', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await NotificationService.markAllRead(req.user!.userId);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'All notifications marked as read');
  } catch (err) {
    next(err);
  }
});

router.patch('/:notificationId/read', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await NotificationService.markRead(req.user!.userId, req.params.notificationId!);
    ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Notification marked as read');
  } catch (err) {
    next(err);
  }
});

export const notificationRoutes: Router = router;
