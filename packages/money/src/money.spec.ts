import { describe, expect, it } from 'vitest';
import {
  add,
  CurrencyMismatchError,
  formatMoney,
  money,
  multiplyBps,
  roundToIncrement,
  subtract,
  toDecimalString,
} from './index.js';

const aoa = (n: number) => money(n, 'AOA');

describe('money', () => {
  it('adds and subtracts in the same currency', () => {
    expect(add(aoa(170000), aoa(30000)).amountMinor).toBe(200000);
    expect(subtract(aoa(170000), aoa(30000)).amountMinor).toBe(140000);
  });

  it('refuses to mix currencies', () => {
    expect(() => add(aoa(1), money(1, 'EUR'))).toThrow(CurrencyMismatchError);
  });

  it('rejects non-integer and unsafe amounts', () => {
    expect(() => aoa(1.5)).toThrow(RangeError);
    expect(() => aoa(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });

  it('computes commission in basis points (15% of 1700 = 255)', () => {
    expect(multiplyBps(aoa(170000), 1500).amountMinor).toBe(25500);
  });

  it('applies rounding modes', () => {
    expect(multiplyBps(aoa(101), 5000, 'HALF_UP').amountMinor).toBe(51);
    expect(multiplyBps(aoa(101), 5000, 'DOWN').amountMinor).toBe(50);
    expect(multiplyBps(aoa(100), 3333, 'UP').amountMinor).toBe(34);
    expect(multiplyBps(aoa(-101), 5000, 'HALF_UP').amountMinor).toBe(-51);
  });

  it('rounds to cash increments', () => {
    expect(roundToIncrement(aoa(172400), 5000).amountMinor).toBe(170000);
    expect(roundToIncrement(aoa(172500), 5000).amountMinor).toBe(175000);
    expect(roundToIncrement(aoa(170001), 5000, 'UP').amountMinor).toBe(175000);
  });

  it('converts to decimal strings without floats', () => {
    expect(toDecimalString(aoa(170050), 2)).toBe('1700.50');
    expect(toDecimalString(aoa(5), 2)).toBe('0.05');
    expect(toDecimalString(aoa(-5), 2)).toBe('-0.05');
    expect(toDecimalString(money(500, 'JPY'), 0)).toBe('500');
  });

  it('formats for display', () => {
    expect(formatMoney(money(170000, 'EUR'), 'en-US', 2)).toBe('€1,700.00');
    expect(formatMoney(money(170000, 'EUR'), 'en-US', 2, { hideZeroFraction: true })).toBe('€1,700');
  });
});
