import { router } from 'expo-router';
import type { RideDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { distanceM, formatDistance, formatFare } from '../../lib/format';
import { rideEvents } from '../../lib/ride-events';
import { Body, Button, colors, ErrorText, Title } from '../ui';
import { Big, Card, LinkButton, Row } from './parts';
import { PassengerNegotiation } from './PassengerNegotiation';
import { PinCard } from '../safety/PinCard';
import { RatingCard } from '../safety/RatingCard';
import { ReportIncident } from '../safety/ReportIncident';
import { ShareTrip } from '../safety/ShareTrip';
import { SosPanel } from '../safety/SosPanel';
import { ChangeConfirmCard } from '../wallet/ChangeConfirmCard';
import { DriverChangeCard } from '../wallet/DriverChangeCard';
import { UseCreditsToggle } from '../wallet/UseCreditsToggle';

/** The passenger's live ride: searching → driver coming → arrived → on the way. */
export function PassengerRide({ ride, onChanged }: { ride: RideDto; onChanged: (r: RideDto) => void }) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const money = (m: number) => formatFare(m, ride.currency, ride.currencyMinorUnit, i18n.language);

  useEffect(() => {
    if (ride.status !== 'SEARCHING') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ride.status]);

  // The head start ended on the server: show the public search.
  useEffect(
    () =>
      rideEvents.subscribe('ride.phase_changed', (e) => {
        if (e.rideId === ride.id) void api.ride(ride.id).then(onChanged).catch(() => undefined);
      }),
    [ride.id, onChanged],
  );

  const skip = async () => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.skipPriority(ride.id));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.cancelRide(ride.id));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const driver = ride.driver;
  const name = driver?.firstName ?? t('modes.driver');
  const away = driver?.location ? formatDistance(distanceM(driver.location, ride.pickup), i18n.language) : null;
  const secondsLeft = ride.searchExpiresAt ? Math.max(0, Math.round((Date.parse(ride.searchExpiresAt) - now) / 1000)) : null;

  return (
    <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
      {ride.status === 'SEARCHING' ? (
        <>
          <Title>{t('passenger.searching')}</Title>
          <Body muted>{t('passenger.searchingHint', { fare: money(ride.offerMinor) })}</Body>
          {ride.dispatchPhase === 'PRIORITY_FAVORITES' ? (
            <Card highlight={colors.driver}>
              <Body>
                {t('trust.priorityNow', {
                  seconds: ride.priorityEndsAt ? Math.max(0, Math.round((Date.parse(ride.priorityEndsAt) - now) / 1000)) : 0,
                })}
              </Body>
              <Button title={t('trust.skipPriority')} variant="secondary" loading={busy} onPress={() => void skip()} />
            </Card>
          ) : null}
          {secondsLeft !== null ? <Text style={{ color: colors.muted, fontSize: 32, fontWeight: '700' }}>{secondsLeft}s</Text> : null}
          <PassengerNegotiation ride={ride} onChanged={onChanged} />
        </>
      ) : (
        <>
          <Title>
            {ride.status === 'IN_PROGRESS'
              ? t('passenger.onTrip')
              : ride.status === 'DRIVER_ARRIVED'
                ? t('passenger.driverArrived', { name })
                : t('passenger.driverComing', { name })}
          </Title>
          {driver?.vehicle ? (
            <Card highlight={colors.brand}>
              <Big>{driver.vehicle.plateNumber}</Big>
              <Body>
                {t('passenger.vehicle', { make: driver.vehicle.make, model: driver.vehicle.model, color: t(`onboarding.colors.${driver.vehicle.color}`) })}
              </Body>
              {away && ride.status === 'DRIVER_ASSIGNED' ? <Body muted>{t('passenger.driverDistance', { distance: away })}</Body> : null}
              {driver.phoneE164 ? <LinkButton title={t('passenger.call')} url={`tel:${driver.phoneE164}`} /> : null}
            </Card>
          ) : null}
          {ride.startPin ? <PinCard pin={ride.startPin} /> : null}
          <UseCreditsToggle ride={ride} onChanged={onChanged} />
          <ShareTrip rideId={ride.id} />
          <SosPanel rideId={ride.id} />
        </>
      )}
      <Card>
        <Row label={t('passenger.pickup')} value={ride.pickup.address ?? t('passenger.pickupCurrent')} />
        <Row label={t('passenger.destination')} value={ride.dropoff.address ?? '—'} />
        <Row
          label={ride.agreedFareMinor !== null ? t('negotiation.agreed') : t('passenger.yourOffer')}
          value={money(ride.agreedFareMinor ?? ride.offerMinor)}
        />
      </Card>
      <Body muted>{t('passenger.payCash')}</Body>
      {ride.status !== 'IN_PROGRESS' ? (
        <Button title={t('passenger.cancelRide')} variant="secondary" onPress={() => void cancel()} loading={busy} />
      ) : null}
      <ErrorText>{error}</ErrorText>
    </ScrollView>
  );
}

