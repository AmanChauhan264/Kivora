import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { prisma } from '../../config/database';
import { RedisService } from '../../config/redis';
import { logger } from '../../utils/logger';
import { ServiceUnavailableError, UnauthorizedError } from '../../utils/errors';
import { ErrorCode } from '../../constants/error-codes';
import type { JwtAccessPayload } from './auth.types';

export class TokenService {
  private static readonly ISSUER = 'kivora-backend';
  private static readonly AUDIENCE = 'kivora-app';
  private static readonly POSITIVE_CACHE_MAX_TTL_SECONDS = 30;

  /**
   * Generates a short-lived access JWT (default: 15 minutes) with explicit token_type, jti, and tokenVersion
   */
  public static generateAccessToken(
    payload: Omit<
      JwtAccessPayload,
      'iss' | 'aud' | 'iat' | 'exp' | 'token_type' | 'jti' | 'tokenVersion'
    > & {
      jti?: string;
      familyId?: string;
      tokenVersion?: number;
    }
  ): {
    token: string;
    expiresInSeconds: number;
    jti: string;
  } {
    const expiresIn = env.JWT_ACCESS_EXPIRES_IN;
    const jti = payload.jti || crypto.randomUUID();
    const tokenVersion = payload.tokenVersion ?? 1;

    const fullPayload: JwtAccessPayload = {
      ...payload,
      tokenVersion,
      token_type: 'access',
      jti,
    };

    const token = jwt.sign(fullPayload, env.JWT_ACCESS_SECRET, {
      expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
      issuer: this.ISSUER,
      audience: this.AUDIENCE,
    });

    const expiresInSeconds = this.parseExpiresInToSeconds(expiresIn, 900);

    return { token, expiresInSeconds, jti };
  }

  /**
   * Generates a cryptographically secure 256-bit (64 hex characters) opaque refresh token
   */
  public static generateRefreshToken(): {
    token: string;
    expiresAt: Date;
  } {
    const expiresIn = env.JWT_REFRESH_EXPIRES_IN;
    const expiresInSeconds = this.parseExpiresInToSeconds(expiresIn, 7 * 24 * 3600);
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    const token = crypto.randomBytes(32).toString('hex');

    return { token, expiresAt };
  }

