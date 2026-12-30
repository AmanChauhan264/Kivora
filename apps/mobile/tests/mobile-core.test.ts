import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';
import { KivoraApiClient } from '@kivora/ui';
import { resetCheckout, setCouponCode, setSelectedAddressId, setUser, store } from '../src/store';

const registerSchema = z.object({
  firstName: z.string().trim().min(2),
  lastName: z.string().trim().min(1),
  email: z.string().email(),
  password: z.string().min(8).regex(/[A-Z]/).regex(/[a-z]/).regex(/[0-9]/),
});

describe('Customer Mobile Core — Redux & Secure Body-Mode Refresh', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('manages auth and checkout draft state in Redux', () => {
    store.dispatch(
      setUser({
        id: 'u1',
        email: 'cust@kivora.test',
        role: 'CUSTOMER',
        isActive: true,
      })
    );
    expect(store.getState().auth.user?.email).toBe('cust@kivora.test');

    store.dispatch(setSelectedAddressId('addr-1'));
    store.dispatch(setCouponCode('WELCOME10'));
    expect(store.getState().checkout.selectedAddressId).toBe('addr-1');
    expect(store.getState().checkout.couponCode).toBe('WELCOME10');

    store.dispatch(resetCheckout());
    expect(store.getState().checkout.couponCode).toBe('');
  });

  it('validates registration passwords and persists rotated refresh tokens in body mode', async () => {
    expect(
      registerSchema.safeParse({
        firstName: 'Aarav',
        lastName: 'Rao',
        email: 'a@b.co',
        password: 'weak',
      }).success
    ).toBe(false);

    let access: string | null = 'old-access';
    let refresh: string | null = 'old-refresh';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('/auth/refresh')) {
        return new Response(
          JSON.stringify({
            success: true,
            statusCode: 200,
            data: { tokens: { accessToken: 'new-access', refreshToken: 'new-refresh' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (access === 'old-access') {
        return new Response(
          JSON.stringify({
            success: false,
            statusCode: 401,
            message: 'Expired',
            error: { code: 'TOKEN_EXPIRED', message: 'Expired' },
          }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ success: true, statusCode: 200, data: { items: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const client = new KivoraApiClient({
      baseUrl: 'http://localhost:5000/api/v1',
      refreshMode: 'body',
      getAccessToken: () => access,
      setAccessToken: (t) => {
        access = t;
      },
      getRefreshToken: () => refresh,
      setRefreshToken: (t) => {
        refresh = t;
      },
    });

    const cart = await client.get<{ items: unknown[] }>('/cart');
    expect(cart.items).toEqual([]);
    expect(access).toBe('new-access');
    expect(refresh).toBe('new-refresh');
  });
});
