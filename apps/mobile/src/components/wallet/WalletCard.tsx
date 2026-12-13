import type { WalletDto, WalletTransactionDto } from '@vrumbora/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare } from '../../lib/format';
import { rideEvents } from '../../lib/ride-events';
import { Card } from '../rides/parts';
import { Body, colors, ErrorText } from '../ui';
import { ChangeConfirmCard } from './ChangeConfirmCard';

/** Passenger Mode: credits balance, change waiting for confirmation and recent movements. */
export function WalletCard() {
  const { t, i18n } = useTranslation();
  const [wallet, setWallet] = useState<WalletDto | null>(null);
  const [history, setHistory] = useState<WalletTransactionDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [w, h] = await Promise.all([api.wallet(), api.walletTransactions()]);
      setWallet(w);
      setHistory(h.items);
    } catch (e) {
      setError(errorMessage(t, e));
    }
  }, [t]);

  useEffect(() => {
    void load();
    return rideEvents.subscribe('wallet.change.updated', () => void load());
  }, [load]);

  if (!wallet) return <ErrorText>{error}</ErrorText>;
  const main = wallet.balances[0];
  const money = (m: number) => (main ? formatFare(m, main.currency, main.currencyMinorUnit, i18n.language) : String(m));

  return (
    <>
      {wallet.pendingChanges.map((c) => (
        <ChangeConfirmCard key={c.id} change={c} onResolved={() => void load()} />
      ))}
      <Card>
        <Text style={styles.title}>{t('wallet.title')}</Text>
        {wallet.creditsEnabled || (main && main.balanceMinor > 0) ? (
          <>
            <Text style={styles.balance} accessibilityLabel={`${t('wallet.credits')} ${money(main?.balanceMinor ?? 0)}`}>
              {money(main?.balanceMinor ?? 0)}
            </Text>
            <Body muted>{t('wallet.creditsHint')}</Body>
          </>
        ) : (
          <Body muted>{t('wallet.creditsOff')}</Body>
        )}
        {history.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.sub}>{t('wallet.history')}</Text>
            {history.slice(0, 10).map((h) => (
              <View key={h.id} style={styles.row}>
                <Text style={styles.label}>{t(`wallet.kind.${h.kind}`)}</Text>
                <Text style={[styles.amount, { color: h.amountMinor > 0 ? colors.driver : colors.text }]}>
                  {h.amountMinor > 0 ? '+' : '−'}
                  {money(Math.abs(h.amountMinor))}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        <ErrorText>{error}</ErrorText>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700' },
  balance: { fontSize: 32, fontWeight: '800', color: colors.brand },
  sub: { fontSize: 15, fontWeight: '600', marginTop: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  label: { fontSize: 14, color: colors.text, flex: 1 },
  amount: { fontSize: 14, fontWeight: '600' },
});
