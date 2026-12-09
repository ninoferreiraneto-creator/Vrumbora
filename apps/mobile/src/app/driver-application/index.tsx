import type { DriverApplicationDto, RequirementDto, ServedCityDto } from '@vrumbora/contracts';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, ErrorText, Field, colors } from '../../components/ui';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { localized, useDriverApplication } from '../../lib/use-driver-application';
import { useMe, useSession } from '../../session/SessionProvider';

/** Checklist of the driver application: city → vehicle → documents → submit. */
export default function DriverApplicationScreen() {
  const { state, setApp } = useDriverApplication();
  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        {state.status === 'loading' && <ActivityIndicator />}
        {state.status === 'none' && <StartApplication onStarted={setApp} />}
        {state.status === 'error' && <LoadError error={state.error} />}
        {state.status === 'ready' && <Checklist app={state.app} onChange={setApp} />}
      </ScrollView>
    </SafeAreaView>
  );
}

function LoadError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return <ErrorText>{errorMessage(t, error)}</ErrorText>;
}

function StartApplication({ onStarted }: { onStarted: (app: DriverApplicationDto) => void }) {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const { refreshMe } = useSession();
  const [cities, setCities] = useState<ServedCityDto[] | null>(null);
  const [cityId, setCityId] = useState<string | null>(null);
  const [firstName, setFirstName] = useState(me.firstName ?? '');
  const [lastName, setLastName] = useState(me.lastName ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.servedCities().then(
      (list) => {
        setCities(list);
        if (list.length === 1) setCityId(list[0]!.id);
      },
      (e: unknown) => setError(errorMessage(t, e)),
    );
  }, [t]);

  const start = async () => {
    if (!cityId) return;
    setBusy(true);
    setError('');
    try {
      if (firstName.trim() !== (me.firstName ?? '') || lastName.trim() !== (me.lastName ?? '')) {
        await api.updateProfile({ firstName: firstName.trim(), lastName: lastName.trim() });
        await refreshMe();
      }
      onStarted(await api.startDriverApplication(cityId));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 16 }}>
      <Body>{t('onboarding.intro')}</Body>
      <Text style={styles.section}>{t('onboarding.legalName')}</Text>
      <Field label={t('onboarding.firstName')} value={firstName} onChangeText={setFirstName} autoComplete="given-name" />
      <Field label={t('onboarding.lastName')} value={lastName} onChangeText={setLastName} autoComplete="family-name" />
      <Text style={styles.section}>{t('onboarding.chooseCity')}</Text>
      {cities === null && !error ? <ActivityIndicator /> : null}
      {cities?.map((c) => (
        <Pressable
          key={c.id}
          accessibilityRole="radio"
          accessibilityState={{ selected: cityId === c.id }}
          onPress={() => setCityId(c.id)}
          style={[styles.row, cityId === c.id && styles.rowSelected]}
        >
          <Text style={styles.rowTitle}>{localized(c.name, i18n.language)}</Text>
          <Text style={styles.muted}>{c.countryIso2}</Text>
        </Pressable>
      ))}
      <ErrorText>{error}</ErrorText>
      <Button
        variant="driver"
        title={t('onboarding.start')}
        onPress={start}
        loading={busy}
        disabled={!cityId || !firstName.trim() || !lastName.trim()}
      />
    </View>
  );
}

function docStatusKey(r: RequirementDto): string {
  const s = r.document?.status;
  if (r.satisfied && s) return s;
  if (s === 'REJECTED' || s === 'EXPIRED') return s;
  return 'MISSING';
}

function daysUntil(isoDate: string): number {
  return Math.ceil((new Date(`${isoDate}T00:00:00Z`).getTime() - Date.now()) / 86_400_000);
}

