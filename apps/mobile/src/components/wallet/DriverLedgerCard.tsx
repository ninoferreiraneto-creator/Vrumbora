import type { DriverLedgerDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare } from '../../lib/format';
import { Card } from '../rides/parts';
import { Body, colors, ErrorText } from '../ui';

/** Driver Mode: what the driver owes the company (commission on cash rides) or is owed. */
export function DriverLedgerCard() {
  const { t, i18n } = useTranslation();
  const [ledger, setLedger] = useState<DriverLedgerDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.driverLedger().then(setLedger, (e) => setError(errorMessage(t, e)));
  }, [t]);

  if (!ledger) return <ErrorText>{error}</ErrorText>;
  const money = (m: number) => formatFare(m, ledger.currency, ledger.currencyMinorUnit, i18n.language);
  const b = ledger.balanceMinor;

  return (
    <Card highlight={ledger.blocked ? colors.danger : undefined}>
      <Text style={styles.title}>{t('wallet.ledgerTitle')}</Text>
      <Text style={[styles.balance, { color: b < 0 ? colors.danger : colors.driver }]}>
        {b < 0 ? t('wallet.youOwe', { amount: money(-b) }) : b > 0 ? t('wallet.owedToYou', { amount: money(b) }) : t('wallet.settled')}
      </Text>
      {ledger.blocked ? <Text style={styles.blocked}>{t('wallet.blocked')}</Text> : null}
      {ledger.debtLimitMinor !== null ? <Body muted>{t('wallet.debtLimit', { amount: money(-ledger.debtLimitMinor) })}</Body> : null}
      {ledger.recent.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.sub}>{t('wallet.history')}</Text>
          {ledger.recent.slice(0, 10).map((h) => (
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
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: '700' },
  balance: { fontSize: 20, fontWeight: '800' },
  blocked: { color: colors.danger, fontWeight: '600' },
  sub: { fontSize: 15, fontWeight: '600', marginTop: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  label: { fontSize: 14, color: colors.text, flex: 1 },
  amount: { fontSize: 14, fontWeight: '600' },
});
