import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database';
import { RedisService } from '../../config/redis';
import { logger } from '../../utils/logger';
import { env } from '../../config/env';

export type AuthOutboxEventType =
  'REDIS_REVOKE_FAMILY' | 'REDIS_REVOKE_JTI' | 'REDIS_UPDATE_USER_VERSION';

export type AuthOutboxFailureCategory =
  'REDIS_UNAVAILABLE' | 'REDIS_ERROR' | 'INVALID_PAYLOAD' | 'UNKNOWN_EVENT_TYPE';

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

interface ClaimedOutboxEvent {
  id: string;
  eventType: string;
  payload: Prisma.JsonValue;
  retryCount: number;
  createdAt: Date;
}

/**
 * Atomic Lua script for monotonic user-state updates in Redis (`auth:user_state:<userId>`).
 * Prevents older tokenVersion events or stale active-state events from overwriting newer/stricter state.
 * KEYS[1]: auth:user_state:<userId>
 * ARGV[1]: incoming tokenVersion (integer)
 * ARGV[2]: incoming isActive ('true' | 'false')
 * ARGV[3]: incoming TTL in seconds (positive integer)
 * Returns: 1 if updated, 0 if superseded (safe no-op).
 */
export const MONOTONIC_USER_STATE_LUA = `
local key = KEYS[1]
local incomingVersion = tonumber(ARGV[1])
local incomingActive = ARGV[2] == 'true'
local incomingTtl = tonumber(ARGV[3])

local currentRaw = redis.call('GET', key)
local currentTtl = redis.call('TTL', key)
local targetTtl = incomingTtl
if currentTtl and currentTtl > targetTtl then
  targetTtl = currentTtl
end

local newValue = cjson.encode({ tokenVersion = incomingVersion, isActive = incomingActive })

if not currentRaw then
  redis.call('SETEX', key, targetTtl, newValue)
  return 1
end

local ok, current = pcall(cjson.decode, currentRaw)
if not ok or type(current) ~= 'table' or type(current.tokenVersion) ~= 'number' or type(current.isActive) ~= 'boolean' then
  redis.call('SETEX', key, targetTtl, newValue)
  return 1
end

if incomingVersion > current.tokenVersion then
  redis.call('SETEX', key, targetTtl, newValue)
  return 1
end

if incomingVersion == current.tokenVersion and (not incomingActive) and current.isActive then
  redis.call('SETEX', key, targetTtl, newValue)
  return 1
end

-- Existing state is strictly newer or equally strict; preserve it and never downgrade
if currentTtl and currentTtl > 0 and incomingTtl > currentTtl then
  redis.call('EXPIRE', key, incomingTtl)
end
return 0
`;

/**
 * Atomic Lua script for monotonic marker keys (`revoked:jti:<jti>`, `auth:family_state:<familyId>`).
 * Preserves the maximum remaining TTL so a shorter duplicate event cannot shrink revocation lifetime.
 * KEYS[1]: target revocation key
 * ARGV[1]: marker value ('1' or 'revoked')
 * ARGV[2]: incoming TTL in seconds (positive integer)
 */
export const MONOTONIC_REVOKE_MARKER_LUA = `
local key = KEYS[1]
local val = ARGV[1]
local incomingTtl = tonumber(ARGV[2])

local currentTtl = redis.call('TTL', key)
local targetTtl = incomingTtl
if currentTtl and currentTtl > targetTtl then
  targetTtl = currentTtl
end

redis.call('SETEX', key, targetTtl, val)
return 1
`;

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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRevokeFamilyPayload(payload: unknown): RevokeFamilyPayload | null {
  if (!isPlainRecord(payload)) return null;
  if (typeof payload.familyId !== 'string' || payload.familyId.trim().length === 0) return null;
  if (typeof payload.expiresAt !== 'string' || Number.isNaN(Date.parse(payload.expiresAt))) {
    return null;
  }
  return { familyId: payload.familyId, expiresAt: payload.expiresAt };
}

