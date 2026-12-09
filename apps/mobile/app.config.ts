import type { ExpoConfig } from 'expo/config';

/**
 * Environment-driven config. No secrets here: everything in the app bundle is public.
 * EXPO_PUBLIC_API_URL is set per EAS build profile (development / preview / production).
 */
const config: ExpoConfig = {
  name: 'VRUMBORA',
  slug: 'vrumbora',
  scheme: 'vrumbora',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'com.vrumbora.app',
  },
  android: {
    package: 'com.vrumbora.app',
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-localization',
    [
      'expo-image-picker',
      {
        photosPermission: 'VRUMBORA needs your photos to upload driver documents you choose.',
        cameraPermission: 'VRUMBORA uses the camera to photograph your driver documents.',
        microphonePermission: false,
      },
    ],
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
  },
};

export default config;
