import { useTranslation } from 'react-i18next';
import { StyleSheet, Text } from 'react-native';
import { Card } from '../rides/parts';
import { Body, colors } from '../ui';

/** Passenger: the code to tell the driver once they have checked the car. */
export function PinCard({ pin }: { pin: string }) {
  const { t } = useTranslation();
  return (
    <Card highlight={colors.brand}>
      <Body muted>{t('safety.yourPin')}</Body>
      <Text style={styles.pin} accessibilityLabel={`${t('safety.yourPin')}: ${pin.split('').join(' ')}`}>
        {pin}
      </Text>
      <Body muted>{t('safety.pinHint')}</Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  pin: { fontSize: 40, fontWeight: '800', letterSpacing: 12, color: colors.text },
});
