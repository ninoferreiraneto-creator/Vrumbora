import type { MyIncidentDto } from '@vrumbora/contracts';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { rideEvents } from '../../lib/ride-events';
import { Card } from '../rides/parts';
import { Body, Button, colors, ErrorText } from '../ui';

const HOLD_MS = 2000;
const LOCATION_EVERY_MS = 15_000;

async function here(): Promise<{ lat: number; lng: number } | undefined> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return undefined;
    const p = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
    return p ? { lat: p.coords.latitude, lng: p.coords.longitude } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The emergency button. Held for 2 seconds (no extra dialog: speed matters, and holding is
 * hard to do by accident), it alerts the safety team and the trusted circle with a live link.
 * While the alert is open the phone keeps sending its position.
 */
export function SosPanel({ rideId }: { rideId?: string }) {
  const { t } = useTranslation();
  const [incident, setIncident] = useState<MyIncidentDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [safeDone, setSafeDone] = useState(false);

  // An alert still open after an app restart.
  useEffect(() => {
    api
      .myIncidents()
      .then((list) => setIncident(list.find((i) => i.type === 'SOS' && i.status !== 'RESOLVED') ?? null))
      .catch(() => undefined);
  }, []);

  useEffect(
    () =>
      rideEvents.subscribe('safety.sos.acknowledged', (e) =>
        setIncident((cur) => (cur && cur.id === e.incidentId ? { ...cur, status: 'ACKNOWLEDGED', acknowledgedAt: new Date().toISOString() } : cur)),
      ),
    [],
  );

  const open = incident && incident.status !== 'RESOLVED' ? incident : null;
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      void here().then((p) => (p ? api.sosLocation(open.id, p).catch(() => undefined) : undefined));
    }, LOCATION_EVERY_MS);
    return () => clearInterval(timer);
  }, [open]);

  const send = useCallback(async () => {
    setBusy(true);
    setError(null);
    setSafeDone(false);
    try {
      setIncident(await api.sos({ ...(rideId ? { rideId } : {}), location: await here() }));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  }, [rideId, t]);

  const safe = async () => {
    if (!open) return;
    setBusy(true);
    setError(null);
    try {
      setIncident(await api.markSafe(open.id));
      setSafeDone(true);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (open) {
    return (
      <Card highlight={colors.danger}>
        <Text style={styles.alertTitle}>{t('safety.sosSent')}</Text>
        <Body>{t('safety.sosSentBody', { count: open.contactsNotified })}</Body>
        <Body muted>{open.status === 'OPEN' ? t('safety.sosWaiting') : t('safety.sosAck')}</Body>
        <Body muted>{t('safety.sosDanger')}</Body>
        <Button title={t('safety.imSafe')} variant="secondary" loading={busy} onPress={() => void safe()} />
        <ErrorText>{error}</ErrorText>
      </Card>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('safety.sosTitle')}
        accessibilityHint={t('safety.sosHold')}
        delayLongPress={HOLD_MS}
        onLongPress={() => void send()}
        disabled={busy}
        style={({ pressed }) => [styles.sos, { opacity: busy ? 0.6 : pressed ? 0.8 : 1 }]}
      >
        <Text style={styles.sosText}>{t('safety.sos')}</Text>
      </Pressable>
      <Body muted>{safeDone ? t('safety.imSafeDone') : t('safety.sosHold')}</Body>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  sos: { backgroundColor: colors.danger, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  sosText: { color: '#FFFFFF', fontSize: 20, fontWeight: '800', letterSpacing: 2 },
  alertTitle: { color: colors.danger, fontSize: 20, fontWeight: '800' },
});
