import type { RideDto, RideOfferDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatDistance, formatFare } from '../../lib/format';
import { rideEvents } from '../../lib/ride-events';
import { Body, Button, colors, ErrorText } from '../ui';
import { Card, Stepper } from './parts';

/**
 * While searching: raise the offer, and pick from drivers' counter-offers.
 * Counter-offers arrive over the socket; the list is also re-read on mount so nothing is
 * missed after a reconnect. Each one counts down and disappears when it expires.
 */
export function PassengerNegotiation({ ride, onChanged }: { ride: RideDto; onChanged: (r: RideDto) => void }) {
  const { t, i18n } = useTranslation();
  const money = (m: number) => formatFare(m, ride.currency, ride.currencyMinorUnit, i18n.language);
  const step = ride.roundingIncrementMinor;
  const canRaise = ride.offerMinor + step <= ride.maximumOfferMinor;
  const [raiseTo, setRaiseTo] = useState(Math.min(ride.offerMinor + step, ride.maximumOfferMinor));
  const [offers, setOffers] = useState<RideOfferDto[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => setRaiseTo(Math.min(ride.offerMinor + step, ride.maximumOfferMinor)), [ride.offerMinor, ride.maximumOfferMinor, step]);

  const reload = useCallback(async () => {
    try {
      setOffers(await api.rideOffers(ride.id));
    } catch {
      // The socket keeps the list fresh; a failed refresh is not worth an error on screen.
    }
  }, [ride.id]);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const offCountered = rideEvents.subscribe('ride.offer.countered', (o) => {
      if (o.rideId !== ride.id) return;
      setOffers((list) => [...list.filter((x) => x.id !== o.id), o].sort((a, b) => a.amountMinor - b.amountMinor));
    });
    const offClosed = rideEvents.subscribe('ride.offer.closed', (e) => {
      if (e.rideId === ride.id) setOffers((list) => list.filter((x) => x.id !== e.offerId));
    });
    return () => {
      clearInterval(timer);
      offCountered();
      offClosed();
    };
  }, [ride.id, reload]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(t, e));
      void reload();
    } finally {
      setBusy(null);
    }
  };

  const open = offers.filter((o) => Date.parse(o.expiresAt) > now);

  return (
    <View style={{ gap: 16 }}>
      {open.length > 0 ? <Text style={styles.section}>{t('negotiation.offersTitle')}</Text> : null}
      {open.map((o) => {
        const secs = Math.max(0, Math.round((Date.parse(o.expiresAt) - now) / 1000));
        return (
          <Card key={o.id} highlight={colors.brand}>
            <View style={styles.offerHead}>
              <Text style={styles.driver}>
                {o.driver.isFavorite ? '★ ' : ''}
                {o.driver.firstName ?? t('modes.driver')}
              </Text>
              <Text style={styles.amount}>{money(o.amountMinor)}</Text>
            </View>
            {o.driver.isFavorite ? <Body muted>{t('trust.yourTrustedDriver')}</Body> : null}
            {o.driver.vehicle ? (
              <Body muted>
                {t('passenger.vehicle', {
                  make: o.driver.vehicle.make,
                  model: o.driver.vehicle.model,
                  color: t(`onboarding.colors.${o.driver.vehicle.color}`),
                })}
              </Body>
            ) : null}
            <Body muted>
              {o.distanceToPickupM !== null
                ? t('negotiation.awayAndTime', { distance: formatDistance(o.distanceToPickupM, i18n.language), seconds: secs })
                : t('negotiation.expiresIn', { seconds: secs })}
            </Body>
            <View style={styles.actions}>
              <View style={{ flex: 1 }}>
                <Button
                  title={t('negotiation.decline')}
                  variant="secondary"
                  loading={busy === `d${o.id}`}
                  disabled={busy !== null}
                  onPress={() => void run(`d${o.id}`, async () => {
                    await api.declineOffer(ride.id, o.id);
                    setOffers((list) => list.filter((x) => x.id !== o.id));
                  })}
                />
              </View>
              <View style={{ flex: 2 }}>
                <Button
                  title={t('negotiation.accept', { fare: money(o.amountMinor) })}
                  loading={busy === `a${o.id}`}
                  disabled={busy !== null}
                  onPress={() => void run(`a${o.id}`, async () => onChanged(await api.acceptOffer(ride.id, o.id)))}
                />
              </View>
            </View>
          </Card>
        );
      })}

      {canRaise ? (
        <Card>
          <Text style={styles.caption}>{t('negotiation.raiseTitle')}</Text>
          <Stepper
            value={raiseTo}
            min={ride.offerMinor + step}
            max={ride.maximumOfferMinor}
            step={step}
            format={money}
            onChange={setRaiseTo}
            lowerLabel={t('passenger.lower')}
            raiseLabel={t('passenger.raise')}
          />
          <Body muted>{t('negotiation.raiseHint')}</Body>
          <Button
            title={t('negotiation.raiseTo', { fare: money(raiseTo) })}
            variant="secondary"
            loading={busy === 'raise'}
            disabled={busy !== null}
            onPress={() => void run('raise', async () => onChanged(await api.raiseOffer(ride.id, raiseTo)))}
          />
        </Card>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 18, fontWeight: '700', color: colors.text },
  caption: { color: colors.muted, fontSize: 13 },
  offerHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  driver: { fontSize: 17, fontWeight: '700', color: colors.text },
  amount: { fontSize: 22, fontWeight: '700', color: colors.brand },
  actions: { flexDirection: 'row', gap: 8 },
});
