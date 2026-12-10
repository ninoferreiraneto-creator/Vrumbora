import { z } from 'zod';

// ---- Trusted drivers ---------------------------------------------------------------------

export type FavoriteSource = 'OWN_RIDE' | 'SHARED_BY_CONTACT';

/** A driver the passenger trusts. Never includes the driver's phone number or position. */
export interface FavoriteDriverDto {
  id: string;
  firstName: string | null;
  vehicle: { make: string; model: string; color: string } | null;
  nickname: string | null;
  source: FavoriteSource;
  /** Who recommended this driver, for shared favourites. */
  sharedByName: string | null;
  /** Coarse availability only: online and free right now (no location). */
  online: boolean;
  /** The driver no longer takes priority requests from favourites. */
  paused: boolean;
  createdAt: string;
}

export const UpdateFavoriteSchema = z.object({ nickname: z.string().trim().min(1).max(40).nullable() });
export type UpdateFavoriteInput = z.infer<typeof UpdateFavoriteSchema>;

export const ShareFavoriteSchema = z.object({ trustedContactId: z.uuid() });
export type ShareFavoriteInput = z.infer<typeof ShareFavoriteSchema>;

/** A trusted driver someone in your circle recommended to you. */
export interface FavoriteShareDto {
  id: string;
  fromName: string;
  driver: { firstName: string | null; vehicle: { make: string; model: string; color: string } | null };
  createdAt: string;
}

export const RespondSchema = z.object({ accept: z.boolean() });
export type RespondInput = z.infer<typeof RespondSchema>;

// ---- Trusted circle ----------------------------------------------------------------------

export const Relationship = { FAMILY: 'FAMILY', FRIEND: 'FRIEND', OTHER: 'OTHER' } as const;
export type Relationship = (typeof Relationship)[keyof typeof Relationship];

export const TRUSTED_CONTACTS_MAX = 10;

export const CreateTrustedContactSchema = z.object({
  phone: z.string().trim().min(6).max(20),
  displayName: z.string().trim().min(1).max(60),
  relationship: z.enum(['FAMILY', 'FRIEND', 'OTHER']),
  canReceiveSos: z.boolean().default(true),
  canReceiveTripShares: z.boolean().default(true),
  canReceiveFavoriteShares: z.boolean().default(true),
});
export type CreateTrustedContactInput = z.infer<typeof CreateTrustedContactSchema>;

export const UpdateTrustedContactSchema = CreateTrustedContactSchema.omit({ phone: true }).partial();
export type UpdateTrustedContactInput = z.infer<typeof UpdateTrustedContactSchema>;

export interface TrustedContactDto {
  id: string;
  displayName: string;
  phoneE164: string;
  relationship: Relationship;
  canReceiveSos: boolean;
  canReceiveTripShares: boolean;
  canReceiveFavoriteShares: boolean;
  /** PENDING until the contact accepts in their own app (SOS SMS works either way). */
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
}

/** Someone asked you to be in their trusted circle. */
export interface TrustedContactInvitationDto {
  id: string;
  ownerName: string;
  relationship: Relationship;
  createdAt: string;
}

export interface TrustedCircleResponse {
  contacts: TrustedContactDto[];
  invitations: TrustedContactInvitationDto[];
}

// ---- Driver side ---------------------------------------------------------------------------

export const DriverPreferencesSchema = z.object({
  acceptsFavorites: z.boolean().optional(),
  acceptsSharedFavorites: z.boolean().optional(),
});
export type DriverPreferencesInput = z.infer<typeof DriverPreferencesSchema>;

export interface DriverPreferencesDto {
  /** Passengers may save you as a trusted driver and give you a head start on their requests. */
  acceptsFavorites: boolean;
  /** Those passengers may recommend you to their family and friends. */
  acceptsSharedFavorites: boolean;
  /** How many passengers have you as a trusted driver. */
  favoritedBy: number;
}
