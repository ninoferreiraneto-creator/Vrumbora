import type { RideRequestDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DriverTrip } from '../../components/rides/DriverTrip';
import { FinishedRide } from '../../components/rides/PassengerRide';
import { Card, Row } from '../../components/rides/parts';
import { Body, Button, colors, ErrorText, Screen, Title } from '../../components/ui';
import { api } from '../../lib/api';
import { currentPosition, startTracking, stopTracking } from '../../lib/driver-location';
import { errorMessage } from '../../lib/errors';
import { formatDistance, formatFare, toMinutes } from '../../lib/format';
import { rideEvents } from '../../lib/ride-events';
import { useActiveRide } from '../../lib/use-active-ride';

/** Driver home: go online, see nearby requests, run the trip. */
export default function DriverHome() {
  const { t, i18n } = useTranslation();
  const { ride, finished, show, dismissFinished, reload } = useActiveRide();
  const [online, setOnline] = useState<boolean | null>(null);
  const [requests, setRequests] = useState<RideRequestDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [foregroundOnly, setForegroundOnly] = useState(false);

  const loadRequests = useCallback(async () => {
    setRequests(await api.rideRequests().catch(() => []));
  }, []);

  useEffect(() => {
    void (async () => {
      const a = await api.driverAvailability().catch(() => null);
      setOnline(!!a?.online);
      if (a?.online) {
        setForegroundOnly((await startTracking().catch(() => 'foreground')) === 'foreground');
        await loadRequests();
      }
    })();
    const offNew = rideEvents.subscribe('ride.request.new', (r) =>
      setRequests((list) => [...list.filter((x) => x.rideId !== r.rideId), r]),
    );
    const offGone = rideEvents.subscribe('ride.request.withdrawn', ({ rideId }) =>
      setRequests((list) => list.filter((x) => x.rideId !== rideId)),
    );
    return () => {
      offNew();
      offGone();
    };
  }, [loadRequests]);

  const toggle = async () => {
    setBusy('toggle');
    setError(null);
    try {
      if (online) {
        await api.setAvailability(false);
        await stopTracking();
        setOnline(false);
        setRequests([]);
      } else {
        const here = await currentPosition();
        if (!here) {
          setError(t('driver.locationNeeded'));
          return;
        }
        await api.setAvailability(true, here);
        setForegroundOnly((await startTracking()) === 'foreground');
        setOnline(true);
        await loadRequests();
      }
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(null);
    }
  };

  const respond = async (r: RideRequestDto, accept: boolean) => {
    setBusy(r.rideId);
    setError(null);
    try {
      if (accept) show(await api.acceptRequest(r.rideId));
      else await api.declineRequest(r.rideId);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setRequests((list) => list.filter((x) => x.rideId !== r.rideId));
      setBusy(null);
    }
  };

  if (ride === undefined || online === null) {
    return (
      <Screen>
        <ActivityIndicator color={colors.driver} />
      </Screen>
    );
  }
  if (finished) {
    return (
      <Screen>
        <FinishedRide ride={finished} onDone={dismissFinished} />
      </Screen>
    );
  }
  if (ride) {
    return (
      <Screen>
        <DriverTrip ride={ride} onChanged={show} onReload={() => void reload()} />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
        <Title>{t('driver.homeTitle')}</Title>
        <View style={[styles.status, { backgroundColor: online ? '#ECFDF5' : colors.surface }]}>
          <Text style={[styles.statusText, { color: online ? colors.driver : colors.muted }]}>
            {online ? t('driver.online') : t('driver.offline')}
          </Text>
        </View>
        <Button
          title={online ? t('driver.goOffline') : t('driver.goOnline')}
          variant={online ? 'secondary' : 'driver'}
          onPress={() => void toggle()}
          loading={busy === 'toggle'}
        />
        {!online ? <Body muted>{t('driver.locationNeeded')}</Body> : null}
        {online && foregroundOnly ? <Body muted>{t('driver.backgroundHint')}</Body> : null}
        <ErrorText>{error}</ErrorText>

        {online && requests.length === 0 ? <Body muted>{t('driver.waiting')}</Body> : null}
        {online
          ? requests.map((r) => {
              const money = formatFare(r.offerMinor, r.currency, r.currencyMinorUnit, i18n.language);
              return (
                <Card key={r.rideId} highlight={colors.driver}>
                  <Text style={styles.caption}>{t('driver.newRequest')}</Text>
                  <Text style={styles.fare}>{money}</Text>
                  <Body>{t('driver.toPickup', { distance: formatDistance(r.distanceToPickupM, i18n.language) })}</Body>
                  <Body muted>
                    {t('driver.trip', { distance: formatDistance(r.tripDistanceM, i18n.language), minutes: toMinutes(r.tripDurationS) })}
                  </Body>
                  <Row label={t('passenger.pickup')} value={r.pickup.address ?? '—'} />
                  <Row label={t('passenger.destination')} value={r.dropoff.address ?? '—'} />
                  <Button title={t('driver.accept', { fare: money })} variant="driver" onPress={() => void respond(r, true)} loading={busy === r.rideId} />
                  <Button title={t('driver.decline')} variant="secondary" onPress={() => void respond(r, false)} disabled={busy === r.rideId} />
                </Card>
              );
            })
          : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  status: { borderRadius: 12, padding: 14 },
  statusText: { fontSize: 18, fontWeight: '700' },
  caption: { color: colors.muted, fontSize: 13 },
  fare: { fontSize: 26, fontWeight: '700', color: colors.text },
});