  /**
   * Verifies and decodes an access token, validating signature, expiry, issuer, audience, and token_type
   */
  public static verifyAccessToken(token: string): JwtAccessPayload {
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        issuer: this.ISSUER,
        audience: this.AUDIENCE,
      }) as JwtAccessPayload;

      if (decoded.token_type !== 'access') {
        throw new UnauthorizedError(
          'Invalid token type: expected access token',
          ErrorCode.TOKEN_INVALID
        );
      }

      return decoded;
    } catch (err: unknown) {
      if (err instanceof UnauthorizedError) {
        throw err;
      }
      if (err instanceof jwt.TokenExpiredError) {
        throw new UnauthorizedError('Access token has expired', ErrorCode.TOKEN_EXPIRED);
      }
      throw new UnauthorizedError(
        'Invalid access token signature or format',
        ErrorCode.TOKEN_INVALID
      );
    }
  }

  /**
   * Produces a deterministic SHA-256 hex hash of a raw token string for safe database storage
   */
  public static hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Derives remaining TTL in seconds strictly from token expiration timestamp.
   */
  public static computeRemainingTtlSeconds(exp?: number): number {
    if (typeof exp === 'number' && Number.isFinite(exp)) {
      return Math.max(1, exp - Math.floor(Date.now() / 1000));
    }
    return this.parseExpiresInToSeconds(env.JWT_ACCESS_EXPIRES_IN, 900);
  }

  /**
   * Warms shared Redis cache for a newly created/verified active session.
   * Non-fatal if Redis is unavailable (PostgreSQL remains authoritative).
   */
  public static async cacheActiveSessionState(params: {
    userId: string;
    tokenVersion: number;
    isActive: boolean;
    familyId?: string;
    ttlSeconds?: number;
  }): Promise<void> {
    try {
      const client = RedisService.getClient();
      if (client.status !== 'ready') return;

      const ttl = Math.max(
        1,
        Math.min(this.POSITIVE_CACHE_MAX_TTL_SECONDS, params.ttlSeconds ?? 30)
      );

      const pipeline = client.pipeline();
      pipeline.setex(
        `auth:user_state:${params.userId}`,
        ttl,
        JSON.stringify({ tokenVersion: params.tokenVersion, isActive: params.isActive })
      );
      if (params.familyId) {
        pipeline.setex(`auth:family_state:${params.familyId}`, ttl, 'active');
      }
      await pipeline.exec();
    } catch (err) {
      logger.warn('Failed to warm Redis auth cache (continuing with PostgreSQL authority)', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Authoritatively checks whether an access token is revoked.
   *
   * Strategy:
   * 1. Fast-path check in shared Redis cache (`revoked:jti`, `auth:user_state`, `auth:family_state`).
   * 2. On ANY cache miss OR Redis outage/error, falls back directly to PostgreSQL
   *    (`User.tokenVersion`, `SessionFamily.isRevoked`, `RevokedAccessToken`).
   * 3. Never fails open: if PostgreSQL also fails during fallback, throws HTTP 503 ServiceUnavailableError.
   */
  public static async isTokenRevoked(payload: JwtAccessPayload): Promise<boolean> {
    const jtiKey = `revoked:jti:${payload.jti}`;
    const userStateKey = `auth:user_state:${payload.sub}`;
    const familyStateKey = payload.familyId ? `auth:family_state:${payload.familyId}` : null;
    const tokenVersion = payload.tokenVersion ?? 1;
    const remainingTtl = this.computeRemainingTtlSeconds(payload.exp);

    // 1. Attempt fast-path check in Redis
    try {
      const client = RedisService.getClient();
      if (client.status === 'ready') {
        const keys = familyStateKey
          ? [jtiKey, userStateKey, familyStateKey]
          : [jtiKey, userStateKey];
        const [revokedJti, userStateRaw, familyState] = await client.mget(keys);

        if (revokedJti !== null) {
          return true;
        }

        let userCacheHitValid = false;
        if (userStateRaw !== null) {
          const parsedUser = JSON.parse(userStateRaw) as {
            tokenVersion: number;
            isActive: boolean;
          };
          if (!parsedUser.isActive || tokenVersion < parsedUser.tokenVersion) {
            return true;
          }
          userCacheHitValid = true;
        }

        if (familyStateKey) {
          if (familyState === 'revoked') {
            return true;
          }
          if (userCacheHitValid && familyState === 'active') {
            return false;
          }
        } else if (userCacheHitValid) {
          return false;
        }
      }
    } catch (err) {
      logger.warn('Redis revocation check unavailable; falling back to authoritative PostgreSQL', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // 2. Authoritative PostgreSQL check (fail closed if DB fails)
    try {
      const [user, family, revokedJti] = await Promise.all([
        prisma.user.findUnique({
          where: { id: payload.sub },
          select: { isActive: true, tokenVersion: true },
        }),
        payload.familyId
          ? prisma.sessionFamily.findUnique({
              where: { id: payload.familyId },
              select: { isRevoked: true },
            })
          : Promise.resolve(null),
        prisma.revokedAccessToken.findUnique({
          where: { jti: payload.jti },
          select: { jti: true },
        }),
      ]);

      // Check User existence, active status, and tokenVersion cutoff
      if (!user || !user.isActive || tokenVersion < user.tokenVersion) {
        if (user) {
          await this.safeRedisSetex(
            userStateKey,
            remainingTtl,
            JSON.stringify({ tokenVersion: user.tokenVersion, isActive: user.isActive })
          );
        }
        return true;
      }

      // Check SessionFamily revocation
      if (payload.familyId && (!family || family.isRevoked)) {
        await this.safeRedisSetex(familyStateKey!, remainingTtl, 'revoked');
        return true;
      }

      // Check individual JTI revocation
      if (revokedJti) {
        await this.safeRedisSetex(jtiKey, remainingTtl, '1');
        return true;
      }

      // Token is authoritatively valid in PostgreSQL; warm Redis positive cache briefly
      await this.cacheActiveSessionState({
        userId: payload.sub,
        tokenVersion: user.tokenVersion,
        isActive: user.isActive,
        familyId: payload.familyId,
        ttlSeconds: remainingTtl,
      });

      return false;
    } catch (dbErr) {
      logger.error('CRITICAL: Both Redis and PostgreSQL unavailable for token revocation check', {
        userId: payload.sub,
        error: dbErr instanceof Error ? dbErr.message : String(dbErr),
      });
      throw new ServiceUnavailableError(
        'Authentication verification temporarily unavailable. Please try again shortly.',
        ErrorCode.SERVICE_UNAVAILABLE
      );
    }
  }

  private static async safeRedisSetex(
    key: string,
    ttlSeconds: number,
    value: string
  ): Promise<void> {
    try {
      const client = RedisService.getClient();
      if (client.status === 'ready') {
        await client.setex(key, Math.max(1, ttlSeconds), value);
      }
    } catch {
      // Non-fatal cache write failure
    }
  }

  /**
   * Converts a duration string (e.g., '15m', '7d', '3600s') to seconds
   */
  public static parseExpiresInToSeconds(duration: string, defaultSeconds: number): number {
    const match = duration.match(/^(\d+)([smhd])$/);
    if (!match || !match[1] || !match[2]) return defaultSeconds;
    const value = parseInt(match[1], 10);
    const unit = match[2];
    switch (unit) {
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
}
