import type {
  ApiErrorDetail,
  ApiErrorResponse,
  ApiSuccessResponse,
  PaginationMeta,
} from '@kivora/types';

export class KivoraApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ApiErrorDetail['details'];

  constructor(
    statusCode: number,
    message: string,
    code = 'UNKNOWN_ERROR',
    details?: ApiErrorDetail['details']
  ) {
    super(message);
    this.name = 'KivoraApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  public get isAuthError(): boolean {
    return this.statusCode === 401;
  }

  public get isForbidden(): boolean {
    return this.statusCode === 403;
  }

  public get isRateLimited(): boolean {
    return this.statusCode === 429;
  }

  public get isServiceUnavailable(): boolean {
    return this.statusCode === 503;
  }
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  idempotencyKey?: string;
  skipAuth?: boolean;
  _retry?: boolean;
}

export interface KivoraClientConfig {
  baseUrl: string;
  /** 'cookie' for web (HttpOnly refresh cookie + CSRF header), 'body' for mobile (SecureStore) */
  refreshMode: 'cookie' | 'body';
  getAccessToken: () => string | null;
  setAccessToken: (token: string | null) => void;
  getRefreshToken?: () => Promise<string | null> | string | null;
  setRefreshToken?: (token: string | null) => Promise<void> | void;
  onSessionExpired?: () => void;
}

export interface ApiEnvelopeResult<T> {
  data: T;
  message?: string;
  meta?: PaginationMeta;
  statusCode: number;
}

/**
 * Shared typed API client with SINGLE-FLIGHT refresh token rotation.
 * Concurrent 401 responses share one in-flight POST /auth/refresh promise so
 * the backend never observes concurrent refresh-token reuse and revokes the family.
 */
export class KivoraApiClient {
  private readonly config: KivoraClientConfig;
  private refreshPromise: Promise<string | null> | null = null;

  constructor(config: KivoraClientConfig) {
    this.config = config;
  }

  private normalizeUrl(path: string): string {
    const base = this.config.baseUrl.replace(/\/+$/, '');
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    return `${base}${normalizedPath}`;
  }