function parseRevokeJtiPayload(payload: unknown): RevokeJtiPayload | null {
  if (!isPlainRecord(payload)) return null;
  if (typeof payload.jti !== 'string' || payload.jti.trim().length === 0) return null;
  if (typeof payload.expiresAt !== 'string' || Number.isNaN(Date.parse(payload.expiresAt))) {
    return null;
  }
  return { jti: payload.jti, expiresAt: payload.expiresAt };
}

function parseUpdateUserVersionPayload(payload: unknown): UpdateUserVersionPayload | null {
  if (!isPlainRecord(payload)) return null;
  if (typeof payload.userId !== 'string' || payload.userId.trim().length === 0) return null;
  if (
    typeof payload.tokenVersion !== 'number' ||
    !Number.isInteger(payload.tokenVersion) ||
    payload.tokenVersion < 1
  ) {
    return null;
  }
  if (typeof payload.isActive !== 'boolean') return null;
  if (
    payload.expiresInSeconds !== undefined &&
    (typeof payload.expiresInSeconds !== 'number' ||
      !Number.isFinite(payload.expiresInSeconds) ||
      payload.expiresInSeconds <= 0)
  ) {
    return null;
  }
  return {
    userId: payload.userId,
    tokenVersion: payload.tokenVersion,
    isActive: payload.isActive,
    expiresInSeconds: payload.expiresInSeconds,
  };
}

/**
 * Transactional Outbox for propagating monotonic revocation & tokenVersion hints to Redis.
 *
 * Security & Consistency Notes (SEC-B03 / SEC-B04 / SEC-B06):
 * - PostgreSQL is the sole authoritative store for protected-request authorization.
 *   Redis keys written by this outbox (`revoked:jti:*`, `auth:family_state:*`, `auth:user_state:*`)
 *   are monotonic secondary hints and never authorize a request on their own.
 * - Delivery semantics are at-least-once (NOT exactly-once). All Redis writes use atomic Lua
 *   scripts so duplicate or out-of-order execution is strictly idempotent and monotonic.
 * - Cross-instance coordination uses short PostgreSQL `FOR UPDATE SKIP LOCKED` claim transactions
 *   that bump `nextRetryAt` as a lease without holding a DB transaction open during Redis I/O.
 */
export class AuthOutboxService {
  private static workerInterval: ReturnType<typeof setInterval> | null = null;
  private static isLocalFlushActive = false;
  public static readonly MAX_RETRIES = 20;
  public static readonly LEASE_SECONDS = 30;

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
   * Atomically claims due PENDING outbox events using PostgreSQL `FOR UPDATE SKIP LOCKED`
   * and sets a short lease via `nextRetryAt` so overlapping workers/instances cannot claim
   * the same event concurrently. The DB transaction ends before any Redis network I/O runs.
   */
  private static async claimDueEvents(
    limit: number,
    specificIds?: string[]
  ): Promise<ClaimedOutboxEvent[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const leaseSeconds = this.LEASE_SECONDS;

    if (specificIds && specificIds.length > 0) {
      return prisma.$queryRaw<ClaimedOutboxEvent[]>`
        WITH claimed AS (
          SELECT "id"
          FROM "AuthOutboxEvent"
          WHERE "status" = 'PENDING'
            AND "nextRetryAt" <= NOW()
            AND "id" = ANY(${specificIds}::text[])
          ORDER BY "createdAt" ASC, "id" ASC
          LIMIT ${safeLimit}
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "AuthOutboxEvent" AS e
        SET "nextRetryAt" = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
            "updatedAt" = NOW()
        FROM claimed
        WHERE e."id" = claimed."id"
        RETURNING e."id", e."eventType", e."payload", e."retryCount", e."createdAt"
      `;
    }

    return prisma.$queryRaw<ClaimedOutboxEvent[]>`
      WITH claimed AS (
        SELECT "id"
        FROM "AuthOutboxEvent"
        WHERE "status" = 'PENDING'
          AND "nextRetryAt" <= NOW()
        ORDER BY "createdAt" ASC, "id" ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "AuthOutboxEvent" AS e
      SET "nextRetryAt" = NOW() + (${leaseSeconds} * INTERVAL '1 second'),
          "updatedAt" = NOW()
      FROM claimed
      WHERE e."id" = claimed."id"
      RETURNING e."id", e."eventType", e."payload", e."retryCount", e."createdAt"
    `;
  }

