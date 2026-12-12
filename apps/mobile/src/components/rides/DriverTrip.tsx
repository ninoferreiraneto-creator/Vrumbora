import type { RideDto } from '@vrumbora/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView } from 'react-native';
import { api, ApiError } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare } from '../../lib/format';
import { SosPanel } from '../safety/SosPanel';
import { Body, Button, colors, ErrorText, Field, Title } from '../ui';
import { Big, Card, LinkButton, navigationUrl, Row } from './parts';

/** The driver's current trip: one obvious next step at a time. */
export function DriverTrip({ ride, onChanged, onReload }: { ride: RideDto; onChanged: (r: RideDto) => void; onReload: () => void }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const money = (m: number) => formatFare(m, ride.currency, ride.currencyMinorUnit, i18n.language);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(t, e));
      if (e instanceof ApiError && e.code === 'INVALID_RIDE_TRANSITION') onReload();
    } finally {
      setBusy(false);
    }
  };

  const step = (s: 'arrived' | 'start' | 'complete') =>
    run(async () => onChanged(await api.driverRideStep(ride.id, s, s === 'start' && ride.pinRequired ? pin : undefined)));
  const cancel = () =>
    Alert.alert(t('driver.cancelTrip'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('driver.cancelTrip'),
        style: 'destructive',
        onPress: () =>
          void run(async () => {
            await api.driverCancelRide(ride.id);
            onReload();
          }),
      },
    ]);

  const toPickup = ride.status !== 'IN_PROGRESS';
  const target = toPickup ? ride.pickup : ride.dropoff;
  return (
    <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
      <Title>{toPickup ? t('driver.goToPickup') : t('passenger.onTrip')}</Title>
      <Card highlight={colors.driver}>
        <Big>{money(ride.agreedFareMinor ?? ride.offerMinor)}</Big>
        {ride.passenger?.firstName ? <Body>{t('driver.passengerName', { name: ride.passenger.firstName })}</Body> : null}
        {ride.passenger?.phoneE164 ? <LinkButton title={t('passenger.call')} url={`tel:${ride.passenger.phoneE164}`} /> : null}
      </Card>
      <Card>
        <Row label={t('passenger.pickup')} value={ride.pickup.address ?? '—'} />
        <Row label={t('passenger.destination')} value={ride.dropoff.address ?? '—'} />
        <LinkButton title={t('driver.navigate')} url={navigationUrl(target)} />
      </Card>
      {ride.status === 'DRIVER_ASSIGNED' ? <Button title={t('driver.arrived')} variant="driver" onPress={() => void step('arrived')} loading={busy} /> : null}
      {ride.status === 'DRIVER_ARRIVED' && ride.pinRequired ? (
        <Field
          label={t('safety.enterPin')}
          value={pin}
          onChangeText={(v) => setPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
          keyboardType="number-pad"
          maxLength={4}
          textContentType="oneTimeCode"
          style={{ fontSize: 28, letterSpacing: 10, textAlign: 'center' }}
        />
      ) : null}
      {ride.status === 'DRIVER_ARRIVED' ? (
        <Button
          title={t('driver.startTrip')}
          variant="driver"
          onPress={() => void step('start')}
          loading={busy}
          disabled={ride.pinRequired && pin.length !== 4}
        />
      ) : null}
      {ride.status === 'IN_PROGRESS' ? <Button title={t('driver.completeTrip')} variant="driver" onPress={() => void step('complete')} loading={busy} /> : null}
      {toPickup ? <Button title={t('driver.cancelTrip')} variant="secondary" onPress={cancel} disabled={busy} /> : null}
      <ErrorText>{error}</ErrorText>
      <SosPanel rideId={ride.id} />
    </ScrollView>
  );
}
