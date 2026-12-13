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
    ['expo-notifications', { color: '#0B5FFF' }],
    [
      'expo-image-picker',
      {
        photosPermission: 'VRUMBORA needs your photos to upload driver documents you choose.',
        cameraPermission: 'VRUMBORA uses the camera to photograph your driver documents.',
        microphonePermission: false,
      },
    ],
    [
      'expo-location',
      {
        // Shown by the OS. Only Driver Mode ever asks for "Always"; passengers are asked for
        // "While using the app" to set the pickup point.
        locationWhenInUsePermission: 'VRUMBORA uses your location to set your pickup point and, in Driver Mode, to match you with nearby passengers.',
        locationAlwaysAndWhenInUsePermission:
          'In Driver Mode, VRUMBORA uses your location while you are online, even with the screen off, so passengers nearby can be matched with you. It stops when you go offline.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
  ],
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000',
    // Expo project id (not a secret): needed for push tokens. Set after `eas init`.
    eas: process.env.EXPO_PUBLIC_EAS_PROJECT_ID ? { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID } : undefined,
  },
};

export default config;