  /**
   * Single-flight refresh: all concurrent callers await the same promise.
   */
  public async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.executeRefresh().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  private async executeRefresh(): Promise<string | null> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };

      let bodyStr: string | undefined;
      if (this.config.refreshMode === 'body') {
        const storedRefresh = await this.config.getRefreshToken?.();
        if (!storedRefresh) {
          this.config.setAccessToken(null);
          return null;
        }
        bodyStr = JSON.stringify({ refreshToken: storedRefresh });
      } else {
        bodyStr = JSON.stringify({});
      }

      const res = await fetch(this.normalizeUrl('/auth/refresh'), {
        method: 'POST',
        headers,
        body: bodyStr,
        credentials: this.config.refreshMode === 'cookie' ? 'include' : 'omit',
      });

      if (!res.ok) {
        this.config.setAccessToken(null);
        await this.config.setRefreshToken?.(null);
        if (res.status === 401 || res.status === 403) {
          this.config.onSessionExpired?.();
        }
        return null;
      }

      const json = (await res.json()) as ApiSuccessResponse<{
        tokens: { accessToken: string; refreshToken?: string };
      }>;
      const nextAccess = json.data?.tokens?.accessToken ?? null;
      const nextRefresh = json.data?.tokens?.refreshToken ?? null;

      this.config.setAccessToken(nextAccess);
      if (this.config.refreshMode === 'body' && nextRefresh) {
        await this.config.setRefreshToken?.(nextRefresh);
      }

      return nextAccess;
    } catch {
      return null;
    }
  }

  public async requestEnvelope<T>(
    path: string,
    options: RequestOptions = {}
  ): Promise<ApiEnvelopeResult<T>> {
    const {
      body,
      idempotencyKey,
      skipAuth = false,
      _retry = false,
      headers: customHeaders,
      ...rest
    } = options;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(customHeaders as Record<string, string> | undefined),
    };

    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    if (!skipAuth) {
      const token = this.config.getAccessToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }

    let response: Response;
    try {
      response = await fetch(this.normalizeUrl(path), {
        ...rest,
        headers,
        credentials: this.config.refreshMode === 'cookie' ? 'include' : 'omit',
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new KivoraApiError(
        0,
        'Unable to reach the Kivora server. Please check your connection and try again.',
        'NETWORK_ERROR'
      );
    }

    // Attempt a single refresh-and-retry on 401 (never on auth endpoints or repeated retries)
    const isAuthPath =
      path.startsWith('/auth/login') ||
      path.startsWith('/auth/register') ||
      path.startsWith('/auth/refresh');

    if (response.status === 401 && !skipAuth && !_retry && !isAuthPath) {
      const newToken = await this.refreshAccessToken();
      if (newToken) {
        return this.requestEnvelope<T>(path, { ...options, _retry: true });
      }
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? ((await response.json()) as unknown) : null;

    if (!response.ok) {
      const errBody = payload as ApiErrorResponse | null;
      const details = errBody?.error?.details;
      const friendlyMessage = this.toUserMessage(
        response.status,
        errBody?.error?.message ?? errBody?.message,
        details
      );
      throw new KivoraApiError(
        response.status,
        friendlyMessage,
        errBody?.error?.code ?? `HTTP_${response.status}`,
        details
      );
    }

    const okBody = payload as ApiSuccessResponse<T>;
    return {
      data: okBody.data,
      message: okBody.message,
      meta: okBody.meta,
      statusCode: okBody.statusCode ?? response.status,
    };
  }

  public async get<T>(path: string, options?: RequestOptions): Promise<T> {
    const res = await this.requestEnvelope<T>(path, { ...options, method: 'GET' });
    return res.data;
  }

  public async post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    const res = await this.requestEnvelope<T>(path, { ...options, method: 'POST', body });
    return res.data;
  }

  public async put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    const res = await this.requestEnvelope<T>(path, { ...options, method: 'PUT', body });
    return res.data;
  }

  public async patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    const res = await this.requestEnvelope<T>(path, { ...options, method: 'PATCH', body });
    return res.data;
  }

  public async delete<T>(path: string, options?: RequestOptions): Promise<T> {
    const res = await this.requestEnvelope<T>(path, { ...options, method: 'DELETE' });
    return res.data;
  }

  private toUserMessage(
    status: number,
    serverMessage?: string,
    details?: ApiErrorDetail['details']
  ): string {
    if (status === 429) {
      return serverMessage || 'Too many requests. Please wait a moment and try again.';
    }
    if (status === 503) {
      return 'Service is temporarily unavailable. Please try again shortly.';
    }
    if (status >= 500) {
      return 'Something went wrong on our end. Please try again.';
    }
    if (Array.isArray(details) && details.length > 0) {
      const fieldLabels: Record<string, string> = {
        firstName: 'First name',
        lastName: 'Last name',
        storeName: 'Store name',
        email: 'Email',
        phone: 'Phone',
        password: 'Password',
        panNumber: 'PAN number',
        gstin: 'GSTIN',
        recipientName: 'Recipient name',
        street: 'Street address',
        postalCode: 'Postal code',
      };
      const formatted = details
        .filter((d) => Boolean(d && d.message))
        .map((d) => {
          const rawField = typeof d.field === 'string' && d.field.trim() ? d.field.trim() : '';
          const label = rawField ? (fieldLabels[rawField] ?? rawField) : '';
          return label ? `${label}: ${d.message}` : d.message;
        });
      if (formatted.length > 0) {
        return formatted.join(' • ');
      }
    }
    return serverMessage || `Request failed with status ${status}.`;
  }
}

export function generateIdempotencyKey(prefix = 'kiv'): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${rand}`;
}
