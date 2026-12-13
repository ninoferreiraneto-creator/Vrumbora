import { ACTIVE_RIDE_STATUSES, type RideDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api } from './api';
import { rideEvents } from './ride-events';

/** While a ride is on, re-read it this often in case a socket event was missed. */
const POLL_MS = 15_000;

/**
 * The current ride of this mode, kept fresh from three sources: REST on mount/foreground,
 * socket announcements, and a slow poll as a safety net. When a ride ends, it is kept as
 * `finished` so the screen can show the summary (fare to pay, "no drivers", …).
 */
export function useActiveRide() {
  const [ride, setRide] = useState<RideDto | null | undefined>(undefined);
  const [finished, setFinished] = useState<RideDto | null>(null);
  const tracked = useRef<string | null>(null);

  const apply = useCallback((r: RideDto | null) => {
    if (r && ACTIVE_RIDE_STATUSES.includes(r.status)) {
      tracked.current = r.id;
      setRide(r);
    } else {
      if (r && tracked.current === r.id) setFinished(r);
      tracked.current = null;
      setRide(null);
    }
  }, []);

  const reload = useCallback(async () => {
    try {
      const { ride: active } = await api.activeRide();
      if (active) apply(active);
      else if (tracked.current) apply(await api.ride(tracked.current));
      else setRide(null);
    } catch {
      // Offline for a moment: keep showing what we have.
    }
  }, [apply]);

  useEffect(() => {
    void reload();
    const offStatus = rideEvents.subscribe('ride.status_changed', (e) => {
      tracked.current ??= e.rideId;
      void api.ride(e.rideId).then(apply).catch(() => undefined);
    });
    const offLocation = rideEvents.subscribe('ride.driver_location', (e) => {
      setRide((r) =>
        r && r.id === e.rideId && r.driver
          ? { ...r, driver: { ...r.driver, location: { lat: e.lat, lng: e.lng, heading: e.heading, at: e.at } } }
          : r,
      );
    });
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void reload();
    });
    const timer = setInterval(() => {
      if (tracked.current) void reload();
    }, POLL_MS);
    return () => {
      offStatus();
      offLocation();
      sub.remove();
      clearInterval(timer);
    };
  }, [apply, reload]);

  return {
    ride,
    finished,
    /** Show a ride the app just created or changed (the server's answer). */
    show: apply,
    dismissFinished: () => setFinished(null),
    reload,
  };
}
