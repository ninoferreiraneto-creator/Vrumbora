import type { DriverApplicationDto } from '@vrumbora/contracts';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from './api';
import { driverApplicationEvents } from './driver-events';

type State =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'ready'; app: DriverApplicationDto }
  | { status: 'error'; error: unknown };

/** Loads the driver application; reloads on screen focus and on realtime KYC updates. */
export function useDriverApplication() {
  const [state, setState] = useState<State>({ status: 'loading' });

  const reload = useCallback(async () => {
    try {
      setState({ status: 'ready', app: await api.driverApplication() });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DRIVER_APPLICATION_NOT_FOUND') setState({ status: 'none' });
      else setState({ status: 'error', error: e });
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  useEffect(() => driverApplicationEvents.subscribe(() => void reload()), [reload]);

  return { state, reload, setApp: (app: DriverApplicationDto) => setState({ status: 'ready', app }) };
}

/** Picks the user's language from a `{ en: '…', pt: '…' }` map, falling back to English. */
export function localized(map: Record<string, string>, lang: string): string {
  return map[lang] ?? map[lang.split('-')[0] ?? ''] ?? map.en ?? Object.values(map)[0] ?? '';
}
