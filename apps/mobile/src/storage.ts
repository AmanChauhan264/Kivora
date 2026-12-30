import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const REFRESH_KEY = 'kivora_refresh_token_v1';

// In-memory fallback for web preview (never persists refresh token in localStorage)
let memoryFallbackRefresh: string | null = null;

export async function saveRefreshToken(token: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    memoryFallbackRefresh = token;
    return;
  }
  if (!token) {
    await SecureStore.deleteItemAsync(REFRESH_KEY);
  } else {
    await SecureStore.setItemAsync(REFRESH_KEY, token);
  }
}

export async function loadRefreshToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return memoryFallbackRefresh;
  }
  try {
    return await SecureStore.getItemAsync(REFRESH_KEY);
  } catch {
    return null;
  }
}
