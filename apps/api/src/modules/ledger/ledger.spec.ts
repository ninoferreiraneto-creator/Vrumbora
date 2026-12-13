import { describe, expect, it } from 'vitest';
import { bps, computeSettlement, overDebtLimit, type CountryWallet } from './ledger.service.js';

const country = (over: Partial<CountryWallet> = {}): CountryWallet => ({
  countryId: 'c',
  currency: 'XXX',
  commissionBps: 1500,
  vatBps: 0,
  vatAppliesTo: null,
  creditsEnabled: true,
  maxChangeCreditMinor: 100_000,
  driverDebtLimitMinor: null,
  ...over,
});

describe('ledger settlement', () => {
  it('rounds basis points half up in integers', () => {
    expect(bps(100_00, 1500)).toBe(15_00);
    expect(bps(333, 1500)).toBe(50); // 49.95 → 50
    expect(bps(9_007_199_254_740, 1)).toBe(900_719_925);
  });

  it('charges commission on the full fare and no tax by default', () => {
    expect(computeSettlement(2_000_00, 0, country(), false)).toEqual({
      creditsAppliedMinor: 0,
      cashPayableMinor: 2_000_00,
      commissionMinor: 300_00,
      taxMinor: 0,
      promoDiscountMinor: 0,
    });
  });

  it('takes tax out of a tax-inclusive commission when the rule applies to it', () => {
    const s = computeSettlement(2_000_00, 0, country({ vatBps: 1400, vatAppliesTo: 'commission' }), false);
    expect(s.commissionMinor).toBe(300_00);
    expect(s.taxMinor).toBe(3684); // 30000 × 14 / 114
  });

  it('uses credits up to the fare, and only when the country enabled them', () => {
    expect(computeSettlement(1_000_00, 250_00, country(), true).creditsAppliedMinor).toBe(250_00);
    expect(computeSettlement(1_000_00, 5_000_00, country(), true)).toMatchObject({ creditsAppliedMinor: 1_000_00, cashPayableMinor: 0 });
    expect(computeSettlement(1_000_00, 250_00, country({ creditsEnabled: false }), true).creditsAppliedMinor).toBe(0);
    expect(computeSettlement(1_000_00, 250_00, country(), false).creditsAppliedMinor).toBe(0);
  });

  it('takes the promotion off first, then credits, and still charges commission on the full fare', () => {
    expect(computeSettlement(1_000_00, 900_00, country(), true, 200_00)).toEqual({
      creditsAppliedMinor: 800_00,
      cashPayableMinor: 0,
      commissionMinor: 150_00,
      taxMinor: 0,
      promoDiscountMinor: 200_00,
    });
    expect(computeSettlement(1_000_00, 0, country(), false, 5_000_00).promoDiscountMinor).toBe(1_000_00);
  });

  it('blocks a driver only below a configured limit', () => {
    expect(overDebtLimit(-5_000_00, null)).toBe(false);
    expect(overDebtLimit(-5_000_00, 5_000_00)).toBe(false);
    expect(overDebtLimit(-5_000_01, 5_000_00)).toBe(true);
    expect(overDebtLimit(100, 0)).toBe(false);
  });
});
