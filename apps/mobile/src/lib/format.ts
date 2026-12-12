import { formatMoney, money } from '@vrumbora/money';

/** Money for display only (amounts always travel as integer minor units). */
export function formatFare(amountMinor: number, currency: string, minorUnit: number, locale: string): string {
  return formatMoney(money(amountMinor, currency), locale, minorUnit, { hideZeroFraction: true });
}

export function formatDistance(metres: number, locale: string): string {
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  return `${(metres / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} km`;
}

export const toMinutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/** Great-circle distance in metres (good enough for "driver is 800 m away"). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * What a person typed ("5000", "5 000,50", "5000.5") → integer minor units, without floats.
 * Returns null when it is not a positive amount with at most `minorUnit` decimals.
 */
export function parseAmount(text: string, minorUnit: number): number | null {
  const clean = text.replace(/[\s\u00a0]/g, '');
  const m = /^(\d+)(?:[.,](\d*))?$/.exec(clean);
  if (!m) return null;
  const frac = m[2] ?? '';
  if (frac.length > minorUnit) return null;
  const n = Number(m[1] + frac.padEnd(minorUnit, '0'));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
