import { PricingRuleInputSchema, type PricingRuleDto, type PricingRuleInput } from '@vrumbora/contracts';

/**
 * Price list form <-> API rule. People type prices in the currency's normal units
 * ("500" Kz) and ratios in percent ("85"); the API stores minor units and basis points.
 */
export const MONEY_FIELDS = [
  ['baseFareMinor', 'base'],
  ['perKmMinor', 'perKm'],
  ['perMinuteMinor', 'perMinute'],
  ['bookingFeeMinor', 'bookingFee'],
  ['minimumFareMinor', 'minimum'],
  ['regulatoryFloorMinor', 'regulatoryFloor'],
  ['roundingIncrementMinor', 'rounding'],
] as const;
export const PERCENT_FIELDS = [
  ['floorRatioBps', 'floorRatio'],
  ['maxOfferRatioBps', 'maxRatio'],
] as const;
export const INT_FIELDS = [
  ['ringTimeoutSec', 'ringTimeout'],
  ['maxCandidatesPerRing', 'maxCandidates'],
  ['maxCounterOffersPerDriver', 'maxCounters'],
  ['counterOfferTtlSec', 'counterTtl'],
  ['favoritePriorityWindowSec', 'favoriteWindow'],
  ['favoriteMaxPickupM', 'favoriteMaxPickup'],
] as const;

const toMajor = (minor: number, unit: number) => String(minor / 10 ** unit);
const toMinor = (major: string, unit: number) => Math.round(Number(major.replace(',', '.')) * 10 ** unit);

export function formDefaults(rule: PricingRuleInput, minorUnit: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k] of MONEY_FIELDS) out[k] = toMajor(rule[k], minorUnit);
  for (const [k] of PERCENT_FIELDS) out[k] = String(rule[k] / 100);
  for (const [k] of INT_FIELDS) out[k] = String(rule[k]);
  out.timeMultipliers = rule.timeMultipliers.map((w) => `${w.from}-${w.to}=${w.bps / 100}`).join('\n');
  out.dispatchRadiiM = rule.dispatchRadiiM.map((m) => m / 1000).join(', ');
  out.notes = rule.notes ?? '';
  return out;
}

/** Parses the form; returns null when it does not make a valid rule. */
export function parseRuleForm(form: FormData, minorUnit: number): PricingRuleInput | null {
  const get = (k: string) => String(form.get(k) ?? '').trim();
  const windows = get('timeMultipliers')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s*=\s*(\d+(?:[.,]\d+)?)$/.exec(l);
      return m ? { from: m[1]!, to: m[2]!, bps: Math.round(Number(m[3]!.replace(',', '.')) * 100) } : null;
    });
  if (windows.some((w) => w === null)) return null;
  const candidate: Record<string, unknown> = {
    timeMultipliers: windows,
    dispatchRadiiM: get('dispatchRadiiM')
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((km) => Math.round(Number(km.replace(',', '.')) * 1000)),
    ...(get('notes') ? { notes: get('notes') } : {}),
  };
  for (const [k] of MONEY_FIELDS) candidate[k] = toMinor(get(k), minorUnit);
  for (const [k] of PERCENT_FIELDS) candidate[k] = Math.round(Number(get(k).replace(',', '.')) * 100);
  for (const [k] of INT_FIELDS) candidate[k] = Number(get(k));
  const parsed = PricingRuleInputSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function ruleInput(r: PricingRuleDto): PricingRuleInput {
  return {
    baseFareMinor: r.baseFareMinor,
    perKmMinor: r.perKmMinor,
    perMinuteMinor: r.perMinuteMinor,
    bookingFeeMinor: r.bookingFeeMinor,
    minimumFareMinor: r.minimumFareMinor,
    floorRatioBps: r.floorRatioBps,
    regulatoryFloorMinor: r.regulatoryFloorMinor,
    maxOfferRatioBps: r.maxOfferRatioBps,
    roundingIncrementMinor: r.roundingIncrementMinor,
    timeMultipliers: r.timeMultipliers,
    dispatchRadiiM: r.dispatchRadiiM,
    ringTimeoutSec: r.ringTimeoutSec,
    maxCandidatesPerRing: r.maxCandidatesPerRing,
    maxCounterOffersPerDriver: r.maxCounterOffersPerDriver,
    counterOfferTtlSec: r.counterOfferTtlSec,
    favoritePriorityWindowSec: r.favoritePriorityWindowSec,
    favoriteMaxPickupM: r.favoriteMaxPickupM,
    ...(r.notes ? { notes: r.notes } : {}),
  };
}
