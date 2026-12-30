import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Redis from 'ioredis';
import { Prisma } from '@prisma/client';
import { TokenService } from '../src/modules/auth/token.service';
import { RedisService } from '../src/config/redis';
import { prisma } from '../src/config/database';
import { ServiceUnavailableError } from '../src/utils/errors';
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

function mockRedis(clientProps: Partial<Record<'status' | 'mget' | 'get' | 'setex', unknown>>) {
  const mockClient = {
    status: 'ready',
    mget: vi.fn(async () => [null, JSON.stringify({ tokenVersion: 1, isActive: true }), 'active']),
    get: vi.fn(async () => 'active'),
    setex: vi.fn(async () => 'OK'),
    ...clientProps,
  };
  vi.spyOn(RedisService, 'getClient').mockReturnValue(mockClient as unknown as Redis);
  return mockClient;
}

function mockPgTx(result: {
  user: { isActive: boolean; tokenVersion: number } | null;
  revokedJti: { jti: string } | null;
  family?: { id: string; userId: string; isRevoked: boolean; expiresAt: Date } | null;
}) {
  return vi.spyOn(prisma, '$transaction').mockImplementation(async (arg: unknown) => {
    if (Array.isArray(arg)) {
      if (arg.length === 3) {
        return [result.user, result.revokedJti, result.family ?? null];
      }
      return [result.user, result.revokedJti];
    }
    throw new Error('Unexpected transaction overload');
  });
}

describe('TokenService.isTokenRevoked — PostgreSQL authoritative contract (SEC-B01)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Prevent real Prisma query builders inside batch arrays from hitting a DB socket
    vi.spyOn(prisma.user, 'findUnique').mockReturnValue(null as never);
    vi.spyOn(prisma.revokedAccessToken, 'findUnique').mockReturnValue(null as never);
    vi.spyOn(prisma.sessionFamily, 'findUnique').mockReturnValue(null as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never consults Redis to authorize and verifies active session in PostgreSQL RepeatableRead snapshot', async () => {
    const redisClient = mockRedis({});
    const txSpy = mockPgTx({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const revoked = await TokenService.isTokenRevoked(makePayload());

    expect(revoked).toBe(false);
    expect(redisClient.mget).not.toHaveBeenCalled();
    expect(redisClient.get).not.toHaveBeenCalled();
    expect(redisClient.setex).not.toHaveBeenCalled();
    expect(txSpy).toHaveBeenCalledWith(expect.any(Array), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  });

  it('rejects revoked session even when Redis holds stale active state', async () => {
    const redisClient = mockRedis({});
    mockPgTx({
      user: { isActive: true, tokenVersion: 1 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: true,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const revoked = await TokenService.isTokenRevoked(makePayload());

    expect(revoked).toBe(true);
    expect(redisClient.mget).not.toHaveBeenCalled();
  });

  it('authorizes valid session when Redis is unavailable and PostgreSQL is healthy', async () => {
    mockRedis({ status: 'end' });
    mockPgTx({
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
  });

  it('ignores malformed Redis responses and relies strictly on PostgreSQL', async () => {
    mockRedis({ mget: vi.fn(async () => [undefined, '{corrupt', null]) });
    mockPgTx({
      user: { isActive: true, tokenVersion: 2 },
      revokedJti: null,
      family: {
        id: 'family-1',
        userId: 'user-1',
        isRevoked: false,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    await expect(TokenService.isTokenRevoked(makePayload({ tokenVersion: 1 }))).resolves.toBe(true);
  });

  it('fails closed with ServiceUnavailableError when PostgreSQL fails even if Redis holds active state', async () => {
    mockRedis({});
    vi.spyOn(prisma, '$transaction').mockRejectedValue(new Error('PostgreSQL unavailable'));

    await expect(TokenService.isTokenRevoked(makePayload())).rejects.toBeInstanceOf(
      ServiceUnavailableError
    );
  });
});
