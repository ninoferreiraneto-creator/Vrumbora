import type { RideDto, WalletDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare } from '../../lib/format';
import { Card } from '../rides/parts';
import { Body, ErrorText } from '../ui';

/** Passenger, during a ride: pay part of the fare with credits (shown only with a balance). */
export function UseCreditsToggle({ ride, onChanged }: { ride: RideDto; onChanged: (r: RideDto) => void }) {
  const { t, i18n } = useTranslation();
  const [wallet, setWallet] = useState<WalletDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.wallet().then(setWallet, () => setWallet(null));
  }, []);

  const balance = wallet?.balances.find((b) => b.currency === ride.currency)?.balanceMinor ?? 0;
  if (!wallet?.creditsEnabled || (balance <= 0 && !ride.applyCredits)) return null;

  const set = async (on: boolean) => {
    setError(null);
    try {
      onChanged(await api.setRidePayment(ride.id, on));
    } catch (e) {
      setError(errorMessage(t, e));
    }
  };

  return (
    <Card>
      <View style={styles.row}>
        <Text style={styles.label}>{t('wallet.useCredits')}</Text>
        <Switch value={ride.applyCredits} onValueChange={(v) => void set(v)} accessibilityLabel={t('wallet.useCredits')} />
      </View>
      <Body muted>
        {formatFare(balance, ride.currency, ride.currencyMinorUnit, i18n.language)} · {t('wallet.useCreditsHint')}
      </Body>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 15, fontWeight: '600', flex: 1 },
});
