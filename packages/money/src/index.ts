/**
 * Integer money arithmetic in minor units (e.g. 1700.00 AOA === 170000).
 * Floating point is never used for amounts. Multiplications go through BigInt.
 */

export interface Money {
  readonly amountMinor: number;
  readonly currency: string;
}

export type RoundingMode = 'HALF_UP' | 'UP' | 'DOWN';

export class CurrencyMismatchError extends Error {
  constructor(a: string, b: string) {
    super(`Currency mismatch: ${a} vs ${b}`);
    this.name = 'CurrencyMismatchError';
  }
}

function assertSafe(n: number): number {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Amount is not a safe integer: ${n}`);
  return n;
}

export function money(amountMinor: number, currency: string): Money {
  if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`Invalid currency code: ${currency}`);
  return { amountMinor: assertSafe(amountMinor), currency };
}

function same(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new CurrencyMismatchError(a.currency, b.currency);
}

export function add(a: Money, b: Money): Money {
  same(a, b);
  return money(a.amountMinor + b.amountMinor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  same(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  same(a, b);
  return a.amountMinor === b.amountMinor ? 0 : a.amountMinor < b.amountMinor ? -1 : 1;
}

export function max(a: Money, b: Money): Money {
  return compare(a, b) >= 0 ? a : b;
}

export function min(a: Money, b: Money): Money {
  return compare(a, b) <= 0 ? a : b;
}

/** Integer division of BigInts with an explicit rounding mode (works for negatives). */
function divRound(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator <= 0n) throw new RangeError('Denominator must be positive');
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  let q = abs / denominator;
  const r = abs % denominator;
  if (r !== 0n) {
    // Rounding is applied to the magnitude: UP = away from zero, DOWN = toward zero.
    if (mode === 'UP' || (mode === 'HALF_UP' && r * 2n >= denominator)) q += 1n;
  }
  return negative ? -q : q;
}

/** Multiply by basis points (10000 bps = 100%). E.g. commission 1500 bps = 15%. */
export function multiplyBps(m: Money, bps: number, mode: RoundingMode = 'HALF_UP'): Money {
  if (!Number.isInteger(bps)) throw new RangeError('bps must be an integer');
  const result = divRound(BigInt(m.amountMinor) * BigInt(bps), 10000n, mode);
  return money(Number(result), m.currency);
}

/** Multiply by an integer quantity (e.g. per-km rate × whole metres / 1000 handled by caller). */
export function multiplyRatio(
  m: Money,
  numerator: number,
  denominator: number,
  mode: RoundingMode = 'HALF_UP',
): Money {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
    throw new RangeError('Ratio parts must be integers');
  }
  return money(
    Number(divRound(BigInt(m.amountMinor) * BigInt(numerator), BigInt(denominator), mode)),
    m.currency,
  );
}

/** Round to a cash-friendly increment, e.g. 5000 minor = 50.00 AOA. */
export function roundToIncrement(
  m: Money,
  incrementMinor: number,
  mode: RoundingMode = 'HALF_UP',
): Money {
  if (!Number.isSafeInteger(incrementMinor) || incrementMinor <= 0) {
    throw new RangeError('Increment must be a positive integer');
  }
  const steps = divRound(BigInt(m.amountMinor), BigInt(incrementMinor), mode);
  return money(Number(steps * BigInt(incrementMinor)), m.currency);
}

/** Convert minor units to a decimal string without floating point, e.g. 170050 → "1700.50". */
export function toDecimalString(m: Money, minorUnit: number): string {
  if (minorUnit === 0) return String(m.amountMinor);
  const negative = m.amountMinor < 0;
  const digits = String(Math.abs(m.amountMinor)).padStart(minorUnit + 1, '0');
  const intPart = digits.slice(0, -minorUnit);
  const frac = digits.slice(-minorUnit);
  return `${negative ? '-' : ''}${intPart}.${frac}`;
}

/** Locale-aware display formatting. Display only; never parse this back. */
export function formatMoney(
  m: Money,
  locale: string,
  minorUnit: number,
  options: { hideZeroFraction?: boolean } = {},
): string {
  const decimal = toDecimalString(m, minorUnit);
  const hide = options.hideZeroFraction && m.amountMinor % 10 ** minorUnit === 0;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: m.currency,
    minimumFractionDigits: hide ? 0 : minorUnit,
    maximumFractionDigits: minorUnit,
    // Intl accepts decimal strings, which avoids float conversion for large values.
  }).format(decimal as unknown as number);
}
