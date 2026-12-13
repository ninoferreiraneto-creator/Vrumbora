import type { ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, colors } from '../ui';

export function Card({ children, highlight }: { children: ReactNode; highlight?: string }) {
  return <View style={[styles.card, highlight ? { borderColor: highlight, borderWidth: 2 } : null]}>{children}</View>;
}

export function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

/** A small toggle pill (tags, categories). */
export function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={[styles.chip, on && styles.chipOn]}
    >
      <Text style={[styles.chipText, on && { color: '#FFFFFF' }]}>{label}</Text>
    </Pressable>
  );
}

export function Big({ children }: { children: ReactNode }) {
  return <Text style={styles.big}>{children}</Text>;
}

export function LinkButton({ title, url }: { title: string; url: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url)} style={styles.link}>
      <Text style={styles.linkText}>{title}</Text>
    </Pressable>
  );
}

/** − amount + control that moves in fixed steps inside [min, max]. */
export function Stepper({
  value,
  min,
  max,
  step,
  format,
  onChange,
  lowerLabel,
  raiseLabel,
  variant = 'secondary',
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  lowerLabel: string;
  raiseLabel: string;
  variant?: 'secondary' | 'driver';
}) {
  return (
    <View style={styles.stepper}>
      <Button title={lowerLabel} variant="secondary" disabled={value - step < min} onPress={() => onChange(value - step)} />
      <Text style={styles.stepValue} accessibilityLiveRegion="polite">
        {format(value)}
      </Text>
      <Button title={raiseLabel} variant={variant} disabled={value + step > max} onPress={() => onChange(value + step)} />
    </View>
  );
}

/** Opens turn-by-turn navigation in the phone's maps app (no API key needed). */
export const navigationUrl = (p: { lat: number; lng: number }) =>
  `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;

const styles = StyleSheet.create({
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: colors.border },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 14, color: colors.text },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 16, gap: 8, backgroundColor: colors.bg },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { color: colors.muted, fontSize: 14 },
  value: { color: colors.text, fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  stepValue: { fontSize: 22, fontWeight: '700', color: colors.text },
  big: { fontSize: 28, fontWeight: '700', color: colors.text },
  link: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignSelf: 'flex-start' },
  linkText: { color: colors.brand, fontWeight: '600', fontSize: 15 },
});