function Checklist({ app, onChange }: { app: DriverApplicationDto; onChange: (a: DriverApplicationDto) => void }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const status = app.profile.status;
  const uploadsAllowed = status !== 'PENDING_REVIEW' && status !== 'REJECTED';

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      onChange(await api.submitDriverApplication());
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  const plateOf = (vehicleId: string | null) => app.vehicles.find((v) => v.id === vehicleId)?.plateNumber ?? '';

  return (
    <View style={{ gap: 14 }}>
      <View style={[styles.banner, status === 'APPROVED' && { borderColor: colors.driver }]}>
        <Text style={styles.rowTitle}>{t(`onboarding.status.${status}`)}</Text>
        {app.profile.decisionReason ? (
          <Body muted>{t('onboarding.reason', { reason: app.profile.decisionReason })}</Body>
        ) : null}
      </View>

      <Text style={styles.section}>{t('onboarding.vehicles')}</Text>
      {app.vehicles.map((v) => {
        const category = app.vehicleCategories.find((c) => c.id === v.vehicleCategoryId);
        const others = app.vehicleCategories.filter((c) => v.eligibleCategoryIds.includes(c.id) && c.id !== v.vehicleCategoryId);
        const statusKey = v.status === 'INACTIVE' ? null : v.status === 'PENDING_REVIEW' || v.status === 'APPROVED' ? v.status : 'REJECTED';
        // Only warn when the car will not simply move to another category it still fits.
        const agingSoon = v.agesOutOn && v.status !== 'INACTIVE' && others.length === 0 && daysUntil(v.agesOutOn) <= 90;
        return (
          <View key={v.id} style={styles.row}>
            <Text style={styles.rowTitle}>
              {v.make} {v.model} ({v.year}) · {v.plateNumber}
            </Text>
            {category ? <Text style={styles.muted}>{localized(category.name, i18n.language)}</Text> : null}
            <Text style={[styles.muted, !statusKey && styles.danger]}>
              {statusKey ? t(`onboarding.docStatus.${statusKey}`) : t('onboarding.vehicleTooOld')}
            </Text>
            {others.length > 0 ? (
              <Text style={styles.muted}>
                {t('onboarding.alsoQualifies', { categories: others.map((c) => localized(c.name, i18n.language)).join(', ') })}
              </Text>
            ) : null}
            {agingSoon ? <Text style={styles.danger}>{t('onboarding.agesOutSoon', { date: v.agesOutOn! })}</Text> : null}
            {v.rejectionReason && statusKey === 'REJECTED' ? <Text style={styles.danger}>{v.rejectionReason}</Text> : null}
          </View>
        );
      })}
      {uploadsAllowed && !app.vehicles.some((v) => v.status === 'PENDING_REVIEW' || v.status === 'APPROVED') ? (
        <Button variant="secondary" title={t('onboarding.addVehicle')} onPress={() => router.push('/driver-application/vehicle')} />
      ) : null}

      <Text style={styles.section}>{t('onboarding.documents')}</Text>
      {app.requirements.map((r) => {
        const key = docStatusKey(r);
        return (
          <Pressable
            key={`${r.documentType.id}:${r.vehicleId ?? ''}`}
            accessibilityRole="button"
            disabled={!uploadsAllowed}
            onPress={() =>
              router.push({
                pathname: '/driver-application/document',
                params: { typeId: r.documentType.id, vehicleId: r.vehicleId ?? '' },
              })
            }
            style={styles.row}
          >
            <Text style={styles.rowTitle}>{localized(r.documentType.name, i18n.language)}</Text>
            {r.vehicleId ? <Text style={styles.muted}>{t('onboarding.forVehicle', { plate: plateOf(r.vehicleId) })}</Text> : null}
            <Text style={[styles.muted, (key === 'REJECTED' || key === 'EXPIRED' || key === 'MISSING') && styles.danger]}>
              {r.documentType.required || key !== 'MISSING' ? t(`onboarding.docStatus.${key}`) : t('onboarding.optional')}
            </Text>
            {r.document?.rejectionReason && key === 'REJECTED' ? (
              <Text style={styles.danger}>{r.document.rejectionReason}</Text>
            ) : null}
          </Pressable>
        );
      })}

      {app.editable ? (
        <>
          {app.missing.length > 0 ? <Body muted>{t('onboarding.missingItems', { count: app.missing.length })}</Body> : null}
          <ErrorText>{error}</ErrorText>
          <Button variant="driver" title={t('onboarding.submit')} onPress={submit} loading={busy} disabled={!app.canSubmit} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 16 },
  section: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: 8 },
  row: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 14, gap: 4 },
  rowSelected: { borderColor: colors.driver, backgroundColor: '#ECFDF5' },
  rowTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  muted: { fontSize: 14, color: colors.muted },
  danger: { fontSize: 14, color: colors.danger },
  banner: { borderWidth: 2, borderColor: colors.border, borderRadius: 12, padding: 14, gap: 6, backgroundColor: colors.surface },
});
