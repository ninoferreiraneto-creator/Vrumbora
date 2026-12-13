import { computeFare, localTimeIn, timeMultiplierAt, type FareRule } from './fare.js';

// Placeholder AOA prices (minor units, 2 decimals): base 500, 250/km, 30/min, booking 100, minimum 1000.
const RULE: FareRule = {
  currency: 'AOA',
  baseFareMinor: 50_000,
  perKmMinor: 25_000,
  perMinuteMinor: 3_000,
  bookingFeeMinor: 10_000,
  minimumFareMinor: 100_000,
  floorRatioBps: 8_500,
  regulatoryFloorMinor: 0,
  maxOfferRatioBps: 25_000,
  roundingIncrementMinor: 5_000,
  timeMultipliers: [{ from: '22:00', to: '05:00', bps: 11_000 }],
};

describe('computeFare', () => {
  it('prices a 10 km / 25 min trip by the formula', () => {
    const f = computeFare(RULE, 10_000, 1_500, '12:00');
    // raw = 500 + 2500 + 750 + 100 = 3850 AOA
    expect(f.breakdown).toEqual({
      baseMinor: 50_000,
      distanceMinor: 250_000,
      timeMinor: 75_000,
      bookingFeeMinor: 10_000,
      rawMinor: 385_000,
      timeMultiplierBps: 10_000,
    });
    expect(f.suggestedMinor).toBe(385_000); // already a multiple of 50 AOA
    expect(f.floorMinor).toBe(330_000); // 85% = 3272.50 → rounded UP to 3300
    expect(f.maxMinor).toBe(960_000); // 250% = 9625 → rounded DOWN to 9600
  });

  it('applies the night multiplier to the suggestion but not to the floor', () => {
    const f = computeFare(RULE, 10_000, 1_500, '23:30');
    expect(f.breakdown.timeMultiplierBps).toBe(11_000);
    expect(f.suggestedMinor).toBe(425_000); // 4235 → 4250
    expect(f.floorMinor).toBe(330_000);
  });

  it('never goes below the minimum fare for short trips', () => {
    const f = computeFare(RULE, 500, 120, '12:00');
    expect(f.suggestedMinor).toBe(100_000);
    expect(f.floorMinor).toBe(100_000);
    expect(f.maxMinor).toBe(250_000);
  });

  it('lets a regulatory floor win, keeping floor ≤ suggested ≤ max', () => {
    const f = computeFare({ ...RULE, regulatoryFloorMinor: 150_000 }, 500, 120, '12:00');
    expect(f.floorMinor).toBe(150_000);
    expect(f.suggestedMinor).toBe(150_000);
    expect(f.maxMinor).toBeGreaterThanOrEqual(150_000);
  });

  it('keeps the invariant across a grid of trips and odd rounding steps', () => {
    for (const inc of [1, 100, 5_000, 7_300]) {
      for (const km of [0, 0.3, 1, 7.77, 25, 120]) {
        for (const min of [0, 3, 17, 90]) {
          const f = computeFare({ ...RULE, roundingIncrementMinor: inc, minimumFareMinor: 101_000 }, Math.round(km * 1000), min * 60, '04:59');
          expect(f.floorMinor).toBeLessThanOrEqual(f.suggestedMinor);
          expect(f.suggestedMinor).toBeLessThanOrEqual(f.maxMinor);
          expect(f.floorMinor).toBeGreaterThanOrEqual(101_000);
          expect(f.suggestedMinor % inc).toBe(0);
        }
      }
    }
  });

  it('rejects non-integer inputs', () => {
    expect(() => computeFare(RULE, 1.5, 10, '12:00')).toThrow(RangeError);
  });
});

describe('time windows', () => {
  const w = [
    { from: '07:00', to: '09:30', bps: 12_000 },
    { from: '22:00', to: '05:00', bps: 11_000 },
  ];
  it.each([
    ['06:59', 10_000],
    ['07:00', 12_000],
    ['09:29', 12_000],
    ['09:30', 10_000],
    ['22:00', 11_000],
    ['00:10', 11_000],
    ['05:00', 10_000],
  ])('%s → %i bps', (t, bps) => expect(timeMultiplierAt(w, t)).toBe(bps));

  it('reads the clock in the city time zone', () => {
    expect(localTimeIn('Africa/Luanda', new Date('2026-03-01T23:15:00Z'))).toBe('00:15');
    expect(localTimeIn('UTC', new Date('2026-03-01T23:15:00Z'))).toBe('23:15');
  });
});
