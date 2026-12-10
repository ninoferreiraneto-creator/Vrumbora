import { z } from 'zod';

export const LatLngSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type LatLng = z.infer<typeof LatLngSchema>;

export const PlaceSchema = LatLngSchema.extend({
  address: z.string().trim().min(1).max(300).optional(),
});
export type PlaceInput = z.infer<typeof PlaceSchema>;

export const FareQuoteRequestSchema = z.object({
  pickup: PlaceSchema,
  dropoff: PlaceSchema,
  /** Omit to get a quote for every category available at the pickup. */
  vehicleCategoryId: z.uuid().optional(),
});
export type FareQuoteRequest = z.infer<typeof FareQuoteRequestSchema>;

export interface FareBreakdownDto {
  baseMinor: number;
  distanceMinor: number;
  timeMinor: number;
  bookingFeeMinor: number;
  rawMinor: number;
  timeMultiplierBps: number;
}

export interface FareQuoteDto {
  quoteId: string;
  vehicleCategoryId: string;
  categoryCode: string;
  categoryName: Record<string, string>;
  seats: number;
  suggestedMinor: number;
  minimumFloorMinor: number;
  maximumOfferMinor: number;
  /** Offers must be multiples of this (cash-friendly amounts). */
  roundingIncrementMinor: number;
  breakdown: FareBreakdownDto;
  expiresAt: string;
}

export interface FareQuoteResponse {
  cityId: string;
  currency: string;
  currencyMinorUnit: number;
  distanceM: number;
  durationS: number;
  routePolyline: string | null;
  quotes: FareQuoteDto[];
}

// ---- Admin: versioned pricing rules -------------------------------------------------

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const minor = z.number().int().min(0).max(1_000_000_000_000);

export const TimeMultiplierSchema = z.object({
  from: HHMM,
  to: HHMM,
  bps: z.number().int().min(5_000).max(30_000),
});

export const PricingRuleInputSchema = z
  .object({
    baseFareMinor: minor,
    perKmMinor: minor,
    perMinuteMinor: minor,
    bookingFeeMinor: minor,
    minimumFareMinor: minor.min(1),
    floorRatioBps: z.number().int().min(1_000).max(10_000),
    regulatoryFloorMinor: minor,
    maxOfferRatioBps: z.number().int().min(10_000).max(50_000),
    roundingIncrementMinor: z.number().int().min(1).max(10_000_000),
    timeMultipliers: z.array(TimeMultiplierSchema).max(12),
    dispatchRadiiM: z.array(z.number().int().min(300).max(50_000)).min(1).max(6),
    ringTimeoutSec: z.number().int().min(5).max(300),
    maxCandidatesPerRing: z.number().int().min(1).max(50),
    /** Counter-offers one driver may make on one ride; 0 turns negotiation off. */
    maxCounterOffersPerDriver: z.number().int().min(0).max(5).default(1),
    /** How long a counter-offer stays open for the passenger. */
    counterOfferTtlSec: z.number().int().min(10).max(120).default(30),
    /** Exclusive head start for the passenger's trusted drivers. */
    favoritePriorityWindowSec: z.number().int().min(10).max(60).default(25),
    /** Trusted drivers further than this from the pickup do not get the head start. */
    favoriteMaxPickupM: z.number().int().min(500).max(20_000).default(5000),
    notes: z.string().trim().max(500).optional(),
  })
  .refine((r) => r.dispatchRadiiM.every((v, i, a) => i === 0 || v > a[i - 1]!), {
    path: ['dispatchRadiiM'],
    message: 'Search rings must grow from the first to the last',
  });
export type PricingRuleInput = z.infer<typeof PricingRuleInputSchema>;

export const CreatePricingRuleSchema = z.object({
  cityId: z.uuid(),
  vehicleCategoryId: z.uuid(),
  rule: PricingRuleInputSchema,
});
export type CreatePricingRule = z.infer<typeof CreatePricingRuleSchema>;

export const PricingRuleStatus = { DRAFT: 'DRAFT', ACTIVE: 'ACTIVE', RETIRED: 'RETIRED' } as const;
export type PricingRuleStatus = (typeof PricingRuleStatus)[keyof typeof PricingRuleStatus];

export interface PricingRuleDto extends PricingRuleInput {
  id: string;
  cityId: string;
  vehicleCategoryId: string;
  categoryCode: string;
  version: number;
  currency: string;
  currencyMinorUnit: number;
  status: PricingRuleStatus;
  notes?: string;
  createdAt: string;
  activatedAt: string | null;
  retiredAt: string | null;
}

export interface PricedCategoryDto {
  vehicleCategoryId: string;
  code: string;
  name: Record<string, string>;
  enabled: boolean;
}

export const SimulateFareSchema = z.object({
  rule: PricingRuleInputSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  distanceKm: z.number().min(0).max(1000),
  durationMin: z.number().min(0).max(1440),
  localTime: HHMM.default('12:00'),
});
export type SimulateFareInput = z.infer<typeof SimulateFareSchema>;

export interface SimulateFareResult {
  suggestedMinor: number;
  minimumFloorMinor: number;
  maximumOfferMinor: number;
  breakdown: FareBreakdownDto;
}
