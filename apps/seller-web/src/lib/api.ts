import { KivoraApiClient } from '@kivora/ui';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '') || 'http://localhost:5000/api/v1';

// In-memory access token ONLY (refresh token stays in HttpOnly cookie on backend)
let accessToken: string | null = null;
let sessionExpiredListener: (() => void) | null = null;

export function setInMemoryAccessToken(token: string | null): void {
  accessToken = token;
}

export function getInMemoryAccessToken(): string | null {
  return accessToken;
}

export function onSellerSessionExpired(listener: (() => void) | null): void {
  sessionExpiredListener = listener;
}

export const sellerApi = new KivoraApiClient({
  baseUrl: API_BASE_URL,
  refreshMode: 'cookie',
  getAccessToken: () => accessToken,
  setAccessToken: (token) => {
    accessToken = token;
  },
  onSessionExpired: () => {
    sessionExpiredListener?.();
  },
});
