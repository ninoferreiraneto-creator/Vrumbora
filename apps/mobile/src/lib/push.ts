import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';
import { APP_VERSION } from './config';

let registered: string | null = null;

// Show alerts even when the app is open (an SOS from family must never be silent).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Asks for permission once and registers this phone's Expo push token with the API. Does
 * nothing (silently) without an EAS project id, on simulators, or if the person says no:
 * the in-app inbox and live socket still work.
 */
export async function registerForPush(): Promise<void> {
  try {
    const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
    if (!projectId || Platform.OS === 'web') return;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', { name: 'VRUMBORA', importance: Notifications.AndroidImportance.DEFAULT });
      await Notifications.setNotificationChannelAsync('urgent', {
        name: 'SOS',
        importance: Notifications.AndroidImportance.MAX,
        bypassDnd: true,
        vibrationPattern: [0, 400, 200, 400],
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    if (token === registered) return;
    await api.registerDevice({ platform: Platform.OS === 'ios' ? 'ios' : 'android', token, appVersion: APP_VERSION });
    registered = token;
  } catch {
    // Push is a convenience: never block the app on it.
  }
}

/** Before signing out: this phone should stop getting this account's alerts. */
export async function unregisterPush(): Promise<void> {
  if (!registered) return;
  const token = registered;
  registered = null;
  await api.unregisterDevice(token).catch(() => undefined);
}
