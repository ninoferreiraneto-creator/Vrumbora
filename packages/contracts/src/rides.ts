import { z } from 'zod';
import type { ChangeTransferDto } from './wallet.js';
import { LatLngSchema } from './pricing.js';

export const RideStatus = {
  SEARCHING: 'SEARCHING',
  DRIVER_ASSIGNED: 'DRIVER_ASSIGNED',
  DRIVER_ARRIVED: 'DRIVER_ARRIVED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  NO_DRIVERS_FOUND: 'NO_DRIVERS_FOUND',
} as const;
export type RideStatus = (typeof RideStatus)[keyof typeof RideStatus];
export const RIDE_STATUSES = Object.values(RideStatus) as [RideStatus, ...RideStatus[]];
export const ACTIVE_RIDE_STATUSES: readonly RideStatus[] = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'];

/** Phase 4 is cash only; cards and credits arrive with the wallet (Phase 7). */
export const PaymentMethod = { CASH: 'CASH' } as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const CreateRideSchema = z.object({
  quoteId: z.uuid(),
  /** Passenger's price, between the quote's floor and maximum. */
  offerMinor: z.number().int().positive(),
  paymentMethod: z.enum(['CASH']).default('CASH'),
  /** Pay part of the fare with wallet credits (where the country enabled credits). */
  applyCredits: z.boolean().default(false),
  /** Optional promotion code (Phase 9). */
  promoCode: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/))
    .optional(),
});
export type CreateRideInput = z.infer<typeof CreateRideSchema>;

export const CancelRideSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});
export type CancelRideInput = z.infer<typeof CancelRideSchema>;

export interface RidePlaceDto {
  lat: number;
  lng: number;
  address: string | null;
}

export interface RideDriverDto {
  firstName: string | null;
  /** Shown only to the passenger of an active ride, so they can call the driver. */
  phoneE164: string | null;
  vehicle: { make: string; model: string; color: string; year: number; plateNumber: string } | null;
  location: { lat: number; lng: number; heading: number | null; at: string } | null;
  /** Average stars (1–5) once the driver has ratings. */
  ratingAvg: number | null;
}

export interface RideDto {
  id: string;
  status: RideStatus;
  cityId: string;
  vehicleCategoryId: string;
  categoryName: Record<string, string>;
  pickup: RidePlaceDto;
  dropoff: RidePlaceDto;
  distanceM: number;
  durationS: number;
  routePolyline: string | null;
  currency: string;
  currencyMinorUnit: number;
  /** Offers and raises move in this step. */
  roundingIncrementMinor: number;
  suggestedMinor: number;
  minimumFloorMinor: number;
  maximumOfferMinor: number;
  offerMinor: number;
  agreedFareMinor: number | null;
  paymentMethod: PaymentMethod;
  requestedAt: string;
  searchExpiresAt: string | null;
  /** While searching: trusted drivers first, then everyone nearby. */
  dispatchPhase: 'PRIORITY_FAVORITES' | 'PUBLIC_DISPATCH' | null;
  /** End of the trusted drivers' head start (PRIORITY_FAVORITES only). */
  priorityEndsAt: string | null;
  assignedVia: 'FAVORITE_PRIORITY' | 'PUBLIC_ACCEPT' | 'COUNTER_OFFER' | null;
  assignedAt: string | null;
  arrivedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: 'PASSENGER' | 'DRIVER' | 'SYSTEM' | 'ADMIN' | null;
  cancellationReason: string | null;
  actualDistanceM: number | null;
  actualDurationS: number | null;
  /** Your role in this ride. */
  viewer: 'PASSENGER' | 'DRIVER';
  driver: RideDriverDto | null;
  passenger: { firstName: string | null; phoneE164: string | null } | null;
  /** Safety PIN: the passenger sees the code until the trip starts. */
  startPin: string | null;
  /** Driver: the trip needs the passenger's PIN to start. */
  pinRequired: boolean;
  /** The viewer's own rating of this ride, once given (stars). */
  myRating: number | null;
  /** Phase 7: the passenger asked to pay part of the fare with wallet credits. */
  applyCredits: boolean;
  /** Set when the ride completes: credits used and the cash the driver collects. */
  creditsAppliedMinor: number | null;
  cashPayableMinor: number | null;
  /** Promotion on this ride: the code while active, the discount once completed. */
  promo: { code: string; discountMinor: number | null; status: 'RESERVED' | 'APPLIED' | 'RELEASED' } | null;
  /** "Change as credits" for this ride, if the driver proposed it. */
  change: ChangeTransferDto | null;
}

export interface ActiveRideResponse {
  ride: RideDto | null;
}

