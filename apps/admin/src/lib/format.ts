export function localized(name: Record<string, string>, locale: string): string {
  return name[locale] ?? name[locale.split('-')[0] ?? ''] ?? name.en ?? Object.values(name)[0] ?? '';
}

export function formatDateTime(iso: string | null, locale: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** Money for display only: integer minor units → "1 500,00 Kz" in the viewer's locale. */
export function formatMoney(minor: number, currency: string, minorUnit: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: minorUnit, maximumFractionDigits: minorUnit }).format(
    minor / 10 ** minorUnit,
  );
}

/** What staff typed ("5000", "5 000,50") → integer minor units without float maths; null if invalid. */
export function parseAmount(text: string, minorUnit: number, allowNegative = false): number | null {
  const clean = text.replace(/[\s ]/g, '');
  const m = /^(-?)(\d+)(?:[.,](\d*))?$/.exec(clean);
  if (!m || (m[1] && !allowNegative)) return null;
  const frac = m[3] ?? '';
  if (frac.length > minorUnit) return null;
  const n = Number(m[2] + frac.padEnd(minorUnit, '0')) * (m[1] ? -1 : 1);
  return Number.isSafeInteger(n) && n !== 0 ? n : null;
}

/** Minor units → the plain number staff type back into a form ("1500.5"). */
export function toMajorString(minor: number, minorUnit: number): string {
  if (minorUnit === 0) return String(minor);
  const s = String(Math.abs(minor)).padStart(minorUnit + 1, '0');
  return `${minor < 0 ? '-' : ''}${s.slice(0, -minorUnit)}.${s.slice(-minorUnit)}`.replace(/\.?0+$/, '');
}

/** A UTC calendar day `offsetDays` from now, as yyyy-mm-dd (for date inputs and report ranges). */
export function utcDay(offsetDays = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
