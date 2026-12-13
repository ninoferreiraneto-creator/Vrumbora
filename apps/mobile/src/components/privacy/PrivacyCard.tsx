import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, Text } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { useSession } from '../../session/SessionProvider';
import { formatFare } from '../../lib/format';
import { Card, Chip } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field } from '../ui';

/** The person's data rights: get a copy of their data, or delete the account. */
export function PrivacyCard() {
  const { t, i18n } = useTranslation();
  const { logout } = useSession();
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Unused credits are shown before deleting, and must be given up explicitly.
  const [credits, setCredits] = useState<string | null>(null);
  const [forfeit, setForfeit] = useState(false);

  const openDelete = async () => {
    setDeleting(true);
    try {
      const w = await api.wallet();
      const left = w.balances.filter((b) => b.balanceMinor > 0);
      setCredits(left.length ? left.map((b) => formatFare(b.balanceMinor, b.currency, b.currencyMinorUnit, i18n.language)).join(' + ') : null);
    } catch {
      setCredits(null); // the server still refuses if credits exist
    }
  };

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
      await api.deleteAccount(confirm, forfeit);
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
        <Button title={t('privacy.deleteTitle')} variant="secondary" onPress={() => void openDelete()} />
      ) : (
        <>
          <Text style={[styles.title, { color: colors.danger }]}>{t('privacy.deleteTitle')}</Text>
          <Body muted>{t('privacy.deleteHint')}</Body>
          {credits ? (
            <>
              <Text style={styles.warn}>{t('privacy.creditsWarning', { amount: credits })}</Text>
              <Chip label={t('privacy.forfeitConfirm')} on={forfeit} onPress={() => setForfeit((f) => !f)} />
            </>
          ) : null}
          <Field label={t('privacy.deleteConfirmLabel')} value={confirm} onChangeText={setConfirm} autoCapitalize="characters" autoCorrect={false} />
          <Button
            title={t('privacy.delete')}
            onPress={() => void remove()}
            loading={busy === 'delete'}
            disabled={confirm.trim().toUpperCase() !== t('privacy.deleteWord') || (!!credits && !forfeit)}
          />
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700', color: colors.text },
  warn: { fontSize: 15, color: colors.danger, fontWeight: '600' },
});
