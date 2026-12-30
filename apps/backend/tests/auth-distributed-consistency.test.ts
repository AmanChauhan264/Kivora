import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Redis from 'ioredis';
import { TokenService } from '../src/modules/auth/token.service';
import { AuthService } from '../src/modules/auth/auth.service';
import {
  AuthOutboxService,
  MONOTONIC_USER_STATE_LUA,
  MONOTONIC_REVOKE_MARKER_LUA,
} from '../src/modules/auth/auth-outbox.service';
import { RedisService } from '../src/config/redis';
import { prisma } from '../src/config/database';
import { logger } from '../src/utils/logger';
import { ServiceUnavailableError, UnauthorizedError } from '../src/utils/errors';
import type { JwtAccessPayload } from '../src/modules/auth/auth.types';

function makePayload(overrides: Partial<JwtAccessPayload> = {}): JwtAccessPayload {
  return {
    sub: 'user-1',
    email: 'user@kivora.test',
    role: 'CUSTOMER',
    token_type: 'access',
    jti: 'jti-123',
    familyId: 'family-1',
    tokenVersion: 1,
    exp: Math.floor(Date.now() / 1000) + 900,
    ...overrides,
  };
}

function stubPgBatchQueries() {
  vi.spyOn(prisma.user, 'findUnique').mockReturnValue(null as never);
  vi.spyOn(prisma.revokedAccessToken, 'findUnique').mockReturnValue(null as never);
  vi.spyOn(prisma.sessionFamily, 'findUnique').mockReturnValue(null as never);
}

function mockPgAuthSnapshot(result: {
  user: { isActive: boolean; tokenVersion: number } | null;
  revokedJti: { jti: string } | null;
  family?: { id: string; userId: string; isRevoked: boolean; expiresAt: Date } | null;
}) {
  stubPgBatchQueries();
  return vi.spyOn(prisma, '$transaction').mockImplementation(async (arg: unknown) => {
    if (Array.isArray(arg)) {
      return arg.length === 3
        ? [result.user, result.revokedJti, result.family ?? null]
        : [result.user, result.revokedJti];
    }
    throw new Error('Unexpected transaction call');
  });
}

/**
 * In-memory faithful interpreter of MONOTONIC_USER_STATE_LUA and MONOTONIC_REVOKE_MARKER_LUA
 * for isolated unit testing without connecting to the development Redis instance.
 * NOTE: Does NOT substitute for live Redis integration tests.
 */
function createFakeRedisClient(status: 'ready' | 'end' = 'ready') {
  const store = new Map<string, { value: string; ttl: number }>();

  const evalFn = vi.fn(async (script: string, _numKeys: number, ...args: string[]) => {
    const [key] = args;
    if (!key) throw new Error('Missing key');

    if (script === MONOTONIC_REVOKE_MARKER_LUA) {
      const val = args[1] ?? '';
      const incomingTtl = Number(args[2] ?? 0);
      const existing = store.get(key);
      const targetTtl = existing && existing.ttl > incomingTtl ? existing.ttl : incomingTtl;
      store.set(key, { value: val, ttl: targetTtl });
      return 1;
    }

    if (script === MONOTONIC_USER_STATE_LUA) {
      const incomingVersion = Number(args[1]);
      const incomingActive = args[2] === 'true';
      const incomingTtl = Number(args[3]);
      const existing = store.get(key);
      const targetTtl = existing && existing.ttl > incomingTtl ? existing.ttl : incomingTtl;
      const encoded = JSON.stringify({ tokenVersion: incomingVersion, isActive: incomingActive });

      if (!existing) {
        store.set(key, { value: encoded, ttl: targetTtl });
        return 1;
      }

      let current: unknown;
      try {
        current = JSON.parse(existing.value);
      } catch {
        store.set(key, { value: encoded, ttl: targetTtl });
        return 1;
      }

      if (
        typeof current !== 'object' ||
        current === null ||
        typeof (current as { tokenVersion?: unknown }).tokenVersion !== 'number' ||
        typeof (current as { isActive?: unknown }).isActive !== 'boolean'
      ) {
        store.set(key, { value: encoded, ttl: targetTtl });
        return 1;
      }

      const typed = current as { tokenVersion: number; isActive: boolean };
      if (incomingVersion > typed.tokenVersion) {
        store.set(key, { value: encoded, ttl: targetTtl });
        return 1;
      }
      if (incomingVersion === typed.tokenVersion && !incomingActive && typed.isActive) {
        store.set(key, { value: encoded, ttl: targetTtl });
        return 1;
      }

      if (incomingTtl > existing.ttl) {
        store.set(key, { value: existing.value, ttl: incomingTtl });
      }
      return 0;
    }

    throw new Error('Unexpected Lua script');
  });

  const client = {
    status,
    eval: evalFn,
    get: vi.fn(async (key: string) => store.get(key)?.value ?? null),
    mget: vi.fn(async (keys: string[]) => keys.map((k) => store.get(k)?.value ?? null)),
    setex: vi.fn(async (key: string, ttl: number, value: string) => {
      store.set(key, { value, ttl });
      return 'OK';
    }),
  };

  vi.spyOn(RedisService, 'getClient').mockReturnValue(client as unknown as Redis);
  return { client, store, evalFn };
}

