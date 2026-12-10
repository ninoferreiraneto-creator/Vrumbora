import type { DriverPreferencesDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Card } from '../rides/parts';
import { Body, ErrorText } from '../ui';

/** Driver Mode: whether passengers may trust you (head start) and recommend you to family and friends. */
export function DriverTrustCard() {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<DriverPreferencesDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.driverPreferences().then(setPrefs, (e) => setError(errorMessage(t, e)));
  }, [t]);

  const set = async (patch: Partial<Pick<DriverPreferencesDto, 'acceptsFavorites' | 'acceptsSharedFavorites'>>) => {
    setError(null);
    try {
      setPrefs(await api.setDriverPreferences(patch));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  };

  if (!prefs) return <ErrorText>{error}</ErrorText>;
  return (
    <Card>
      <Text style={styles.title}>{t('trust.driverTitle')}</Text>
      <Body muted>{t('trust.favoritedBy', { count: prefs.favoritedBy })}</Body>
      <View style={styles.row}>
        <Text style={styles.label}>{t('trust.acceptsFavorites')}</Text>
        <Switch value={prefs.acceptsFavorites} onValueChange={(v) => void set({ acceptsFavorites: v })} accessibilityLabel={t('trust.acceptsFavorites')} />
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>{t('trust.acceptsShared')}</Text>
        <Switch
          value={prefs.acceptsSharedFavorites}
          disabled={!prefs.acceptsFavorites}
          onValueChange={(v) => void set({ acceptsSharedFavorites: v })}
          accessibilityLabel={t('trust.acceptsShared')}
        />
      </View>
      <Body muted>{t('trust.driverHint')}</Body>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, flex: 1 },
});
