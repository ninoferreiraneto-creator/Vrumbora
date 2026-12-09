import { VEHICLE_COLORS, type VehicleColor } from '@vrumbora/contracts';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, ErrorText, Field, colors } from '../../components/ui';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { localized, useDriverApplication } from '../../lib/use-driver-application';

/** Adds the applicant's vehicle. Categories offered are the ones enabled in their city. */
export default function AddVehicleScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { state } = useDriverApplication();
  const categories = state.status === 'ready' ? state.app.vehicleCategories : [];
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [color, setColor] = useState<VehicleColor | null>(null);
  const [plate, setPlate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const valid = categoryId && make.trim() && model.trim() && /^\d{4}$/.test(year) && color && plate.trim().length >= 2;

  const save = async () => {
    if (!categoryId || !color) return;
    setBusy(true);
    setError('');
    try {
      await api.addVehicle({
        vehicleCategoryId: categoryId,
        make: make.trim(),
        model: model.trim(),
        year: Number(year),
        color,
        plateNumber: plate.trim(),
      });
      router.back();
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.label}>{t('onboarding.category')}</Text>
      {categories.map((c) => (
        <Pressable
          key={c.id}
          accessibilityRole="radio"
          accessibilityState={{ selected: categoryId === c.id }}
          onPress={() => setCategoryId(c.id)}
          style={[styles.option, categoryId === c.id && styles.selected]}
        >
          <Text style={styles.optionText}>{localized(c.name, i18n.language)}</Text>
          {c.minModelYear ? <Text style={styles.hint}>{t('onboarding.minModelYear', { year: c.minModelYear })}</Text> : null}
          {c.allowedColors ? (
            <Text style={styles.hint}>
              {t('onboarding.onlyColors', { colors: c.allowedColors.map((k) => t(`onboarding.colors.${k}`)).join(', ') })}
            </Text>
          ) : null}
        </Pressable>
      ))}
      <Field label={t('onboarding.make')} value={make} onChangeText={setMake} />
      <Field label={t('onboarding.model')} value={model} onChangeText={setModel} />
      <Field label={t('onboarding.year')} value={year} onChangeText={setYear} keyboardType="number-pad" maxLength={4} />
      <Text style={styles.label}>{t('onboarding.color')}</Text>
      <View style={styles.chips}>
        {VEHICLE_COLORS.map((k) => (
          <Pressable
            key={k}
            accessibilityRole="radio"
            accessibilityState={{ selected: color === k }}
            onPress={() => setColor(k)}
            style={[styles.chip, color === k && styles.selected]}
          >
            <Text style={styles.optionText}>{t(`onboarding.colors.${k}`)}</Text>
          </Pressable>
        ))}
      </View>
      <Field label={t('onboarding.plate')} value={plate} onChangeText={setPlate} autoCapitalize="characters" maxLength={15} />
      <ErrorText>{error}</ErrorText>
      <Button variant="driver" title={t('onboarding.save')} onPress={save} loading={busy} disabled={!valid} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 14, backgroundColor: colors.bg },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  option: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 14 },
  selected: { borderColor: colors.driver, backgroundColor: '#ECFDF5' },
  optionText: { fontSize: 16, color: colors.text },
  hint: { fontSize: 13, color: colors.muted, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
});
