/** Pure promotion arithmetic (unit-tested). Integer minor units only. */
export interface PromoTerms {
  kind: 'PERCENT' | 'FIXED';
  value: number;
  maxDiscountMinor: number | null;
  minFareMinor: number | null;
}

/** The discount on a fare: never more than the fare, the cap, nor anything under the minimum fare. */
export function promoDiscount(fareMinor: number, p: PromoTerms): number {
  if (fareMinor <= 0) return 0;
  if (p.minFareMinor !== null && fareMinor < p.minFareMinor) return 0;
  const raw = p.kind === 'PERCENT' ? Number((BigInt(fareMinor) * BigInt(p.value) + 5000n) / 10000n) : p.value;
  return Math.max(0, Math.min(raw, fareMinor, p.maxDiscountMinor ?? Number.MAX_SAFE_INTEGER));
}