/** What a nearby driver sees before accepting. */
export interface RideRequestDto {
  rideId: string;
  pickup: RidePlaceDto;
  dropoff: RidePlaceDto;
  distanceToPickupM: number;
  tripDistanceM: number;
  tripDurationS: number;
  offerMinor: number;
  currency: string;
  currencyMinorUnit: number;
  categoryName: Record<string, string>;
  passengerFirstName: string | null;
  notifiedAt: string;
  /** This passenger saved you as a trusted driver (you got a head start). */
  isFavorite: boolean;
  /** Negotiation: a counter-offer must be above offerMinor, at most this, in steps of roundingIncrementMinor. */
  maximumOfferMinor: number;
  roundingIncrementMinor: number;
  /** Counter-offers you can still make on this ride (0 = accept or decline only). */
  countersLeft: number;
  /** Your latest counter-offer on this ride, if any. */
  myCounter: { id: string; amountMinor: number; status: OfferStatus; expiresAt: string } | null;
}

// ---- Negotiation (Phase 5) -------------------------------------------------------------

export const OfferStatus = {
  ACTIVE: 'ACTIVE',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  EXPIRED: 'EXPIRED',
  WITHDRAWN: 'WITHDRAWN',
  SUPERSEDED: 'SUPERSEDED',
} as const;
export type OfferStatus = (typeof OfferStatus)[keyof typeof OfferStatus];
export type OfferKind = 'PASSENGER_OFFER' | 'PASSENGER_RAISE' | 'DRIVER_COUNTER';

/** Passenger raises their offer while searching; driver proposes a higher price. */
export const OfferAmountSchema = z.object({ amountMinor: z.number().int().positive() });
export type OfferAmountInput = z.infer<typeof OfferAmountSchema>;

/** A driver's counter-offer, as the passenger sees it. */
export interface RideOfferDto {
  id: string;
  rideId: string;
  amountMinor: number;
  status: OfferStatus;
  expiresAt: string;
  createdAt: string;
  distanceToPickupM: number | null;
  driver: {
    firstName: string | null;
    vehicle: { make: string; model: string; color: string; year: number } | null;
    /** One of your trusted drivers. */
    isFavorite: boolean;
  };
}

// ---- Driver availability & location -------------------------------------------------

export const DriverAvailabilitySchema = z.object({
  online: z.boolean(),
  /** Current position; required to go online so the driver is findable at once. */
  location: LatLngSchema.optional(),
});
export type DriverAvailabilityInput = z.infer<typeof DriverAvailabilitySchema>;

export interface DriverAvailabilityDto {
  online: boolean;
  cityId: string | null;
  vehicleCategoryIds: string[];
  onRideId: string | null;
}

export const LocationPointSchema = LatLngSchema.extend({
  heading: z.number().min(0).max(360).optional(),
  speed: z.number().min(0).max(100).optional(),
  accuracy: z.number().min(0).max(10_000).optional(),
  /** Device time of the fix (ISO 8601). */
  at: z.iso.datetime({ offset: true }),
});
export type LocationPoint = z.infer<typeof LocationPointSchema>;

export const LocationBatchSchema = z.object({
  points: z.array(LocationPointSchema).min(1).max(50),
});
export type LocationBatchInput = z.infer<typeof LocationBatchSchema>;

// ---- Admin -----------------------------------------------------------------------------

export const AdminRidesQuerySchema = z.object({
  cityId: z.uuid().optional(),
  status: z.enum(RIDE_STATUSES).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminRidesQuery = z.infer<typeof AdminRidesQuerySchema>;

export interface AdminRideListItem {
  id: string;
  status: RideStatus;
  cityId: string;
  categoryCode: string;
  passengerName: string | null;
  driverName: string | null;
  currency: string;
  currencyMinorUnit: number;
  offerMinor: number;
  agreedFareMinor: number | null;
  distanceM: number;
  requestedAt: string;
}

export interface AdminRideListResponse {
  items: AdminRideListItem[];
  nextCursor: string | null;
}

export const AdminCancelRideSchema = z.object({ reason: z.string().trim().min(3).max(300) });
export type AdminCancelRideInput = z.infer<typeof AdminCancelRideSchema>;

export interface AdminRideDetail {
  ride: RideDto;
  passengerUserId: string;
  passengerName: string | null;
  driverProfileId: string | null;
  pricingRuleId: string;
  pricingRuleVersion: number;
  history: { fromStatus: string | null; toStatus: string; actorType: string; createdAt: string; metadata: Record<string, unknown> }[];
  offers: { kind: OfferKind; amountMinor: number; status: OfferStatus; driverName: string | null; createdAt: string; closedAt: string | null }[];
  attempts: { driverProfileId: string; driverName: string | null; phase: string; ring: number; radiusM: number; distanceM: number; notifiedAt: string; response: string | null; respondedAt: string | null }[];
}