/** What happened to a ride that just ended. */
export function FinishedRide({ ride, onDone }: { ride: RideDto; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await api.saveFavorite(ride.id);
      setSaved(true);
    } catch (e) {
      setSaveError(errorMessage(t, e));
    } finally {
      setSaving(false);
    }
  };
  const money = (m: number) => formatFare(m, ride.currency, ride.currencyMinorUnit, i18n.language);
  const driverView = ride.viewer === 'DRIVER';
  const [change, setChange] = useState(ride.change);
  useEffect(() => rideEvents.subscribe('wallet.change.updated', (c) => (c.rideId === ride.id ? setChange(c) : undefined)), [ride.id]);
  // With credits applied the cash part is smaller than the agreed fare.
  const cash = ride.cashPayableMinor ?? ride.agreedFareMinor ?? ride.offerMinor;
  return (
    <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
      {ride.status === 'COMPLETED' ? (
        <>
          <Title>{driverView ? t('driver.tripDone') : t('passenger.completed')}</Title>
          <Card highlight={driverView ? colors.driver : colors.brand}>
            <Big>
              {driverView ? t('driver.collect', { fare: money(cash) }) : t('passenger.payAmount', { fare: money(cash) })}
            </Big>
            {ride.promo?.status === 'APPLIED' && ride.promo.discountMinor ? (
              <Body muted>{t('promo.discount', { amount: money(ride.promo.discountMinor) })}</Body>
            ) : null}
            {ride.creditsAppliedMinor ? <Body muted>{t('wallet.creditsUsed', { amount: money(ride.creditsAppliedMinor) })}</Body> : null}
          </Card>
          {driverView ? <DriverChangeCard ride={ride} /> : change ? <ChangeConfirmCard change={change} onResolved={setChange} /> : null}
          {!driverView && ride.driver ? (
            <Card>
              <Body>{saved ? t('trust.saved', { name: ride.driver.firstName ?? '' }) : t('trust.saveHint')}</Body>
              {!saved ? (
                <Button
                  title={t('trust.saveDriver', { name: ride.driver.firstName ?? t('modes.driver') })}
                  variant="secondary"
                  loading={saving}
                  onPress={() => void save()}
                />
              ) : null}
              <ErrorText>{saveError}</ErrorText>
            </Card>
          ) : null}
          <RatingCard ride={ride} />
          <ReportIncident rideId={ride.id} />
          <Button
            variant="secondary"
            title={t('support.aboutTrip')}
            onPress={() => router.push({ pathname: driverView ? '/driver/help' : '/passenger/help', params: { rideId: ride.id } })}
          />
        </>
      ) : ride.status === 'NO_DRIVERS_FOUND' ? (
        <>
          <Title>{t('passenger.noDrivers')}</Title>
          <Body muted>{t('passenger.noDriversHint')}</Body>
        </>
      ) : (
        <Title>{t('passenger.cancelled')}</Title>
      )}
      <Button
        title={ride.status === 'NO_DRIVERS_FOUND' ? t('passenger.tryAgain') : t('passenger.done')}
        variant={driverView ? 'driver' : 'primary'}
        onPress={onDone}
      />
    </ScrollView>
  );
}
