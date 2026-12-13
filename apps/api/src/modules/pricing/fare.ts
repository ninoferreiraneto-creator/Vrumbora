import { add, max, money, multiplyBps, multiplyRatio, roundToIncrement, type Money } from '@vrumbora/money';

/** The parts of a pricing rule the fare formula needs (all amounts in minor units). */
export interface FareRule {
  currency: string;
  baseFareMinor: number;
  perKmMinor: number;
  perMinuteMinor: number;
  bookingFeeMinor: number;
  minimumFareMinor: number;
  floorRatioBps: number;
  regulatoryFloorMinor: number;
  maxOfferRatioBps: number;
  roundingIncrementMinor: number;
  timeMultipliers: { from: string; to: string; bps: number }[];
}

export interface FareResult {
  suggestedMinor: number;
  floorMinor: number;
  maxMinor: number;
  breakdown: {
    baseMinor: number;
    distanceMinor: number;
    timeMinor: number;
    bookingFeeMinor: number;
    rawMinor: number;
    timeMultiplierBps: number;
  };
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function minutesOfDay(hhmm: string): number {
  const m = HHMM.exec(hhmm);
  if (!m) throw new RangeError(`Invalid time "${hhmm}" (expected HH:MM)`);
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Multiplier of the first window containing `localTime`; windows with from > to wrap past midnight. */
export function timeMultiplierAt(windows: FareRule['timeMultipliers'], localTime: string): number {
  const t = minutesOfDay(localTime);
  for (const w of windows) {
    const from = minutesOfDay(w.from);
    const to = minutesOfDay(w.to);
    const inside = from === to ? true : from < to ? t >= from && t < to : t >= from || t < to;
    if (inside) return w.bps;
  }
  return 10_000;
}

/** Wall-clock time "HH:MM" in a city's own time zone. */
export function localTimeIn(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('hour')}:${get('minute')}`;
}

/**
 * The fare formula (architecture §6.4), in integer minor units only:
 *   raw       = base + per_km × km + per_min × min + booking_fee
 *   suggested = round(max(minimum, raw × time_factor))
 *   floor     = round_up(max(minimum, regulatory_floor, raw × floor_ratio))
 *   max       = round_down(suggested × max_offer_ratio)
 * then clamped so that floor ≤ suggested ≤ max always holds (a legal floor always wins).
 */
export function computeFare(rule: FareRule, distanceM: number, durationS: number, localTime: string): FareResult {
  if (!Number.isInteger(distanceM) || !Number.isInteger(durationS) || distanceM < 0 || durationS < 0) {
    throw new RangeError('distance and duration must be non-negative integers');
  }
  const c = rule.currency;
  const inc = rule.roundingIncrementMinor;
  const base = money(rule.baseFareMinor, c);
  const distance = multiplyRatio(money(rule.perKmMinor, c), distanceM, 1000);
  const time = multiplyRatio(money(rule.perMinuteMinor, c), durationS, 60);
  const booking = money(rule.bookingFeeMinor, c);
  const raw = add(add(base, distance), add(time, booking));
  const minimum = money(rule.minimumFareMinor, c);
  const multiplierBps = timeMultiplierAt(rule.timeMultipliers, localTime);

  let suggested: Money = roundToIncrement(max(minimum, multiplyBps(raw, multiplierBps)), inc, 'HALF_UP');
  const floor = roundToIncrement(
    max(max(minimum, money(rule.regulatoryFloorMinor, c)), multiplyBps(raw, rule.floorRatioBps, 'UP')),
    inc,
    'UP',
  );
  suggested = max(suggested, floor);
  const maximum = max(roundToIncrement(multiplyBps(suggested, rule.maxOfferRatioBps, 'DOWN'), inc, 'DOWN'), suggested);

  return {
    suggestedMinor: suggested.amountMinor,
    floorMinor: floor.amountMinor,
    maxMinor: maximum.amountMinor,
    breakdown: {
      baseMinor: base.amountMinor,
      distanceMinor: distance.amountMinor,
      timeMinor: time.amountMinor,
      bookingFeeMinor: booking.amountMinor,
      rawMinor: raw.amountMinor,
      timeMultiplierBps: multiplierBps,
    },
  };
}
