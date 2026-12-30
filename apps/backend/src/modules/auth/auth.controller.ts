import { Request, Response, NextFunction } from 'express';
import { env } from '../../config/env';
import { ApiResponseBuilder } from '../../utils/api-response';
import { HttpStatus } from '../../constants/http-status';
import { AuthService, type LogoutAccessTokenContext } from './auth.service';
import { TokenService } from './token.service';
import { BadRequestError } from '../../utils/errors';
import { ErrorCode } from '../../constants/error-codes';

export class AuthController {
  private static readonly REFRESH_COOKIE_NAME = 'kivora_refresh_token';
  private static readonly ACCESS_COOKIE_NAME = 'kivora_access_token';

  private static getRefreshCookieMaxAgeMs(): number {
    return TokenService.parseExpiresInToSeconds(env.JWT_REFRESH_EXPIRES_IN, 7 * 24 * 3600) * 1000;
  }

  /**
   * Helper to set secure HttpOnly refresh token cookie
   */
  private static setRefreshCookie(res: Response, refreshToken: string): void {
    res.cookie(this.REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'strict' : 'lax',
      maxAge: this.getRefreshCookieMaxAgeMs(),
      path: '/api/v1/auth',
    });
  }

  /**
   * Helper to clear refresh and access cookies using matching attributes
   */
  private static clearAuthCookies(res: Response): void {
    res.clearCookie(this.REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'strict' : 'lax',
      path: '/api/v1/auth',
    });
    res.clearCookie(this.ACCESS_COOKIE_NAME, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'strict' : 'lax',
      path: '/',
    });
  }

  /**
   * Extracts client request metadata (IP and User-Agent) relying exclusively on Express req.ip
   */
  private static getClientMeta(req: Request): { userAgent?: string; ipAddress?: string } {
    const userAgent = req.headers['user-agent'];
    const ipAddress = req.ip || req.socket.remoteAddress || undefined;
    return { userAgent, ipAddress };
  }

  /**
   * POST /api/v1/auth/register/customer
   */
  public static async registerCustomer(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const meta = AuthController.getClientMeta(req);
      const data = await AuthService.registerCustomer(req.body, meta);

      AuthController.setRefreshCookie(res, data.tokens.refreshToken);

      ApiResponseBuilder.success(
        res,
        data,
        HttpStatus.CREATED,
        'Customer account created successfully'
      );
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/register/seller
   */
  public static async registerSeller(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const meta = AuthController.getClientMeta(req);
      const data = await AuthService.registerSeller(req.body, meta);

      AuthController.setRefreshCookie(res, data.tokens.refreshToken);

      ApiResponseBuilder.success(
        res,
        data,
        HttpStatus.CREATED,
        'Seller account registered successfully. Store is pending KYC approval.'
      );
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/login
   */
  public static async login(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const meta = AuthController.getClientMeta(req);
      const data = await AuthService.login(req.body, meta);

      AuthController.setRefreshCookie(res, data.tokens.refreshToken);

      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Authentication successful');
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/refresh
   */
  public static async refreshToken(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Refresh token can be in request body (Mobile/API) or HttpOnly cookie (Web)
      const token = req.body?.refreshToken || req.cookies?.[AuthController.REFRESH_COOKIE_NAME];

      if (!token) {
        throw new BadRequestError(
          'Refresh token is required in request body or cookie',
          ErrorCode.BAD_REQUEST
        );
      }

      const meta = AuthController.getClientMeta(req);
      const data = await AuthService.refreshToken(token, meta);

      AuthController.setRefreshCookie(res, data.tokens.refreshToken);

      ApiResponseBuilder.success(res, data, HttpStatus.OK, 'Token rotated successfully');
    } catch (err) {
      // Clear cookie on refresh error to prevent browser retry loops
      AuthController.clearAuthCookies(res);
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/logout
   * Extracts access-token jti from both Authorization Bearer and kivora_access_token cookie.
   */
  public static async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const refreshToken =
        req.body?.refreshToken || req.cookies?.[AuthController.REFRESH_COOKIE_NAME];

      let rawAccessToken: string | undefined;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        rawAccessToken = authHeader.substring(7).trim();
      } else if (req.cookies?.[AuthController.ACCESS_COOKIE_NAME]) {
        rawAccessToken = req.cookies[AuthController.ACCESS_COOKIE_NAME];
      }

      let accessTokenContext: LogoutAccessTokenContext | undefined;
      if (rawAccessToken) {
        try {
          const decoded = TokenService.verifyAccessToken(rawAccessToken);
          accessTokenContext = {
            jti: decoded.jti,
            familyId: decoded.familyId,
            userId: decoded.sub,
            exp: decoded.exp,
          };
        } catch {
          // Access token may already be expired/invalid; continue revoking refreshToken if present
        }
      }

      await AuthService.logout(refreshToken, accessTokenContext);

      // Clear cookies ONLY after durable database revocation succeeds
      AuthController.clearAuthCookies(res);

      ApiResponseBuilder.success(
        res,
        { loggedOut: true },
        HttpStatus.OK,
        'Session logged out successfully'
      );
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/v1/auth/logout-all
   */
  public static async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.userId;
      await AuthService.logoutAll(userId);

      AuthController.clearAuthCookies(res);

      ApiResponseBuilder.success(
        res,
        { loggedOutAll: true },
        HttpStatus.OK,
        'All active sessions terminated across all devices'
      );
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/auth/me
   */
  public static async getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.userId;
      const user = await AuthService.getCurrentUser(userId);

      ApiResponseBuilder.success(
        res,
        { user },
        HttpStatus.OK,
        'Current authenticated user profile'
      );
    } catch (err) {
      next(err);
    }
  }
}
