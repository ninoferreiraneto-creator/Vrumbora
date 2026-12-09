import * as SecureStore from 'expo-secure-store';

/**
 * Long-lived secrets live only in the OS keystore (iOS Keychain / Android Keystore).
 * The short-lived access token is kept in memory and never persisted.
 */
const KEYS = {
  refreshToken: 'vrumbora.refreshToken',
  deviceId: 'vrumbora.deviceId',
} as const;

export const secureStorage = {
  getRefreshToken: () => SecureStore.getItemAsync(KEYS.refreshToken),
  setRefreshToken: (v: string) => SecureStore.setItemAsync(KEYS.refreshToken, v),
  clearRefreshToken: () => SecureStore.deleteItemAsync(KEYS.refreshToken),

  /** Stable per-install id; lets the server replace an old session from the same device. */
  async getDeviceId(): Promise<string> {
    const existing = await SecureStore.getItemAsync(KEYS.deviceId);
    if (existing) return existing;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEYS.deviceId, id);
    return id;
  },
};
