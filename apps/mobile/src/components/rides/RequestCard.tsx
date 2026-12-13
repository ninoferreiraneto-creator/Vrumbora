import type { RideRequestDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';
import { formatDistance, formatFare, toMinutes } from '../../lib/format';
import { Body, Button, colors } from '../ui';
import { Card, Row, Stepper } from './parts';

/**
 * A ride request on the driver's screen: accept the passenger's price, decline, or propose
 * a higher one (when the city allows counter-offers and the driver has some left).
 */
export function RequestCard({
  request: r,
  busy,
  onAccept,
  onDecline,
  onCounter,
}: {
  request: RideRequestDto;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onCounter: (amountMinor: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const money = (m: number) => formatFare(m, r.currency, r.currencyMinorUnit, i18n.language);
  const step = r.roundingIncrementMinor;
  const minCounter = r.offerMinor + step;
  const [composing, setComposing] = useState(false);
  const [amount, setAmount] = useState(minCounter);
  const [now, setNow] = useState(Date.now());

  useEffect(() => setAmount((a) => Math.min(Math.max(a, minCounter), r.maximumOfferMinor)), [minCounter, r.maximumOfferMinor]);

  const counter = r.myCounter;
  const waiting = counter?.status === 'ACTIVE' && Date.parse(counter.expiresAt) > now;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  const canCounter = r.countersLeft > 0 && !waiting && minCounter <= r.maximumOfferMinor;
  const secs = counter ? Math.max(0, Math.round((Date.parse(counter.expiresAt) - now) / 1000)) : 0;
  const counterNote =
    counter && !waiting
      ? counter.status === 'DECLINED'
        ? t('negotiation.counterDeclined')
        : counter.status === 'SUPERSEDED'
          ? t('negotiation.counterSuperseded')
          : t('negotiation.counterExpired')
      : null;

  return (
    <Card highlight={colors.driver}>
      <Text style={styles.caption}>{r.isFavorite ? `★ ${t('trust.trustedPassenger')}` : t('driver.newRequest')}</Text>
      <Text style={styles.fare}>{money(r.offerMinor)}</Text>
      <Body>{t('driver.toPickup', { distance: formatDistance(r.distanceToPickupM, i18n.language) })}</Body>
      <Body muted>{t('driver.trip', { distance: formatDistance(r.tripDistanceM, i18n.language), minutes: toMinutes(r.tripDurationS) })}</Body>
      <Row label={t('passenger.pickup')} value={r.pickup.address ?? '—'} />
      <Row label={t('passenger.destination')} value={r.dropoff.address ?? '—'} />

      {waiting && counter ? (
        <Body>{t('negotiation.waitingPassenger', { fare: money(counter.amountMinor), seconds: secs })}</Body>
      ) : null}
      {counterNote ? <Body muted>{counterNote}</Body> : null}

      <Button title={t('driver.accept', { fare: money(r.offerMinor) })} variant="driver" onPress={onAccept} loading={busy} />

      {composing && canCounter ? (
        <>
          <Stepper
            value={amount}
            min={minCounter}
            max={r.maximumOfferMinor}
            step={step}
            format={money}
            onChange={setAmount}
            lowerLabel={t('passenger.lower')}
            raiseLabel={t('passenger.raise')}
            variant="driver"
          />
          <Button
            title={t('negotiation.sendCounter', { fare: money(amount) })}
            variant="secondary"
            disabled={busy}
            onPress={() => {
              setComposing(false);
              onCounter(amount);
            }}
          />
        </>
      ) : canCounter ? (
        <Button title={t('negotiation.proposePrice')} variant="secondary" disabled={busy} onPress={() => setComposing(true)} />
      ) : null}

      <Button title={t('driver.decline')} variant="secondary" onPress={onDecline} disabled={busy} />
    </Card>
  );
}

const styles = StyleSheet.create({
  caption: { color: colors.muted, fontSize: 13 },
  fare: { fontSize: 26, fontWeight: '700', color: colors.text },
});
