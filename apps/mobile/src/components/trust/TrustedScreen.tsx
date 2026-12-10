import type {
  FavoriteDriverDto,
  FavoriteShareDto,
  Relationship,
  TrustedCircleResponse,
} from '@vrumbora/contracts';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { rideEvents } from '../../lib/ride-events';
import { Card } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field, Screen, Title } from '../ui';

const RELATIONSHIPS: Relationship[] = ['FAMILY', 'FRIEND', 'OTHER'];

/**
 * The passenger's trust network in one place: trusted drivers (with recommendations from
 * the circle) and the trusted circle itself (with invitations from other people).
 */
export function TrustedScreen() {
  const { t } = useTranslation();
  const [favorites, setFavorites] = useState<FavoriteDriverDto[]>([]);
  const [shares, setShares] = useState<FavoriteShareDto[]>([]);
  const [circle, setCircle] = useState<TrustedCircleResponse>({ contacts: [], invitations: [] });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [f, s, c] = await Promise.all([api.favorites(), api.favoriteShares(), api.trustedCircle()]);
      setFavorites(f);
      setShares(s);
      setCircle(c);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    const a = rideEvents.subscribe('favorite.share_received', () => void load());
    const b = rideEvents.subscribe('trusted_contact.invited', () => void load());
    return () => {
      a();
      b();
    };
  }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(null);
    }
  };

  const shareTargets = circle.contacts.filter((c) => c.status === 'ACCEPTED' && c.canReceiveFavoriteShares);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 16, paddingBottom: 32 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}>
        <Title>{t('trust.title')}</Title>
        <ErrorText>{error}</ErrorText>

        {/* ---- Invitations and recommendations waiting for an answer ---- */}
        {circle.invitations.map((i) => (
          <Card key={i.id} highlight={colors.brand}>
            <Body>{t('trust.invitation', { name: i.ownerName, relationship: t(`trust.relationships.${i.relationship}`) })}</Body>
            <Body muted>{t('trust.invitationHint')}</Body>
            <Row2
              left={<Button title={t('trust.decline')} variant="secondary" disabled={busy !== null} onPress={() => void run(`i${i.id}`, () => api.respondInvitation(i.id, false))} />}
              right={<Button title={t('trust.accept')} loading={busy === `i${i.id}`} disabled={busy !== null} onPress={() => void run(`i${i.id}`, () => api.respondInvitation(i.id, true))} />}
            />
          </Card>
        ))}
        {shares.map((s) => (
          <Card key={s.id} highlight={colors.brand}>
            <Body>{t('trust.recommendation', { name: s.fromName, driver: s.driver.firstName ?? t('modes.driver') })}</Body>
            {s.driver.vehicle ? <Body muted>{`${s.driver.vehicle.make} ${s.driver.vehicle.model} · ${t(`onboarding.colors.${s.driver.vehicle.color}`)}`}</Body> : null}
            <Row2
              left={<Button title={t('trust.decline')} variant="secondary" disabled={busy !== null} onPress={() => void run(`s${s.id}`, () => api.respondShare(s.id, false))} />}
              right={<Button title={t('trust.addDriver')} loading={busy === `s${s.id}`} disabled={busy !== null} onPress={() => void run(`s${s.id}`, () => api.respondShare(s.id, true))} />}
            />
          </Card>
        ))}

        {/* ---- Trusted drivers ---- */}
        <Text style={styles.section}>{t('trust.driversTitle')}</Text>
        <Body muted>{t('trust.driversHint')}</Body>
        {favorites.length === 0 ? <Body muted>{t('trust.noDrivers')}</Body> : null}
        {favorites.map((f) => (
          <Card key={f.id}>
            <View style={styles.head}>
              <View style={[styles.dot, { backgroundColor: f.paused ? colors.border : f.online ? colors.driver : colors.muted }]} />
              <Text style={styles.name}>{f.nickname ?? f.firstName ?? t('modes.driver')}</Text>
              <Text style={styles.state}>{f.paused ? t('trust.paused') : f.online ? t('trust.online') : t('trust.offline')}</Text>
            </View>
            {f.vehicle ? <Body muted>{`${f.vehicle.make} ${f.vehicle.model} · ${t(`onboarding.colors.${f.vehicle.color}`)}`}</Body> : null}
            {f.sharedByName ? <Body muted>{t('trust.recommendedBy', { name: f.sharedByName })}</Body> : null}
            {sharing === f.id ? (
              <View style={{ gap: 8 }}>
                {shareTargets.length === 0 ? <Body muted>{t('trust.noShareTargets')}</Body> : null}
                {shareTargets.map((c) => (
                  <Button
                    key={c.id}
                    title={t('trust.shareWith', { name: c.displayName })}
                    variant="secondary"
                    loading={busy === `sh${f.id}${c.id}`}
                    disabled={busy !== null}
                    onPress={() =>
                      void run(`sh${f.id}${c.id}`, async () => {
                        await api.shareFavorite(f.id, c.id);
                        setSharing(null);
                      })
                    }
                  />
                ))}
              </View>
            ) : (
              <Row2
                left={<Button title={t('trust.remove')} variant="secondary" disabled={busy !== null} onPress={() => void run(`r${f.id}`, () => api.removeFavorite(f.id))} />}
                right={<Button title={t('trust.recommend')} variant="secondary" disabled={busy !== null} onPress={() => setSharing(f.id)} />}
              />
            )}
          </Card>
        ))}

        {/* ---- Trusted circle ---- */}
        <Text style={styles.section}>{t('trust.circleTitle')}</Text>
        <Body muted>{t('trust.circleHint')}</Body>
        {circle.contacts.map((c) => (
          <Card key={c.id}>
            <View style={styles.head}>
              <Text style={styles.name}>{c.displayName}</Text>
              <Text style={styles.state}>{t(`trust.contactStatus.${c.status}`)}</Text>
            </View>
            <Body muted>{`${t(`trust.relationships.${c.relationship}`)} · ${c.phoneE164}`}</Body>
            <Toggle
              label={t('trust.sos')}
              value={c.canReceiveSos}
              onChange={(v) => void run(`c${c.id}`, () => api.updateTrustedContact(c.id, { canReceiveSos: v }))}
            />
            <Toggle
              label={t('trust.tripShares')}
              value={c.canReceiveTripShares}
              onChange={(v) => void run(`c${c.id}`, () => api.updateTrustedContact(c.id, { canReceiveTripShares: v }))}
            />
            <Toggle
              label={t('trust.favoriteShares')}
              value={c.canReceiveFavoriteShares}
              onChange={(v) => void run(`c${c.id}`, () => api.updateTrustedContact(c.id, { canReceiveFavoriteShares: v }))}
            />
            <Button title={t('trust.remove')} variant="secondary" disabled={busy !== null} onPress={() => void run(`d${c.id}`, () => api.removeTrustedContact(c.id))} />
          </Card>
        ))}
        {adding ? (
          <AddContact
            onCancel={() => setAdding(false)}
            onSaved={() => {
              setAdding(false);
              void load();
            }}
          />
        ) : (
          <Button title={t('trust.addContact')} onPress={() => setAdding(true)} />
        )}
      </ScrollView>
    </Screen>
  );
}

