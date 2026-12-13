import { describe, expect, it } from 'vitest';
import { promoDiscount } from './promo-math.js';

const pct = (value: number, max: number | null = null, min: number | null = null) => ({ kind: 'PERCENT' as const, value, maxDiscountMinor: max, minFareMinor: min });

describe('promoDiscount', () => {
  it('takes a percentage, rounded half up', () => {
    expect(promoDiscount(495_000, pct(2000))).toBe(99_000);
    expect(promoDiscount(333, pct(1500))).toBe(50);
  });
  it('respects the cap and the minimum fare', () => {
    expect(promoDiscount(495_000, pct(5000, 100_000))).toBe(100_000);
    expect(promoDiscount(90_000, pct(5000, null, 100_000))).toBe(0);
  });
  it('never discounts more than the fare', () => {
    expect(promoDiscount(50_000, { kind: 'FIXED', value: 80_000, maxDiscountMinor: null, minFareMinor: null })).toBe(50_000);
    expect(promoDiscount(50_000, pct(10000))).toBe(50_000);
  });
});
