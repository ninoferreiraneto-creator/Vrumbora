import type { FareQuoteResponse, RideDto } from '@vrumbora/contracts';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, ApiError } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatDistance, formatFare, toMinutes } from '../../lib/format';
import { localized } from '../../lib/use-driver-application';
import { Body, Button, colors, ErrorText, Field, Title } from '../ui';
import { Card } from './parts';

interface Place {
  lat: number;
  lng: number;
  address: string;
}

function label(a: Location.LocationGeocodedAddress | undefined, fallback: string): string {
  if (!a) return fallback;
  const parts = [a.name, a.street, a.district, a.city].filter((x): x is string => !!x && x.trim() !== '');
  return [...new Set(parts)].join(', ') || fallback;
}

/**
 * Passenger booking: pickup = where you are, destination by search (the phone's own
 * geocoder, so no map key is needed), then categories with server-computed fares and
 * the passenger's own offer within the allowed range.
 */
export function BookingFlow({ onRequested }: { onRequested: (ride: RideDto) => void }) {
  const { t, i18n } = useTranslation();
  const [pickup, setPickup] = useState<Place | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [quote, setQuote] = useState<FareQuoteResponse | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [offer, setOffer] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setLocError(t('passenger.locationDenied'));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const [addr] = await Location.reverseGeocodeAsync(pos.coords).catch(() => []);
      setPickup({ lat: pos.coords.latitude, lng: pos.coords.longitude, address: label(addr, t('passenger.pickupCurrent')) });
    })().catch(() => setLocError(t('passenger.locationDenied')));
  }, [t]);

  const search = async () => {
    setError(null);
    setBusy(true);
    try {
      const found = (await Location.geocodeAsync(query.trim())).slice(0, 4);
      const places = await Promise.all(
        found.map(async (f) => {
          const [addr] = await Location.reverseGeocodeAsync(f).catch(() => []);
          return { lat: f.latitude, lng: f.longitude, address: label(addr, query.trim()) };
        }),
      );
      setResults(places);
    } catch {
      setResults([]);
    } finally {
      setBusy(false);
    }
  };

  const fetchQuote = useCallback(
    async (to: Place, keepCategory?: string | null) => {
      if (!pickup) return;
      setBusy(true);
      setError(null);
      try {
        const q = await api.quote({ pickup, dropoff: to });
        setQuote(q);
        const chosen = q.quotes.find((x) => x.vehicleCategoryId === keepCategory) ?? q.quotes[0]!;
        setSelected(chosen.vehicleCategoryId);
        setOffer(chosen.suggestedMinor);
      } catch (e) {
        setError(errorMessage(t, e));
      } finally {
        setBusy(false);
      }
    },
    [pickup, t],
  );

  const choose = (p: Place) => {
    setDestination(p);
    setResults(null);
    void fetchQuote(p);
  };

  const current = quote?.quotes.find((q) => q.vehicleCategoryId === selected) ?? null;
  const money = (minor: number) => (quote ? formatFare(minor, quote.currency, quote.currencyMinorUnit, i18n.language) : '');

  const request = async () => {
    if (!current || !destination) return;
    setBusy(true);
    setError(null);
    try {
      onRequested(await api.requestRide({ quoteId: current.quoteId, offerMinor: offer, paymentMethod: 'CASH' }));
    } catch (e) {
      // Quotes live 5 minutes: get fresh prices and let the passenger confirm again.
      if (e instanceof ApiError && e.code === 'QUOTE_EXPIRED') await fetchQuote(destination, selected);
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
      <Title>{t('passenger.homeTitle')}</Title>
      <Card>
        <Text style={styles.caption}>{t('passenger.pickup')}</Text>
        <Body>{pickup?.address ?? locError ?? t('passenger.locating')}</Body>
      </Card>

      {!destination || !quote ? (
        <>
          <Field
            label={t('passenger.destination')}
            placeholder={t('passenger.destinationPlaceholder')}
            value={query}
            onChangeText={setQuery}
            returnKeyType="search"
            onSubmitEditing={() => void search()}
          />
          <Button title={t('passenger.search')} onPress={() => void search()} loading={busy} disabled={!pickup || query.trim().length < 3} />
          {results?.length === 0 ? <Body muted>{t('passenger.noResults')}</Body> : null}
          {results?.map((p) => (
            <Pressable key={`${p.lat},${p.lng}`} onPress={() => choose(p)} accessibilityRole="button" style={styles.result}>
              <Text style={styles.resultText}>{p.address}</Text>
            </Pressable>
          ))}
        </>
      ) : (
        <>
          <Card>
            <Text style={styles.caption}>{t('passenger.destination')}</Text>
            <Body>{destination.address}</Body>
            <Body muted>
              {t('passenger.tripSummary', { distance: formatDistance(quote.distanceM, i18n.language), minutes: toMinutes(quote.durationS) })}
            </Body>
            <Pressable onPress={() => { setDestination(null); setQuote(null); }} accessibilityRole="button">
              <Text style={styles.linkText}>{t('passenger.changeTrip')}</Text>
            </Pressable>
          </Card>

          <Text style={styles.section}>{t('passenger.chooseRide')}</Text>
          {quote.quotes.map((q) => {
            const active = q.vehicleCategoryId === selected;
            return (
              <Pressable
                key={q.vehicleCategoryId}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  setSelected(q.vehicleCategoryId);
                  setOffer(q.suggestedMinor);
                }}
                style={[styles.option, active && styles.optionActive]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.optionTitle}>{localized(q.categoryName, i18n.language)}</Text>
                  <Text style={styles.caption}>{t('passenger.seats', { count: q.seats })}</Text>
                </View>
                <Text style={styles.optionPrice}>{money(q.suggestedMinor)}</Text>
              </Pressable>
            );
          })}

          {current ? (
            <Card>
              <Text style={styles.caption}>{t('passenger.yourOffer')}</Text>
              <View style={styles.stepper}>
                <Button
                  title={t('passenger.lower')}
                  variant="secondary"
                  disabled={offer - current.roundingIncrementMinor < current.minimumFloorMinor}
                  onPress={() => setOffer((o) => o - current.roundingIncrementMinor)}
                />
                <Text style={styles.offer} accessibilityLiveRegion="polite">
                  {money(offer)}
                </Text>
                <Button
                  title={t('passenger.raise')}
                  variant="secondary"
                  disabled={offer + current.roundingIncrementMinor > current.maximumOfferMinor}
                  onPress={() => setOffer((o) => o + current.roundingIncrementMinor)}
                />
              </View>
              <Body muted>
                {t('passenger.offerHint', {
                  fare: money(current.suggestedMinor),
                  min: money(current.minimumFloorMinor),
                  max: money(current.maximumOfferMinor),
                })}
              </Body>
            </Card>
          ) : null}
          <Body muted>{t('passenger.payCash')}</Body>
          <Button title={t('passenger.request', { fare: money(offer) })} onPress={() => void request()} loading={busy} disabled={!current} />
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  caption: { color: colors.muted, fontSize: 13 },
  section: { fontSize: 18, fontWeight: '700', color: colors.text },
  result: { padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
  resultText: { fontSize: 15, color: colors.text },
  linkText: { color: colors.brand, fontWeight: '600', marginTop: 4 },
  option: { flexDirection: 'row', alignItems: 'center', padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
  optionActive: { borderColor: colors.brand, borderWidth: 2, backgroundColor: '#F0F5FF' },
  optionTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  optionPrice: { fontSize: 16, fontWeight: '700', color: colors.text },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  offer: { fontSize: 22, fontWeight: '700', color: colors.text },
});
