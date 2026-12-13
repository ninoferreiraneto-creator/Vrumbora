import type { ChangeTransferDto } from '@vrumbora/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare } from '../../lib/format';
import { Card } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field } from '../ui';

/** Passenger: a driver sent change as credits. Nothing moves until the passenger confirms. */
export function ChangeConfirmCard({ change, onResolved }: { change: ChangeTransferDto; onResolved: (c: ChangeTransferDto) => void }) {
  const { t, i18n } = useTranslation();
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (m: number) => formatFare(m, change.currency, change.currencyMinorUnit, i18n.language);

  if (change.status !== 'PROPOSED') {
    const msg = change.status === 'CONFIRMED' ? t('wallet.confirmed') : change.status === 'DISPUTED' ? t('wallet.disputed') : t(`wallet.status.${change.status}`);
    return (
      <Card>
        <Text style={styles.title}>{t('wallet.changeTitle')}</Text>
        <Body>
          {money(change.changeAmountMinor)} · {msg}
        </Body>
      </Card>
    );
  }

  const act = async (fn: () => Promise<ChangeTransferDto>) => {
    setBusy(true);
    setError(null);
    try {
      onResolved(await fn());
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };
  const minutes = Math.max(1, Math.ceil((new Date(change.expiresAt).getTime() - Date.now()) / 60_000));

  return (
    <Card highlight={colors.brand}>
      <Text style={styles.title}>{t('wallet.pendingTitle')}</Text>
      <Body>
        {t('wallet.pendingBody', {
          name: change.driverFirstName ?? t('modes.driver'),
          received: money(change.cashReceivedMinor),
          change: money(change.changeAmountMinor),
        })}
      </Body>
      <Body muted>{t('wallet.expiresIn', { minutes })}</Body>
      {disputing ? (
        <>
          <Field label={t('wallet.disputeReason')} value={reason} onChangeText={setReason} maxLength={300} multiline />
          <Button title={t('common.send')} variant="secondary" loading={busy} onPress={() => void act(() => api.disputeChange(change.id, reason.trim() || undefined))} />
        </>
      ) : (
        <>
          <Button title={t('wallet.confirm')} loading={busy} onPress={() => void act(() => api.confirmChange(change.id))} />
          <Button title={t('wallet.dispute')} variant="secondary" disabled={busy} onPress={() => setDisputing(true)} />
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({ title: { fontSize: 17, fontWeight: '700' } });
