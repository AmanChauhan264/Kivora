import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { ForbiddenError } from '../utils/errors';
import { ErrorCode } from '../constants/error-codes';

function getAllowedOrigins(): string[] {
  return env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== '*');
}

/**
 * Validates Origin/Referer and custom anti-CSRF header when authenticating via ambient cookies
 */
export function validateCsrfForCookieAuth(req: Request): void {
  const allowedOrigins = getAllowedOrigins();
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  let requestOrigin: string | undefined;

  if (origin) {
    requestOrigin = origin;
  } else if (referer) {
    try {
      const parsed = new URL(referer);
      requestOrigin = parsed.origin;
    } catch {
      // Malformed referer header
    }
  }

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    throw new ForbiddenError(
      'CSRF validation failed: Invalid or untrusted origin',
      ErrorCode.FORBIDDEN_ACCESS
    );
  }

  const customHeader = req.headers['x-requested-with'] || req.headers['x-csrf-token'];
  if (!customHeader) {
    throw new ForbiddenError(
      'CSRF validation failed: Missing required custom header (X-Requested-With or X-CSRF-Token)',
      ErrorCode.FORBIDDEN_ACCESS
    );
  }
}

/**
 * Route middleware for state-changing endpoints that may accept cookies (e.g. /refresh, /logout).
 * Explicit non-empty Bearer or body.refreshToken credentials bypass ambient-cookie CSRF checks;
 * if ambient cookies are used without explicit credentials, CSRF validation is strictly enforced.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const hasBearer = Boolean(
    authHeader && authHeader.startsWith('Bearer ') && authHeader.substring(7).trim().length > 0
  );
  const hasBodyToken = Boolean(
    req.body &&
    typeof req.body === 'object' &&
    'refreshToken' in req.body &&
    typeof req.body.refreshToken === 'string' &&
    req.body.refreshToken.trim().length > 0
  );

  if (hasBearer || hasBodyToken) {
    return next();
  }

  const hasCookie = Boolean(
    req.cookies && (req.cookies.kivora_refresh_token || req.cookies.kivora_access_token)
  );

  if (hasCookie) {
    validateCsrfForCookieAuth(req);
  }

  next();
}
