import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Card } from '../rides/parts';
import { Body, Button, colors, ErrorText, Field } from '../ui';

export interface AppliedPromo {
  code: string;
  estimatedDiscountMinor: number | null;
}

/**
 * Optional promo code before requesting. The server checks it here for feedback and
 * again when the ride is created; the real discount is only fixed at the end of the trip.
 */
export function PromoField(props: {
  quoteId: string;
  applied: AppliedPromo | null;
  onChange: (p: AppliedPromo | null) => void;
  money: (minor: number) => string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { applied, onChange, money } = props;

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await api.validatePromo(code.trim().toUpperCase(), props.quoteId);
      onChange({ code: p.code, estimatedDiscountMinor: p.estimatedDiscountMinor });
      setOpen(false);
    } catch (e) {
      setError(errorMessage(t, e));
    } finally {
      setBusy(false);
    }
  };

  if (applied) {
    return (
      <Card highlight={colors.driver}>
        <Body>
          {applied.estimatedDiscountMinor
            ? t('promo.applied', { code: applied.code, amount: money(applied.estimatedDiscountMinor) })
            : t('promo.appliedNoEstimate', { code: applied.code })}
        </Body>
        <Pressable accessibilityRole="button" onPress={() => onChange(null)}>
          <Text style={styles.link}>{t('promo.remove')}</Text>
        </Pressable>
      </Card>
    );
  }
  if (!open) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)}>
        <Text style={styles.link}>{t('promo.field')}</Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Field label={t('promo.field')} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
      <Button title={t('promo.apply')} variant="secondary" onPress={() => void apply()} loading={busy} disabled={code.trim().length < 3} />
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.brand, fontWeight: '600' },
});
