import type { ChangeTransferDto, DriverLedgerDto, RideDto } from '@vrumbora/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatFare, parseAmount } from '../../lib/format';
import { rideEvents } from '../../lib/ride-events';
import { Card } from '../rides/parts';
import { Body, Button, ErrorText, Field } from '../ui';

/** Driver, after a cash ride: no coins for the change? Send it as credits (the passenger confirms). */
export function DriverChangeCard({ ride }: { ride: RideDto }) {
  const { t, i18n } = useTranslation();
  const [ledger, setLedger] = useState<DriverLedgerDto | null>(null);
  const [change, setChange] = useState<ChangeTransferDto | null>(ride.change);
  const [received, setReceived] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (m: number) => formatFare(m, ride.currency, ride.currencyMinorUnit, i18n.language);

  useEffect(() => {
    api.driverLedger().then(setLedger, () => setLedger(null));
    return rideEvents.subscribe('wallet.change.updated', (c) => {
      if (c.rideId === ride.id) setChange(c);
    });
  }, [ride.id]);

  if (change) {
    return (
      <Card>
        <Text style={styles.title}>{t('wallet.changeTitle')}</Text>
        <Body>
          {money(change.changeAmountMinor)} · {change.status === 'PROPOSED' ? t('wallet.changeSent') : t(`wallet.status.${change.status}`)}
        </Body>
      </Card>
    );
  }
  if (!ledger?.changeEnabled || ride.cashPayableMinor === null) return null;

  const cash = parseAmount(received, ride.currencyMinorUnit);
  const due = ride.cashPayableMinor;
  // Suggest the obvious change once the cash received is typed.
  const suggested = cash !== null && cash > due ? Math.min(cash - due, ledger.maxChangeMinor ?? cash - due) : null;
  const send = async () => {
    const changeMinor = parseAmount(amount, ride.currencyMinorUnit) ?? suggested;
    if (cash === null || changeMinor === null) return;
    setBusy(true);
    setError(null);
    try {
      setChange(await api.proposeChange(ride.id, { cashReceivedMinor: cash, changeAmountMinor: changeMinor }));
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <Text style={styles.title}>{t('wallet.driverChangeTitle')}</Text>
      <Field label={t('wallet.cashReceived')} value={received} onChangeText={setReceived} keyboardType="decimal-pad" />
      <Field
        label={t('wallet.changeAmount')}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        placeholder={suggested !== null ? money(suggested) : undefined}
      />
      {ledger.maxChangeMinor !== null ? <Body muted>{t('wallet.changeMax', { amount: money(ledger.maxChangeMinor) })}</Body> : null}
      <Button title={t('wallet.sendChange')} variant="driver" loading={busy} disabled={cash === null || (suggested === null && !amount)} onPress={() => void send()} />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

const styles = StyleSheet.create({ title: { fontSize: 17, fontWeight: '700' } });
