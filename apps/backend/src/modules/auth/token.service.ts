import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../config/database';
import { logger } from '../../utils/logger';
import { ServiceUnavailableError, UnauthorizedError } from '../../utils/errors';
import { ErrorCode } from '../../constants/error-codes';
import type { JwtAccessPayload } from './auth.types';

export class TokenService {
  private static readonly ISSUER = 'kivora-backend';
  private static readonly AUDIENCE = 'kivora-app';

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
        algorithms: ['HS256'],
        issuer: this.ISSUER,
        audience: this.AUDIENCE,
      }) as JwtAccessPayload;

      if (
        decoded.token_type !== 'access' ||
        typeof decoded.sub !== 'string' ||
        decoded.sub.trim().length === 0 ||
        typeof decoded.jti !== 'string' ||
        decoded.jti.trim().length === 0
      ) {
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
   * Authoritatively checks whether an access token is revoked against the primary PostgreSQL database.
   *
   * Security contract (SEC-B01 / SEC-B02):
   * - Redis is NEVER used to authorize an access token (positive authorization caching removed).
   * - Every protected request evaluates a coherent PostgreSQL RepeatableRead snapshot across
   *   User (`isActive`, `tokenVersion`), SessionFamily (`userId` ownership, `isRevoked`, `expiresAt`),
   *   and RevokedAccessToken (`jti`).
   * - Authorization consistency boundary: any request whose PostgreSQL snapshot begins after a
   *   revocation transaction commits is guaranteed to reject the revoked credentials.
   * - Fails closed with HTTP 503 ServiceUnavailableError if PostgreSQL is unavailable.
   * - Continues working normally when Redis is unavailable, malformed, or stale.
   */
  public static async isTokenRevoked(payload: JwtAccessPayload): Promise<boolean> {
    const tokenVersion = payload.tokenVersion ?? 1;
    const now = new Date();

    try {
      const userQuery = prisma.user.findUnique({
        where: { id: payload.sub },
        select: { isActive: true, tokenVersion: true },
      });
      const jtiQuery = prisma.revokedAccessToken.findUnique({
        where: { jti: payload.jti },
        select: { jti: true },
      });

      const [user, revokedJti, family] = payload.familyId
        ? await prisma.$transaction(
          [
            userQuery,
            jtiQuery,
            prisma.sessionFamily.findUnique({
              where: { id: payload.familyId },
              select: { id: true, userId: true, isRevoked: true, expiresAt: true },
            }),
          ],
          { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
        )
        : await prisma.$transaction([userQuery, jtiQuery], {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        });

      // 1. Validate User existence, active status, and durable tokenVersion cutoff
      if (!user || !user.isActive || tokenVersion < user.tokenVersion) {
        return true;
      }

      // 2. Validate SessionFamily existence, ownership, revocation, and expiration
      if (payload.familyId) {
        if (
          !family ||
          family.userId !== payload.sub ||
          family.isRevoked ||
          family.expiresAt <= now
        ) {
          return true;
        }
      }

      // 3. Validate individual access-token JTI revocation
      if (revokedJti !== null) {
        return true;
      }

      return false;
    } catch (dbErr) {
      logger.error('CRITICAL: PostgreSQL unavailable for authoritative token revocation check', {
        userId: payload.sub,
        error: dbErr instanceof Error ? dbErr.message : String(dbErr),
      });
      throw new ServiceUnavailableError(
        'Authentication verification temporarily unavailable. Please try again shortly.',
        ErrorCode.SERVICE_UNAVAILABLE
      );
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
