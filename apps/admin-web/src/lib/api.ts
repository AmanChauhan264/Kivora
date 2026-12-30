import { KivoraApiClient } from '@kivora/ui';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, '') || 'http://localhost:5000/api/v1';

let accessToken: string | null = null;
let sessionExpiredListener: (() => void) | null = null;

export function setInMemoryAccessToken(token: string | null): void {
  accessToken = token;
}

export function onAdminSessionExpired(listener: (() => void) | null): void {
  sessionExpiredListener = listener;
}

export const adminApi = new KivoraApiClient({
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