describe('Phase 3.4B.1 — Distributed Auth Security & Revocation Consistency (isolated unit tests)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Scenario 1
  it('1. authorizes valid JWT with authoritative active user, matching tokenVersion, valid family, and unrevoked JTI', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 2 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload({ tokenVersion: 2 }))).resolves.toBe(
      false
    );
  });

  // Scenario 2
  it('2. rejects revoked DB session despite stale Redis active state', async () => {
    const fake = createFakeRedisClient('ready');
    fake.store.set('auth:family_state:family-1', { value: 'active', ttl: 30 });
    fake.store.set('auth:user_state:user-1', {
      value: JSON.stringify({ tokenVersion: 1, isActive: true }),
      ttl: 30,
    });
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: true,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
    expect(fake.client.mget).not.toHaveBeenCalled();
  });

  // Scenario 3
  it('3. rejects revoked access-token JTI', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: { jti: 'jti-123' },
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
  });

  // Scenario 4
  it('4. rejects user tokenVersion mismatch', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 3 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload({ tokenVersion: 2 }))).resolves.toBe(true);
  });

  // Scenario 5
  it('5. rejects inactive user', async () => {
    mockPgAuthSnapshot({
      user: { isActive: false, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
  });

  // Scenario 6
  it('6. rejects missing session family when token carries familyId', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: null,
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
  });

  // Scenario 7
  it('7. rejects session family belonging to another user', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'other-user-999',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload({ sub: 'user-1' }))).resolves.toBe(true);
  });

  // Scenario 7b (expired family)
  it('7b. rejects expired session family even when isRevoked is false', async () => {
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() - 1000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
  });

  // Scenario 8
  it('8. authorizes valid session and rejects revoked session when Redis is unavailable and PG is healthy', async () => {
    createFakeRedisClient('end');
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(false);

    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: { jti: 'jti-123' },
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(true);
  });

  // Scenario 9
  it('9. fails closed with HTTP 503 when PostgreSQL is unavailable even if Redis holds active state', async () => {
    const fake = createFakeRedisClient('ready');
    fake.store.set('auth:family_state:family-1', { value: 'active', ttl: 30 });
    fake.store.set('auth:user_state:user-1', {
      value: JSON.stringify({ tokenVersion: 1, isActive: true }),
      ttl: 30,
    });
    stubPgBatchQueries();
    vi.spyOn(prisma, '$transaction').mockRejectedValue(new Error('PG connection refused'));

    await expect(TokenService.isTokenRevoked(makePayload())).rejects.toMatchObject({
      statusCode: 503,
      errorCode: 'SERVICE_UNAVAILABLE',
    });
  });

  // Scenario 10
  it('10. fails closed with HTTP 503 when both PostgreSQL and Redis are unavailable', async () => {
    createFakeRedisClient('end');
    stubPgBatchQueries();
    vi.spyOn(prisma, '$transaction').mockRejectedValue(new Error('Both down'));

    await expect(TokenService.isTokenRevoked(makePayload())).rejects.toBeInstanceOf(
      ServiceUnavailableError
    );
  });

  // Scenario 11
  it('11. ignores malformed Redis state and returns authoritative PostgreSQL decision', async () => {
    const fake = createFakeRedisClient('ready');
    fake.store.set('auth:user_state:user-1', { value: '{not-json', ttl: 30 });
    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload())).resolves.toBe(false);
    expect(fake.client.mget).not.toHaveBeenCalled();
  });

  // Scenario 12
  it('12. exposes no positive cache-warming API on TokenService after revocation', () => {
    expect('cacheActiveSessionState' in TokenService).toBe(false);
  });

  // Scenario 13
  it('13. prevents an older outbox tokenVersion event from overwriting a newer version', async () => {
    const fake = createFakeRedisClient('ready');
    fake.store.set('auth:user_state:user-1', {
      value: JSON.stringify({ tokenVersion: 3, isActive: true }),
      ttl: 900,
    });

    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([
      {
        id: 'evt-old',
        eventType: 'REDIS_UPDATE_USER_VERSION',
        payload: { userId: 'user-1', tokenVersion: 2, isActive: true, expiresInSeconds: 60 },
        retryCount: 0,
        createdAt: new Date(),
      },
    ]);
    const updateManySpy = vi
      .spyOn(prisma.authOutboxEvent, 'updateMany')
      .mockResolvedValue({ count: 1 });

    await AuthOutboxService.processEventsByIds(['evt-old']);

    const stored = JSON.parse(fake.store.get('auth:user_state:user-1')!.value);
    expect(stored).toEqual({ tokenVersion: 3, isActive: true });
    expect(fake.store.get('auth:user_state:user-1')!.ttl).toBe(900);
    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PROCESSED' }) })
    );
  });

  // Scenario 14
  it('14. processes duplicate revoke marker events idempotently without shrinking TTL', async () => {
    const fake = createFakeRedisClient('ready');
    const farFuture = new Date(Date.now() + 600_000).toISOString();
    const nearFuture = new Date(Date.now() + 60_000).toISOString();

    vi.spyOn(prisma, '$queryRaw')
      .mockResolvedValueOnce([
        {
          id: 'evt-1',
          eventType: 'REDIS_REVOKE_JTI',
          payload: { jti: 'jti-abc', expiresAt: farFuture },
          retryCount: 0,
          createdAt: new Date(),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'evt-2',
          eventType: 'REDIS_REVOKE_JTI',
          payload: { jti: 'jti-abc', expiresAt: nearFuture },
          retryCount: 0,
          createdAt: new Date(),
        },
      ]);
    vi.spyOn(prisma.authOutboxEvent, 'updateMany').mockResolvedValue({ count: 1 });

    await AuthOutboxService.processEventsByIds(['evt-1']);
    const ttlAfterFirst = fake.store.get('revoked:jti:jti-abc')!.ttl;

    await AuthOutboxService.processEventsByIds(['evt-2']);
    const ttlAfterSecond = fake.store.get('revoked:jti:jti-abc')!.ttl;

    expect(fake.store.get('revoked:jti:jti-abc')!.value).toBe('1');
    expect(ttlAfterSecond).toBeGreaterThanOrEqual(ttlAfterFirst);
  });

  // Scenario 15
  it('15. coordinates concurrent outbox flushes cleanly (second worker sees no newly claimed rows)', async () => {
    const fake = createFakeRedisClient('ready');
    vi.spyOn(prisma, '$queryRaw')
      .mockResolvedValueOnce([
        {
          id: 'evt-c1',
          eventType: 'REDIS_REVOKE_FAMILY',
          payload: {
            familyId: 'fam-c1',
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          },
          retryCount: 0,
          createdAt: new Date(),
        },
      ])
      .mockResolvedValueOnce([]);
    vi.spyOn(prisma.authOutboxEvent, 'updateMany').mockResolvedValue({ count: 1 });

    const [processedA, processedB] = await Promise.all([
      AuthOutboxService.flushPendingEvents(10),
      AuthOutboxService.flushPendingEvents(10),
    ]);

    expect(processedA + processedB).toBe(1);
    expect(fake.store.get('auth:family_state:fam-c1')?.value).toBe('revoked');
  });

  // Scenario 16
  it('16. revokes entire family durably on refresh token reuse even when Redis is offline', async () => {
    createFakeRedisClient('end');
    vi.spyOn(prisma.refreshToken, 'findUnique').mockResolvedValue({
      id: 'rt-1',
      userId: 'user-1',
      familyId: 'fam-1',
      tokenHash: 'h',
      isRevoked: true,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
      userAgent: null,
      ipAddress: null,
    });

    const familyUpdate = vi.fn(async () => ({ id: 'fam-1' }));
    const rtUpdateMany = vi.fn(async () => ({ count: 1 }));
    const outboxCreate = vi.fn(async () => ({ id: 'evt-reuse' }));

    vi.spyOn(prisma, '$transaction').mockImplementation(async (cb: unknown) => {
      if (typeof cb !== 'function') throw new Error('Expected interactive tx');
      return cb({
        $queryRaw: vi.fn(async () => [
          {
            id: 'fam-1',
            userId: 'user-1',
            isRevoked: false,
            expiresAt: new Date(Date.now() + 60_000),
          },
        ]),
        refreshToken: {
          findUnique: vi.fn(async () => ({
            id: 'rt-1',
            userId: 'user-1',
            familyId: 'fam-1',
            isRevoked: true,
            expiresAt: new Date(Date.now() + 60_000),
          })),
          updateMany: rtUpdateMany,
        },
        sessionFamily: { update: familyUpdate },
        authOutboxEvent: { create: outboxCreate },
      });
    });

    await expect(AuthService.refreshToken('reused-opaque-token')).rejects.toBeInstanceOf(
      UnauthorizedError
    );
    expect(familyUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'fam-1' },
        data: expect.objectContaining({ isRevoked: true }),
      })
    );
    expect(rtUpdateMany).toHaveBeenCalledTimes(1);
    expect(outboxCreate).toHaveBeenCalledTimes(1);
  });

  // Scenario 17
  it('17. rejects refresh after logout revoked the session family', async () => {
    createFakeRedisClient('end');
    vi.spyOn(prisma.refreshToken, 'findUnique').mockResolvedValue({
      id: 'rt-2',
      userId: 'user-1',
      familyId: 'fam-2',
      tokenHash: 'h',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
      userAgent: null,
      ipAddress: null,
    });

    const rtCreate = vi.fn();
    vi.spyOn(prisma, '$transaction').mockImplementation(async (cb: unknown) => {
      if (typeof cb !== 'function') throw new Error('Expected interactive tx');
      return cb({
        $queryRaw: vi.fn(async () => [
          {
            id: 'fam-2',
            userId: 'user-1',
            isRevoked: true,
            expiresAt: new Date(Date.now() + 60_000),
          },
        ]),
        refreshToken: {
          findUnique: vi.fn(async () => ({
            id: 'rt-2',
            userId: 'user-1',
            familyId: 'fam-2',
            isRevoked: false,
            expiresAt: new Date(Date.now() + 60_000),
          })),
          updateMany: vi.fn(async () => ({ count: 1 })),
          create: rtCreate,
        },
        sessionFamily: { update: vi.fn() },
        authOutboxEvent: { create: vi.fn(async () => ({ id: 'evt-logout' })) },
      });
    });

    await expect(AuthService.refreshToken('logged-out-token')).rejects.toMatchObject({
      statusCode: 401,
      errorCode: 'TOKEN_REUSE_DETECTED',
    });
    expect(rtCreate).not.toHaveBeenCalled();
  });

  // Scenario 18
  it('18. rejects old access token after logout-all incremented tokenVersion even if Redis failed', async () => {
    createFakeRedisClient('end');
    const userUpdate = vi.fn(async () => ({ id: 'user-1', tokenVersion: 2, isActive: true }));
    const famUpdateMany = vi.fn(async () => ({ count: 2 }));
    const rtUpdateMany = vi.fn(async () => ({ count: 2 }));
    const outboxCreate = vi.fn(async () => ({ id: 'evt-logout-all' }));

    vi.spyOn(prisma, '$transaction').mockImplementation(async (cb: unknown) => {
      if (typeof cb !== 'function') throw new Error('Expected interactive tx');
      return cb({
        user: { update: userUpdate },
        sessionFamily: { updateMany: famUpdateMany },
        refreshToken: { updateMany: rtUpdateMany },
        authOutboxEvent: { create: outboxCreate },
      });
    });

    await AuthService.logoutAll('user-1');
    expect(userUpdate).toHaveBeenCalledTimes(1);
    expect(famUpdateMany).toHaveBeenCalledTimes(1);
    expect(rtUpdateMany).toHaveBeenCalledTimes(1);

    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 2 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: true,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(TokenService.isTokenRevoked(makePayload({ tokenVersion: 1 }))).resolves.toBe(true);
  });

  // Scenario 19
  it('19. leaves revoked credentials unusable when Redis eval fails after durable PG revocation', async () => {
    const fake = createFakeRedisClient('ready');
    fake.evalFn.mockRejectedValueOnce(new Error('Redis write error'));
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);

    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([
      {
        id: 'evt-fail',
        eventType: 'REDIS_REVOKE_FAMILY',
        payload: {
          familyId: 'fam-9',
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        },
        retryCount: 0,
        createdAt: new Date(),
      },
    ]);
    const updateManySpy = vi
      .spyOn(prisma.authOutboxEvent, 'updateMany')
      .mockResolvedValue({ count: 1 });

    await AuthOutboxService.processEventsByIds(['evt-fail']);
    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING', retryCount: 1 }),
      })
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'AuthOutboxEvent execution failed; scheduled retry',
      expect.objectContaining({
        eventId: 'evt-fail',
        eventType: 'REDIS_REVOKE_FAMILY',
        failureCategory: 'REDIS_ERROR',
      })
    );

    mockPgAuthSnapshot({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'fam-9',
        userId: 'user-1',
        isRevoked: true,
        expiresAt: new Date(Date.now() + 300_000),
      },
    });
    await expect(TokenService.isTokenRevoked(makePayload({ familyId: 'fam-9' }))).resolves.toBe(
      true
    );
  });

  // Scenario 20
  it('20. marks outbox event permanently FAILED with safe structured logging when retries exhausted or payload invalid', async () => {
    createFakeRedisClient('ready');
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const updateManySpy = vi
      .spyOn(prisma.authOutboxEvent, 'updateMany')
      .mockResolvedValue({ count: 1 });

    // Exhausted retries
    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([
      {
        id: 'evt-exhausted',
        eventType: 'REDIS_REVOKE_JTI',
        payload: {
          jti: 'secret-jti-value',
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        },
        retryCount: AuthOutboxService.MAX_RETRIES - 1,
        createdAt: new Date(),
      },
    ]);
    vi.spyOn(RedisService.getClient(), 'eval').mockRejectedValueOnce(new Error('Redis timeout'));

    await AuthOutboxService.processEventsByIds(['evt-exhausted']);
    expect(updateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          retryCount: AuthOutboxService.MAX_RETRIES,
        }),
      })
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'CRITICAL: AuthOutboxEvent permanently FAILED after exhausting retries',
      expect.objectContaining({
        eventId: 'evt-exhausted',
        eventType: 'REDIS_REVOKE_JTI',
        failureCategory: 'REDIS_ERROR',
      })
    );
    // Ensure raw payload/JTI is never logged
    const loggedContext = JSON.stringify(errorSpy.mock.calls[0]?.[1]);
    expect(loggedContext).not.toContain('secret-jti-value');

    // Invalid payload immediately marked FAILED without burning retries
    errorSpy.mockClear();
    vi.spyOn(prisma, '$queryRaw').mockResolvedValueOnce([
      {
        id: 'evt-bad',
        eventType: 'REDIS_UPDATE_USER_VERSION',
        payload: { userId: '', tokenVersion: 'not-a-number' },
        retryCount: 0,
        createdAt: new Date(),
      },
    ]);

    await AuthOutboxService.processEventsByIds(['evt-bad']);
    expect(updateManySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'evt-bad', status: 'PENDING' },
        data: expect.objectContaining({ status: 'FAILED' }),
      })
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'CRITICAL: AuthOutboxEvent permanently FAILED',
      expect.objectContaining({
        eventId: 'evt-bad',
        failureCategory: 'INVALID_PAYLOAD',
      })
    );
  });
});
