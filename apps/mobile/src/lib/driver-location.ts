import type { LocationPoint } from '@vrumbora/contracts';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api } from './api';
import i18n from './i18n';

export const DRIVER_LOCATION_TASK = 'vrumbora-driver-location';

const toPoint = (l: Location.LocationObject): LocationPoint => ({
  lat: l.coords.latitude,
  lng: l.coords.longitude,
  ...(l.coords.heading !== null && l.coords.heading >= 0 ? { heading: l.coords.heading } : {}),
  ...(l.coords.speed !== null && l.coords.speed >= 0 ? { speed: Math.min(l.coords.speed, 100) } : {}),
  ...(l.coords.accuracy !== null ? { accuracy: l.coords.accuracy } : {}),
  at: new Date(l.timestamp).toISOString(),
});

async function send(locations: Location.LocationObject[]): Promise<void> {
  if (locations.length === 0) return;
  try {
    const ack = await api.pushLocations(locations.slice(-50).map(toPoint));
    // The server says we are offline (expired, suspended, switched mode): stop using GPS.
    if (!ack.online) await stopTracking();
  } catch {
    // No network for a moment: the next fix will carry the position.
  }
}

// Must be defined at startup (module scope) so the OS can wake the app with new fixes.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(DRIVER_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  await send(data.locations);
});

let foregroundWatch: Location.LocationSubscription | null = null;

export async function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (!perm.granted) return null;
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/**
 * Starts sending the driver's position every few seconds. With "Always" permission this
 * keeps working with the screen off (Android shows a persistent notification, as the OS
 * requires); otherwise it falls back to while-the-app-is-open tracking.
 */
export async function startTracking(): Promise<'background' | 'foreground'> {
  const background = await Location.requestBackgroundPermissionsAsync().catch(() => null);
  if (background?.granted) {
    if (!(await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(() => false))) {
      await Location.startLocationUpdatesAsync(DRIVER_LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        timeInterval: 5000,
        distanceInterval: 15,
        pausesUpdatesAutomatically: false,
        activityType: Location.ActivityType.AutomotiveNavigation,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: i18n.t('driver.notificationTitle'),
          notificationBody: i18n.t('driver.notificationBody'),
          killServiceOnDestroy: false,
        },
      });
    }
    return 'background';
  }
  foregroundWatch?.remove();
  foregroundWatch = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 15 },
    (l) => void send([l]),
  );
  return 'foreground';
}

export async function stopTracking(): Promise<void> {
  foregroundWatch?.remove();
  foregroundWatch = null;
  if (await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);
  }
}
