import type { SafetySettingsDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Card } from '../rides/parts';
import { Body, ErrorText } from '../ui';

/** Passenger Mode: the safety PIN setting. */
export function SafetySettingsCard() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<SafetySettingsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.safetySettings().then(setSettings, (e) => setError(errorMessage(t, e)));
  }, [t]);

  const set = async (safetyPinEnabled: boolean) => {
    setError(null);
    try {
      setSettings(await api.setSafetySettings({ safetyPinEnabled }));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  };

  if (!settings) return <ErrorText>{error}</ErrorText>;
  return (
    <Card>
      <Text style={styles.title}>{t('safety.settingsTitle')}</Text>
      <View style={styles.row}>
        <Text style={styles.label}>{t('safety.pinSetting')}</Text>
        <Switch value={settings.safetyPinEnabled} onValueChange={(v) => void set(v)} accessibilityLabel={t('safety.pinSetting')} />
      </View>
      <Body muted>{t('safety.pinSettingHint')}</Body>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, flex: 1 },
});