  /**
   * Immediately attempts to claim and process specific outbox events post-commit.
   * Non-fatal if Redis is offline; pending events remain unclaimed in PostgreSQL for worker retry.
   */
  public static async processEventsByIds(eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;

    const client = RedisService.getClient();
    if (client.status !== 'ready') {
      logger.warn('Redis not ready during post-commit outbox flush; events queued for worker', {
        eventCount: eventIds.length,
        failureCategory: 'REDIS_UNAVAILABLE' satisfies AuthOutboxFailureCategory,
      });
      return;
    }

    let claimedEvents: ClaimedOutboxEvent[];
    try {
      claimedEvents = await this.claimDueEvents(eventIds.length, eventIds);
    } catch (err) {
      logger.warn('Failed to claim post-commit outbox events; worker will retry', {
        eventCount: eventIds.length,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    for (const evt of claimedEvents) {
      await this.executeEvent(evt);
    }
  }

  /**
   * Claims and flushes pending outbox events that are due for retry.
   * Note: `isLocalFlushActive` only throttles overlapping ticks within one process;
   * cross-instance safety is enforced by PostgreSQL `FOR UPDATE SKIP LOCKED` + lease.
   */
  public static async flushPendingEvents(limit = 50): Promise<number> {
    if (this.isLocalFlushActive) return 0;

    const client = RedisService.getClient();
    if (client.status !== 'ready') {
      return 0;
    }

    this.isLocalFlushActive = true;
    let processedCount = 0;

    try {
      const claimedEvents = await this.claimDueEvents(limit);
      claimedEvents.sort((a, b) => {
        const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        return diff !== 0 ? diff : a.id.localeCompare(b.id);
      });

      for (const evt of claimedEvents) {
        const succeeded = await this.executeEvent(evt);
        if (succeeded) processedCount++;
      }
    } catch (err) {
      logger.warn('AuthOutboxWorker flush cycle encountered database error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.isLocalFlushActive = false;
    }

    return processedCount;
  }

  private static async markPermanentlyFailed(
    evt: ClaimedOutboxEvent,
    failureCategory: AuthOutboxFailureCategory,
    errorMsg: string
  ): Promise<void> {
    const nextRetryCount = evt.retryCount + 1;
    await prisma.authOutboxEvent
      .updateMany({
        where: { id: evt.id, status: 'PENDING' },
        data: {
          retryCount: nextRetryCount,
          status: 'FAILED',
          lastError: `[${failureCategory}] ${errorMsg}`.slice(0, 500),
        },
      })
      .catch(() => undefined);

    logger.error('CRITICAL: AuthOutboxEvent permanently FAILED', {
      eventId: evt.id,
      eventType: evt.eventType,
      retryCount: nextRetryCount,
      maxRetries: this.MAX_RETRIES,
      failureCategory,
      error: errorMsg,
    });
  }

  private static async executeEvent(evt: {
    id: string;
    eventType: string;
    payload: Prisma.JsonValue;
    retryCount: number;
    createdAt?: Date;
  }): Promise<boolean> {
    const claimedEvt: ClaimedOutboxEvent = {
      ...evt,
      createdAt: evt.createdAt ?? new Date(),
    };

    try {
      const client = RedisService.getClient();
      if (client.status !== 'ready') {
        await this.scheduleRetry(claimedEvt, 'REDIS_UNAVAILABLE', 'Redis client not ready');
        return false;
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const accessTtl = parseDurationSeconds(env.JWT_ACCESS_EXPIRES_IN, 900);

      if (evt.eventType === 'REDIS_REVOKE_FAMILY') {
        const parsed = parseRevokeFamilyPayload(evt.payload);
        if (!parsed) {
          await this.markPermanentlyFailed(
            claimedEvt,
            'INVALID_PAYLOAD',
            'Malformed REDIS_REVOKE_FAMILY payload'
          );
          return false;
        }
        const expSec = Math.floor(new Date(parsed.expiresAt).getTime() / 1000);
        const ttl = expSec - nowSec;
        if (ttl > 0) {
          await client.eval(
            MONOTONIC_REVOKE_MARKER_LUA,
            1,
            `auth:family_state:${parsed.familyId}`,
            'revoked',
            String(ttl)
          );
        }
      } else if (evt.eventType === 'REDIS_REVOKE_JTI') {
        const parsed = parseRevokeJtiPayload(evt.payload);
        if (!parsed) {
          await this.markPermanentlyFailed(
            claimedEvt,
            'INVALID_PAYLOAD',
            'Malformed REDIS_REVOKE_JTI payload'
          );
          return false;
        }
        const expSec = Math.floor(new Date(parsed.expiresAt).getTime() / 1000);
        const ttl = expSec - nowSec;
        if (ttl > 0) {
          await client.eval(
            MONOTONIC_REVOKE_MARKER_LUA,
            1,
            `revoked:jti:${parsed.jti}`,
            '1',
            String(ttl)
          );
        }
      } else if (evt.eventType === 'REDIS_UPDATE_USER_VERSION') {
        const parsed = parseUpdateUserVersionPayload(evt.payload);
        if (!parsed) {
          await this.markPermanentlyFailed(
            claimedEvt,
            'INVALID_PAYLOAD',
            'Malformed REDIS_UPDATE_USER_VERSION payload'
          );
          return false;
        }
        const ttl =
          parsed.expiresInSeconds && parsed.expiresInSeconds > 0
            ? Math.ceil(parsed.expiresInSeconds)
            : accessTtl;
        await client.eval(
          MONOTONIC_USER_STATE_LUA,
          1,
          `auth:user_state:${parsed.userId}`,
          String(parsed.tokenVersion),
          parsed.isActive ? 'true' : 'false',
          String(ttl)
        );
      } else {
        await this.markPermanentlyFailed(
          claimedEvt,
          'UNKNOWN_EVENT_TYPE',
          `Unsupported auth outbox event type: ${evt.eventType}`
        );
        return false;
      }

      await prisma.authOutboxEvent.updateMany({
        where: { id: evt.id, status: 'PENDING' },
        data: { status: 'PROCESSED', processedAt: new Date(), lastError: null },
      });

      return true;
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      await this.scheduleRetry(claimedEvt, 'REDIS_ERROR', errorMsg);
      return false;
    }
  }

  private static async scheduleRetry(
    evt: ClaimedOutboxEvent,
    failureCategory: AuthOutboxFailureCategory,
    errorMsg: string
  ): Promise<void> {
    const nextRetryCount = evt.retryCount + 1;
    const exhausted = nextRetryCount >= this.MAX_RETRIES;
    const backoffMs = Math.min(60_000, Math.pow(2, Math.min(6, nextRetryCount)) * 1000);

    await prisma.authOutboxEvent
      .updateMany({
        where: { id: evt.id, status: 'PENDING' },
        data: {
          retryCount: nextRetryCount,
          status: exhausted ? 'FAILED' : 'PENDING',
          nextRetryAt: new Date(Date.now() + backoffMs),
          lastError: `[${failureCategory}] ${errorMsg}`.slice(0, 500),
        },
      })
      .catch(() => undefined);

    if (exhausted) {
      logger.error('CRITICAL: AuthOutboxEvent permanently FAILED after exhausting retries', {
        eventId: evt.id,
        eventType: evt.eventType,
        retryCount: nextRetryCount,
        maxRetries: this.MAX_RETRIES,
        failureCategory,
        error: errorMsg,
      });
    } else {
      logger.warn('AuthOutboxEvent execution failed; scheduled retry', {
        eventId: evt.id,
        eventType: evt.eventType,
        retryCount: nextRetryCount,
        maxRetries: this.MAX_RETRIES,
        failureCategory,
        error: errorMsg,
      });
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
