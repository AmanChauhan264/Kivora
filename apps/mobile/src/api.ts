import { KivoraApiClient } from '@kivora/ui';
import { loadRefreshToken, saveRefreshToken } from './storage';
import { setUser, store } from './store';

export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:5000/api/v1'
).replace(/\/+$/, '');

// Access token lives strictly in memory; refresh token lives in Expo SecureStore (native)
let accessToken: string | null = null;

export function setMobileAccessToken(token: string | null): void {
  accessToken = token;
}

export const mobileApi = new KivoraApiClient({
  baseUrl: API_BASE_URL,
  refreshMode: 'body',
  getAccessToken: () => accessToken,
  setAccessToken: (token) => {
    accessToken = token;
  },
  getRefreshToken: loadRefreshToken,
  setRefreshToken: saveRefreshToken,
  onSessionExpired: () => {
    accessToken = null;
    store.dispatch(setUser(null));
  },
});