function AddContact({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('+');
  const [relationship, setRelationship] = useState<Relationship>('FAMILY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.addTrustedContact({
        displayName: name,
        phone,
        relationship,
        canReceiveSos: true,
        canReceiveTripShares: true,
        canReceiveFavoriteShares: true,
      });
      onSaved();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Field label={t('trust.contactName')} value={name} onChangeText={setName} maxLength={60} />
      <Field label={t('trust.contactPhone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" />
      <View style={styles.chips}>
        {RELATIONSHIPS.map((r) => (
          <Pressable
            key={r}
            accessibilityRole="radio"
            accessibilityState={{ selected: relationship === r }}
            onPress={() => setRelationship(r)}
            style={[styles.chip, relationship === r && styles.chipOn]}
          >
            <Text style={[styles.chipText, relationship === r && { color: '#FFFFFF' }]}>{t(`trust.relationships.${r}`)}</Text>
          </Pressable>
        ))}
      </View>
      <Body muted>{t('trust.addHint')}</Body>
      <ErrorText>{error}</ErrorText>
      <Row2
        left={<Button title={t('common.cancel')} variant="secondary" onPress={onCancel} />}
        right={<Button title={t('trust.save')} loading={busy} disabled={!name.trim() || phone.length < 8} onPress={() => void save()} />}
      />
    </Card>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.toggle}>
      <Text style={styles.toggleText}>{label}</Text>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

function Row2({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}>{left}</View>
      <View style={{ flex: 1 }}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  name: { fontSize: 17, fontWeight: '700', color: colors.text, flex: 1 },
  state: { fontSize: 13, color: colors.muted },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleText: { fontSize: 15, color: colors.text, flex: 1 },
  chips: { flexDirection: 'row', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text, fontWeight: '600' },
});
