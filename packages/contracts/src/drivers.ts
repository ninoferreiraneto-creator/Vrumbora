import { z } from 'zod';
import type { DriverStatus } from './enums.js';

export const DocumentStatus = {
  PENDING_UPLOAD: 'PENDING_UPLOAD',
  PENDING_REVIEW: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  SUPERSEDED: 'SUPERSEDED',
} as const;
export type DocumentStatus = (typeof DocumentStatus)[keyof typeof DocumentStatus];

export const VehicleStatus = {
  PENDING_REVIEW: 'PENDING_REVIEW',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  INACTIVE: 'INACTIVE',
} as const;
export type VehicleStatus = (typeof VehicleStatus)[keyof typeof VehicleStatus];

export const KYC_UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

/** Fixed colour codes, so rules like "Black category = black cars" work in every language. */
export const VEHICLE_COLORS = [
  'BLACK', 'WHITE', 'SILVER', 'GREY', 'BLUE', 'RED', 'GREEN', 'YELLOW', 'ORANGE', 'BROWN', 'BEIGE', 'OTHER',
] as const;
export type VehicleColor = (typeof VEHICLE_COLORS)[number];

const uuid = z.uuid();
const isoDate = z.iso.date();

// --- Applicant (mobile) ------------------------------------------------------

export const StartDriverApplicationSchema = z.object({ cityId: uuid });
export type StartDriverApplicationDto = z.infer<typeof StartDriverApplicationSchema>;

export const AddVehicleSchema = z.object({
  vehicleCategoryId: uuid,
  make: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(60),
  year: z.number().int().min(1950).max(2100),
  color: z.enum(VEHICLE_COLORS),
  plateNumber: z
    .string()
    .trim()
    .min(2)
    .max(15)
    .regex(/^[A-Za-z0-9 -]+$/, 'Letters, digits, spaces and dashes only'),
});
export type AddVehicleDto = z.infer<typeof AddVehicleSchema>;

export const RequestDocumentUploadSchema = z.object({
  documentTypeId: uuid,
  vehicleId: uuid.optional(),
  contentType: z.enum(KYC_UPLOAD_CONTENT_TYPES),
  sizeBytes: z.number().int().positive(),
});
export type RequestDocumentUploadDto = z.infer<typeof RequestDocumentUploadSchema>;

export const CompleteDocumentUploadSchema = z.object({ expiresOn: isoDate.optional() });
export type CompleteDocumentUploadDto = z.infer<typeof CompleteDocumentUploadSchema>;

export interface DocumentUploadTicket {
  documentId: string;
  upload: { url: string; method: 'PUT'; headers: Record<string, string>; expiresAt: string };
}

export interface DocumentTypeDto {
  id: string;
  code: string;
  appliesTo: 'DRIVER' | 'VEHICLE';
  name: Record<string, string>;
  required: boolean;
  requiresExpiry: boolean;
  vehicleCategoryIds: string[] | null;
  /** Accepted file types; null = any of KYC_UPLOAD_CONTENT_TYPES. */
  contentTypes: string[] | null;
}

export interface DriverDocumentDto {
  id: string;
  documentTypeId: string;
  vehicleId: string | null;
  status: DocumentStatus;
  contentType: string;
  sizeBytes: number;
  expiresOn: string | null;
  rejectionReason: string | null;
  uploadedAt: string | null;
  reviewedAt: string | null;
}

export interface VehicleDto {
  id: string;
  vehicleCategoryId: string;
  make: string;
  model: string;
  year: number;
  color: string;
  plateNumber: string;
  status: VehicleStatus;
  rejectionReason: string | null;
  /** Categories in this city the vehicle currently qualifies for (same body type, age, colour, make). */
  eligibleCategoryIds: string[];
  /** First day the vehicle is too old for its category (YYYY-MM-DD), or null if no age limit. */
  agesOutOn: string | null;
}

export interface VehicleCategoryDto {
  id: string;
  code: string;
  kind: 'CAR' | 'MOTO' | 'VAN';
  name: Record<string, string>;
  seats: number;
  /** Rolling age limit in years (current year − model year); null = none. */
  maxVehicleAgeYears: number | null;
  /** Oldest model year accepted right now (derived from maxVehicleAgeYears). */
  minModelYear: number | null;
  allowedColors: VehicleColor[] | null;
  allowedMakes: string[] | null;
}

/** One line of the applicant's checklist. */
export interface RequirementDto {
  documentType: DocumentTypeDto;
  vehicleId: string | null;
  /** Latest relevant document (any status), or null if never uploaded. */
  document: DriverDocumentDto | null;
  satisfied: boolean;
}

export interface DriverApplicationDto {
  profile: {
    id: string;
    cityId: string;
    status: DriverStatus;
    decisionReason: string | null;
    submittedAt: string | null;
    approvedAt: string | null;
    activeVehicleId: string | null;
  };
  vehicles: VehicleDto[];
  requirements: RequirementDto[];
  vehicleCategories: VehicleCategoryDto[];
  /** True when the application can be submitted for review now. */
  canSubmit: boolean;
  /** Human-readable codes of what is missing, e.g. "DOCUMENT:DRIVER_LICENSE", "VEHICLE". */
  missing: string[];
  editable: boolean;
}

export interface ServedCityDto {
  id: string;
  countryIso2: string;
  name: Record<string, string>;
}

// --- Admin (KYC review) ------------------------------------------------------

export const ReviewItemSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reason: z.string().trim().min(3).max(500).optional(),
  })
  .refine((v) => v.decision === 'APPROVE' || !!v.reason, {
    message: 'A reason is required when rejecting',
    path: ['reason'],
  });
export type ReviewItemDto = z.infer<typeof ReviewItemSchema>;

export const DriverDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REQUEST_CHANGES', 'REJECT']),
    reason: z.string().trim().min(3).max(1000).optional(),
  })
  .refine((v) => v.decision === 'APPROVE' || !!v.reason, {
    message: 'A reason is required unless approving',
    path: ['reason'],
  });
export type DriverDecisionDto = z.infer<typeof DriverDecisionSchema>;

export const SuspendDriverSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
export type SuspendDriverDto = z.infer<typeof SuspendDriverSchema>;

export const AdminDriverListQuerySchema = z.object({
  status: z
    .enum(['DRAFT', 'PENDING_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'SUSPENDED', 'REJECTED'])
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type AdminDriverListQuery = z.infer<typeof AdminDriverListQuerySchema>;

export interface AdminDriverListItem {
  id: string;
  userId: string;
  fullName: string | null;
  phoneE164: string;
  cityId: string;
  cityName: Record<string, string>;
  status: DriverStatus;
  submittedAt: string | null;
  updatedAt: string;
}

export interface AdminDriverListResponse {
  items: AdminDriverListItem[];
  nextCursor: string | null;
}

export interface AdminDriverDetail {
  application: DriverApplicationDto;
  user: { id: string; phoneE164: string; firstName: string | null; lastName: string | null; createdAt: string };
  city: { id: string; name: Record<string, string>; countryIso2: string };
  /** Whether every requirement is approved and a vehicle is approved (APPROVE is allowed). */
  approvable: boolean;
  blockers: string[];
  history: { action: string; at: string; actorType: string; actorId: string | null; metadata: unknown }[];
}
