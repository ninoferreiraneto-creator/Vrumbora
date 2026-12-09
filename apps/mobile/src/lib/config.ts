import Constants from 'expo-constants';

export const API_URL: string =
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? 'http://localhost:3000';

export const APP_VERSION: string = Constants.expoConfig?.version ?? '0.0.0';
