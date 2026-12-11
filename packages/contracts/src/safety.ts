import { z } from 'zod';
import { LatLngSchema } from './pricing.js';
import type { RideStatus } from './rides.js';

// ---- Notifications (in-app inbox + push) ------------------------------------------------

/** Texts are i18n keys + params: each device shows them in its own language. */
export interface NotificationDto {
  id: string;
  type: string;
  titleKey: string;
  bodyKey: string;
  params: Record<string, string | number>;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

export const NotificationsQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type NotificationsQuery = z.infer<typeof NotificationsQuerySchema>;

export interface NotificationListResponse {
  items: NotificationDto[];
  unread: number;
  nextCursor: string | null;
}

/** A device's push token (Expo push token in the mobile app). */
export const RegisterDeviceSchema = z.object({
  platform: z.enum(['ios', 'android']),
  token: z.string().trim().min(10).max(300),
  appVersion: z.string().max(40).optional(),
});
export type RegisterDeviceInput = z.infer<typeof RegisterDeviceSchema>;

export const UnregisterDeviceSchema = z.object({ token: z.string().trim().min(10).max(300) });
export type UnregisterDeviceInput = z.infer<typeof UnregisterDeviceSchema>;

// ---- Ratings ----------------------------------------------------------------------------

/** Quick tags. Positive tags go with 4–5 stars, the rest with 1–3 (not enforced: people differ). */
export const DRIVER_RATING_TAGS = [
  'SAFE_DRIVING',
  'CLEAN_CAR',
  'FRIENDLY',
  'ON_TIME',
  'GOOD_ROUTE',
  'UNSAFE_DRIVING',
  'RUDE',
  'LATE',
  'DIRTY_CAR',
  'WRONG_ROUTE',
] as const;
export const PASSENGER_RATING_TAGS = ['RESPECTFUL', 'ON_TIME', 'CLEAR_PICKUP', 'RUDE', 'LATE', 'MESSY'] as const;
export type RatingTag = (typeof DRIVER_RATING_TAGS)[number] | (typeof PASSENGER_RATING_TAGS)[number];

export const RateRideSchema = z.object({
  stars: z.number().int().min(1).max(5),
  tags: z
    .array(z.enum([...new Set([...DRIVER_RATING_TAGS, ...PASSENGER_RATING_TAGS])] as [RatingTag, ...RatingTag[]]))
    .max(6)
    .default([]),
  comment: z.string().trim().max(500).optional(),
});
export type RateRideInput = z.infer<typeof RateRideSchema>;

export interface RatingDto {
  rideId: string;
  stars: number;
  tags: RatingTag[];
  comment: string | null;
  createdAt: string;
}

// ---- Safety settings and PIN -------------------------------------------------------------

export interface SafetySettingsDto {
  /** Ask the driver for a 4-digit code before the trip can start. */
  safetyPinEnabled: boolean;
}
export const UpdateSafetySettingsSchema = z.object({ safetyPinEnabled: z.boolean() });
export type UpdateSafetySettingsInput = z.infer<typeof UpdateSafetySettingsSchema>;

/** Driver starts the trip; `pin` is required when the ride shows `pinRequired`. */
export const StartRideSchema = z.object({ pin: z.string().regex(/^[0-9]{4}$/).optional() });
export type StartRideInput = z.infer<typeof StartRideSchema>;

/** After this many wrong PINs the trip cannot start and the safety team is alerted. */
export const MAX_PIN_ATTEMPTS = 5;

// ---- Incidents (SOS and reports) ----------------------------------------------------------

export const IncidentType = {
  SOS: 'SOS',
  ACCIDENT: 'ACCIDENT',
  HARASSMENT: 'HARASSMENT',
  ROUTE_DEVIATION: 'ROUTE_DEVIATION',
  UNSAFE_DRIVING: 'UNSAFE_DRIVING',
  PIN_FAILURES: 'PIN_FAILURES',
  OTHER: 'OTHER',
} as const;
export type IncidentType = (typeof IncidentType)[keyof typeof IncidentType];
export const REPORTABLE_INCIDENT_TYPES = ['ACCIDENT', 'HARASSMENT', 'ROUTE_DEVIATION', 'UNSAFE_DRIVING', 'OTHER'] as const;

export type IncidentSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type IncidentStatus = 'OPEN' | 'ACKNOWLEDGED' | 'ESCALATED' | 'RESOLVED';

export const SosSchema = z.object({
  rideId: z.uuid().optional(),
  location: LatLngSchema.optional(),
});
export type SosInput = z.infer<typeof SosSchema>;

export const SosLocationSchema = z.object({ location: LatLngSchema });
export type SosLocationInput = z.infer<typeof SosLocationSchema>;

export const ReportIncidentSchema = z.object({
  rideId: z.uuid().optional(),
  type: z.enum(REPORTABLE_INCIDENT_TYPES),
  description: z.string().trim().min(5).max(2000),
  location: LatLngSchema.optional(),
});
export type ReportIncidentInput = z.infer<typeof ReportIncidentSchema>;

/** What the person who raised an incident sees about it. */
export interface MyIncidentDto {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  rideId: string | null;
  contactsNotified: number;
  /** For an SOS during a ride: the live link sent to the trusted circle. */
  shareUrl: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

// ---- Trip sharing ------------------------------------------------------------------------

export const CreateTripShareSchema = z.object({
  /** Trusted contacts (accepted, with the app) who also get it in their inbox. */
  trustedContactIds: z.array(z.uuid()).max(10).default([]),
});
export type CreateTripShareInput = z.infer<typeof CreateTripShareSchema>;

export interface TripShareDto {
  id: string;
  /** Only returned once, when created: the server keeps only a hash of the token. */
  url: string | null;
  notified: number;
  createdAt: string;
  revokedAt: string | null;
}

/** The public live view of a shared trip: no phone numbers, no passenger identity. */
export interface PublicTripDto {
  status: RideStatus;
  passengerFirstName: string | null;
  driver: {
    firstName: string | null;
    vehicle: { make: string; model: string; color: string; plateNumber: string } | null;
    location: { lat: number; lng: number; at: string } | null;
  } | null;
  pickup: { lat: number; lng: number; address: string | null };
  dropoff: { lat: number; lng: number; address: string | null };
  startedAt: string | null;
  completedAt: string | null;
  /** The traveller pressed SOS and the alert is still open. */
  sosActive: boolean;
  /** Until when this link keeps working (null while the ride is active). */
  expiresAt: string | null;
}

// ---- Admin -------------------------------------------------------------------------------

export const AdminIncidentsQuerySchema = z.object({
  status: z.enum(['ACTIVE', 'OPEN', 'ACKNOWLEDGED', 'ESCALATED', 'RESOLVED', 'ALL']).default('ACTIVE'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminIncidentsQuery = z.infer<typeof AdminIncidentsQuerySchema>;

export interface AdminIncidentListItem {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  status: IncidentStatus;
  reporterName: string;
  reporterRole: 'PASSENGER' | 'DRIVER';
  cityName: Record<string, string> | null;
  rideId: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
}

export interface AdminIncidentListResponse {
  items: AdminIncidentListItem[];
  nextCursor: string | null;
  openSos: number;
}

export interface AdminIncidentDetail extends AdminIncidentListItem {
  description: string | null;
  reporterPhone: string;
  location: { lat: number; lng: number } | null;
  contactsNotified: number;
  contactsNotifiedAt: string | null;
  resolvedAt: string | null;
  ride: {
    id: string;
    status: RideStatus;
    pickupAddress: string | null;
    dropoffAddress: string | null;
    passengerName: string | null;
    passengerPhone: string;
    driverName: string | null;
    driverPhone: string | null;
    vehicle: string | null;
    driverLocation: { lat: number; lng: number; at: string } | null;
  } | null;
  timeline: { action: string; adminName: string | null; note: string | null; at: string }[];
}

export const AdminIncidentActionSchema = z
  .object({
    action: z.enum(['ACKNOWLEDGE', 'ESCALATE', 'RESOLVE', 'NOTE']),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((v) => (v.action === 'RESOLVE' || v.action === 'NOTE' ? (v.note?.length ?? 0) >= 3 : true), {
    message: 'A note is required to resolve an incident or add a note',
    path: ['note'],
  });
export type AdminIncidentActionInput = z.infer<typeof AdminIncidentActionSchema>;
