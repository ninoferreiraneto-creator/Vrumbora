import type { RideRequestDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DriverTrip } from '../../components/rides/DriverTrip';
import { FinishedRide } from '../../components/rides/PassengerRide';
import { RequestCard } from '../../components/rides/RequestCard';
import { Body, Button, colors, ErrorText, Screen, Title } from '../../components/ui';
import { api } from '../../lib/api';
import { currentPosition, startTracking, stopTracking } from '../../lib/driver-location';
import { errorMessage } from '../../lib/errors';
import { rideEvents } from '../../lib/ride-events';
import { useActiveRide } from '../../lib/use-active-ride';

/** Driver home: go online, see nearby requests, run the trip. */
export default function DriverHome() {
  const { t } = useTranslation();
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
    // The passenger raised: show the new price.
    const offUpdated = rideEvents.subscribe('ride.request.updated', ({ rideId, offerMinor }) =>
      setRequests((list) => list.map((x) => (x.rideId === rideId ? { ...x, offerMinor } : x))),
    );
    // Our counter-offer was declined, superseded or expired.
    const offClosed = rideEvents.subscribe('ride.offer.closed', ({ rideId, offerId, status }) =>
      setRequests((list) =>
        list.map((x) =>
          x.rideId === rideId && x.myCounter?.id === offerId ? { ...x, myCounter: { ...x.myCounter, status } } : x,
        ),
      ),
    );
    return () => {
      offNew();
      offGone();
      offUpdated();
      offClosed();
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

  const counter = async (r: RideRequestDto, amountMinor: number) => {
    setBusy(r.rideId);
    setError(null);
    try {
      const updated = await api.counterRequest(r.rideId, amountMinor);
      setRequests((list) => list.map((x) => (x.rideId === r.rideId ? updated : x)));
    } catch (e) {
      setError(errorMessage(t, e));
      await loadRequests();
    } finally {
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
          ? requests.map((r) => (
              <RequestCard
                key={r.rideId}
                request={r}
                busy={busy === r.rideId}
                onAccept={() => void respond(r, true)}
                onDecline={() => void respond(r, false)}
                onCounter={(amount) => void counter(r, amount)}
              />
            ))
          : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  status: { borderRadius: 12, padding: 14 },
  statusText: { fontSize: 18, fontWeight: '700' },
});
