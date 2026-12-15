import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { RedisService } from '../../config/redis';
import { logger } from '../../utils/logger';
import { env } from '../../config/env';

export type AuthOutboxEventType =
  | 'REDIS_REVOKE_FAMILY'
  | 'REDIS_REVOKE_JTI'
  | 'REDIS_UPDATE_USER_VERSION';

export interface RevokeFamilyPayload {
  familyId: string;
  expiresAt: string;
}

export interface RevokeJtiPayload {
  jti: string;
  expiresAt: string;
}

export interface UpdateUserVersionPayload {
  userId: string;
  tokenVersion: number;
  isActive: boolean;
  expiresInSeconds?: number;
}

function parseDurationSeconds(duration: string, defaultSeconds = 900): number {
  const match = duration.match(/^(\d+)([smhd])$/);
  if (!match || !match[1] || !match[2]) return defaultSeconds;
  const value = parseInt(match[1], 10);
  switch (match[2]) {
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      return defaultSeconds;
  }
}

export class AuthOutboxService {
  private static workerInterval: ReturnType<typeof setInterval> | null = null;
  private static isFlushing = false;
  private static readonly MAX_RETRIES = 20;

  /**
   * Queues an outbox event inside an active Prisma transaction
   */
  public static async enqueue(
    tx: Prisma.TransactionClient,
    eventType: AuthOutboxEventType,
    payload: RevokeFamilyPayload | RevokeJtiPayload | UpdateUserVersionPayload
  ): Promise<string> {
    const created = await tx.authOutboxEvent.create({
      data: {
        eventType,
        payload: payload as unknown as Prisma.InputJsonValue,
        status: 'PENDING',
        retryCount: 0,
        nextRetryAt: new Date(),
      },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * Immediately attempts to process specific outbox events post-commit.
   * Non-fatal if Redis is offline; pending events remain in PostgreSQL for retry.
   */
  public static async processEventsByIds(eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;

    const client = RedisService.getClient();
    if (client.status !== 'ready') {
      logger.warn('Redis not ready during post-commit outbox flush; events queued for worker', {
        eventCount: eventIds.length,
      });
      return;
    }

    const events = await prisma.authOutboxEvent.findMany({
      where: { id: { in: eventIds }, status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
    });

    for (const evt of events) {
      await this.executeEvent(evt);
    }
  }

  /**
   * Flushes pending outbox events that are due for retry
   */
  public static async flushPendingEvents(limit = 50): Promise<number> {
    if (this.isFlushing) return 0;

    const client = RedisService.getClient();
    if (client.status !== 'ready') {
      return 0;
    }

    this.isFlushing = true;
    let processedCount = 0;

    try {
      const now = new Date();
      const pendingEvents = await prisma.authOutboxEvent.findMany({
        where: {
          status: 'PENDING',
          nextRetryAt: { lte: now },
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
      });

      for (const evt of pendingEvents) {
        const succeeded = await this.executeEvent(evt);
        if (succeeded) processedCount++;
      }
    } catch (err) {
      logger.warn('AuthOutboxWorker flush cycle encountered database error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.isFlushing = false;
    }

    return processedCount;
  }

  private static async executeEvent(evt: {
    id: string;
    eventType: string;
    payload: Prisma.JsonValue;
    retryCount: number;
  }): Promise<boolean> {
    try {
      const client = RedisService.getClient();
      if (client.status !== 'ready') {
        return false;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const accessTtl = parseDurationSeconds(env.JWT_ACCESS_EXPIRES_IN, 900);

      if (evt.eventType === 'REDIS_REVOKE_FAMILY') {
        const p = evt.payload as unknown as RevokeFamilyPayload;
        const expSec = Math.floor(new Date(p.expiresAt).getTime() / 1000);
        const ttl = Math.max(1, expSec - nowSec);
        await client.setex(`auth:family_state:${p.familyId}`, ttl, 'revoked');
      } else if (evt.eventType === 'REDIS_REVOKE_JTI') {
        const p = evt.payload as unknown as RevokeJtiPayload;
        const expSec = Math.floor(new Date(p.expiresAt).getTime() / 1000);
        const ttl = Math.max(1, expSec - nowSec);
        await client.setex(`revoked:jti:${p.jti}`, ttl, '1');
      } else if (evt.eventType === 'REDIS_UPDATE_USER_VERSION') {
        const p = evt.payload as unknown as UpdateUserVersionPayload;
        const ttl = p.expiresInSeconds && p.expiresInSeconds > 0 ? p.expiresInSeconds : accessTtl;
        await client.setex(
          `auth:user_state:${p.userId}`,
          ttl,
          JSON.stringify({ tokenVersion: p.tokenVersion, isActive: p.isActive })
        );
      }

      await prisma.authOutboxEvent.updateMany({
        where: { id: evt.id, status: 'PENDING' },
        data: { status: 'PROCESSED', processedAt: new Date(), lastError: null },
      });

      return true;
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const nextRetryCount = evt.retryCount + 1;
      const backoffMs = Math.min(60_000, Math.pow(2, Math.min(6, nextRetryCount)) * 1000);

      await prisma.authOutboxEvent
        .updateMany({
          where: { id: evt.id, status: 'PENDING' },
          data: {
            retryCount: nextRetryCount,
            status: nextRetryCount >= this.MAX_RETRIES ? 'FAILED' : 'PENDING',
            nextRetryAt: new Date(Date.now() + backoffMs),
            lastError: errorMsg,
          },
        })
        .catch(() => undefined);

      logger.warn('AuthOutboxEvent execution failed; scheduled retry', {
        eventId: evt.id,
        eventType: evt.eventType,
        retryCount: nextRetryCount,
        error: errorMsg,
      });

      return false;
    }
  }

  /**
   * Starts periodic background outbox polling and registers Redis reconnect flush hook
   */
  public static startWorker(intervalMs = 5000): void {
    if (this.workerInterval) return;

    RedisService.onReady(() => {
      void this.flushPendingEvents();
    });

    this.workerInterval = setInterval(() => {
      void this.flushPendingEvents();
    }, intervalMs);

    // Do not block graceful process termination
    this.workerInterval.unref();
  }

  public static stopWorker(): void {
    if (this.workerInterval) {
      clearInterval(this.workerInterval);
      this.workerInterval = null;
    }
  }
}
