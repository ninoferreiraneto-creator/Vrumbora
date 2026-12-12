import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, Text } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { useSession } from '../../session/SessionProvider';
import { Card } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field } from '../ui';

/** The person's data rights: get a copy of their data, or delete the account. */
export function PrivacyCard() {
  const { t } = useTranslation();
  const { logout } = useSession();
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const exportData = async () => {
    setBusy('export');
    setError(null);
    try {
      const data = await api.exportMyData();
      // The share sheet lets the person save it to files, email it to themselves, etc.
      await Share.share({ title: t('privacy.title'), message: JSON.stringify(data, null, 2) });
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    setError(null);
    try {
      await api.deleteAccount(confirm);
      await logout().catch(() => undefined);
    } catch (e) {
      setError(errorMessage(t, e));
      setBusy(null);
    }
  };

  return (
    <Card>
      <Text style={styles.title}>{t('privacy.title')}</Text>
      <Body muted>{t('privacy.exportHint')}</Body>
      <Button title={t('privacy.export')} variant="secondary" onPress={() => void exportData()} loading={busy === 'export'} />
      {!deleting ? (
        <Button title={t('privacy.deleteTitle')} variant="secondary" onPress={() => setDeleting(true)} />
      ) : (
        <>
          <Text style={[styles.title, { color: colors.danger }]}>{t('privacy.deleteTitle')}</Text>
          <Body muted>{t('privacy.deleteHint')}</Body>
          <Field label={t('privacy.deleteConfirmLabel')} value={confirm} onChangeText={setConfirm} autoCapitalize="characters" autoCorrect={false} />
          <Button
            title={t('privacy.delete')}
            onPress={() => void remove()}
            loading={busy === 'delete'}
            disabled={confirm.trim().toUpperCase() !== t('privacy.deleteWord')}
          />
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
});
