import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ALLOWED_SELLER_ORDER_TRANSITIONS,
  formatCurrency,
  getStatusTone,
  humanizeStatus,
  KivoraApiClient,
  KivoraApiError,
} from '@kivora/ui';

describe('Shared KivoraApiClient & Seller Web Core', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('single-flight refresh: 5 concurrent 401 requests trigger exactly ONE /auth/refresh call', async () => {
    let token: string | null = 'expired-token';
    let refreshCount = 0;

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCount += 1;
        await new Promise((r) => setTimeout(r, 30));
        return new Response(
          JSON.stringify({
            success: true,
            statusCode: 200,
            data: { tokens: { accessToken: 'fresh-token-123' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      const authHeader = (init?.headers as Record<string, string>)?.Authorization;
      if (authHeader === 'Bearer expired-token') {
        return new Response(
          JSON.stringify({
            success: false,
            statusCode: 401,
            message: 'Token expired',
            error: { code: 'TOKEN_EXPIRED', message: 'Token expired' },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          statusCode: 200,
          data: { ok: true, authHeader },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const client = new KivoraApiClient({
      baseUrl: 'http://localhost:5000/api/v1',
      refreshMode: 'cookie',
      getAccessToken: () => token,
      setAccessToken: (next) => {
        token = next;
      },
    });

    const results = await Promise.all([
      client.get<{ ok: boolean }>('/orders/1'),
      client.get<{ ok: boolean }>('/orders/2'),
      client.get<{ ok: boolean }>('/orders/3'),
      client.get<{ ok: boolean }>('/orders/4'),
      client.get<{ ok: boolean }>('/orders/5'),
    ]);

    expect(refreshCount).toBe(1);
    expect(token).toBe('fresh-token-123');
    expect(results.every((r) => r.ok)).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('sends CSRF header and Idempotency-Key and maps error statuses cleanly', async () => {
    let capturedHeaders: Record<string, string> = {};

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          success: false,
          statusCode: 429,
          message: 'Rate limit exceeded',
          error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests' },
        }),
        { status: 429, headers: { 'content-type': 'application/json' } }
      );
    });

    const client = new KivoraApiClient({
      baseUrl: 'http://localhost:5000/api/v1',
      refreshMode: 'cookie',
      getAccessToken: () => 'tok',
      setAccessToken: () => undefined,
    });

    await expect(
      client.post('/payouts/request', { amount: 100 }, { idempotencyKey: 'payout-key-1' })
    ).rejects.toThrow(KivoraApiError);

    expect(capturedHeaders['X-Requested-With']).toBe('XMLHttpRequest');
    expect(capturedHeaders['Idempotency-Key']).toBe('payout-key-1');
  });

  it('formats field-specific validation details instead of hiding behind generic message', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          success: false,
          statusCode: 400,
          message: 'Input validation failed',
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Input validation failed',
            details: [{ field: 'panNumber', message: 'Required' }],
          },
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    });

    const client = new KivoraApiClient({
      baseUrl: 'http://localhost:5000/api/v1',
      refreshMode: 'cookie',
      getAccessToken: () => null,
      setAccessToken: () => undefined,
    });

    await expect(client.post('/auth/register/seller', {})).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'PAN number: Required',
    });
  });

  it('formats INR amounts and enforces valid seller order transitions', () => {
    expect(formatCurrency('1999.5')).toContain('1,999.50');
    expect(ALLOWED_SELLER_ORDER_TRANSITIONS.PAID).toEqual(['PROCESSING', 'CANCELLED']);
    expect(ALLOWED_SELLER_ORDER_TRANSITIONS.SHIPPED).toEqual(['DELIVERED']);
    expect(ALLOWED_SELLER_ORDER_TRANSITIONS.DELIVERED).toEqual([]);
    expect(getStatusTone('CAPTURED')).toBe('success');
    expect(getStatusTone('CANCELLED')).toBe('danger');
    expect(humanizeStatus('PENDING_PAYMENT')).toBe('Pending Payment');
  });
});
