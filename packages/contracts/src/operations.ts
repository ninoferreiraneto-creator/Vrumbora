import { z } from 'zod';

/* ======================= Support (help requests) ======================= */

export const SUPPORT_CATEGORIES = ['RIDE', 'PAYMENT', 'ACCOUNT', 'DRIVER_APPLICATION', 'LOST_ITEM', 'SAFETY', 'OTHER'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export const SUPPORT_STATUSES = ['OPEN', 'ANSWERED', 'RESOLVED'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

export const CreateTicketSchema = z.object({
  category: z.enum(SUPPORT_CATEGORIES),
  subject: z.string().trim().min(3).max(120),
  body: z.string().trim().min(1).max(2000),
  rideId: z.uuid().optional(),
});
export type CreateTicketInput = z.infer<typeof CreateTicketSchema>;

export const TicketReplySchema = z.object({ body: z.string().trim().min(1).max(2000) });
export type TicketReplyInput = z.infer<typeof TicketReplySchema>;

export interface SupportMessageDto {
  id: string;
  /** USER = the customer, ADMIN = the support team (staff names are never shown to customers). */
  author: 'USER' | 'ADMIN';
  body: string;
  createdAt: string;
}

export interface SupportTicketDto {
  id: string;
  role: 'PASSENGER' | 'DRIVER';
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  rideId: string | null;
  lastMessageAt: string;
  createdAt: string;
  resolvedAt: string | null;
  messages: SupportMessageDto[];
}

export const AdminTicketsQuerySchema = z.object({
  status: z.enum(['OPEN', 'ANSWERED', 'RESOLVED', 'ACTIVE', 'ALL']).default('ACTIVE'),
  category: z.enum(SUPPORT_CATEGORIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
export type AdminTicketsQuery = z.infer<typeof AdminTicketsQuerySchema>;

export interface AdminTicketListItem {
  id: string;
  category: SupportCategory;
  subject: string;
  status: SupportStatus;
  role: 'PASSENGER' | 'DRIVER';
  userName: string;
  lastMessageAt: string;
  createdAt: string;
  assignedTo: string | null;
}

export interface AdminTicketListResponse {
  items: AdminTicketListItem[];
  total: number;
  page: number;
  pageSize: number;
  openCount: number;
}

export interface AdminTicketDetail extends Omit<SupportTicketDto, 'messages'> {
  userId: string;
  userName: string;
  userPhone: string | null;
  assignedTo: string | null;
  messages: (SupportMessageDto & { staffName: string | null })[];
}

export const AdminTicketActionSchema = z.object({
  /** REPLY sends a message (and marks ANSWERED unless resolve is set). */
  body: z.string().trim().min(1).max(2000).optional(),
  resolve: z.boolean().default(false),
});
export type AdminTicketActionInput = z.infer<typeof AdminTicketActionSchema>;

/* ======================= Promotions ======================= */

export const PromoCodeSchema = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{3,20}$/));

export const ValidatePromoSchema = z.object({ code: PromoCodeSchema, quoteId: z.uuid().optional() });
export type ValidatePromoInput = z.infer<typeof ValidatePromoSchema>;

export interface PromoPreviewDto {
  code: string;
  description: string | null;
  kind: 'PERCENT' | 'FIXED';
  /** Basis points for PERCENT, minor units for FIXED. */
  value: number;
  maxDiscountMinor: number | null;
  minFareMinor: number | null;
  currency: string;
  currencyMinorUnit: number;
  endsAt: string;
  /** With a quote: the discount at the suggested price. */
  estimatedDiscountMinor: number | null;
}

export const AdminPromoSchema = z
  .object({
    countryId: z.uuid(),
    code: PromoCodeSchema,
    description: z.string().trim().max(200).optional(),
    kind: z.enum(['PERCENT', 'FIXED']),
    value: z.number().int().positive(),
    maxDiscountMinor: z.number().int().positive().nullable().default(null),
    minFareMinor: z.number().int().min(0).nullable().default(null),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    maxRedemptions: z.number().int().positive().nullable().default(null),
    perUserLimit: z.number().int().positive().default(1),
    firstRideOnly: z.boolean().default(false),
  })
  .refine((p) => p.kind !== 'PERCENT' || p.value <= 10000, { path: ['value'], message: 'At most 100 %' })
  .refine((p) => new Date(p.startsAt) < new Date(p.endsAt), { path: ['endsAt'], message: 'Must be after the start' });
export type AdminPromoInput = z.infer<typeof AdminPromoSchema>;

export interface AdminPromoDto {
  id: string;
  countryId: string;
  countryIso2: string;
  currency: string;
  currencyMinorUnit: number;
  code: string;
  description: string | null;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  maxDiscountMinor: number | null;
  minFareMinor: number | null;
  startsAt: string;
  endsAt: string;
  maxRedemptions: number | null;
  perUserLimit: number;
  firstRideOnly: boolean;
  active: boolean;
  redemptionCount: number;
  appliedCount: number;
  totalDiscountMinor: number;
}

/* ======================= Reports ======================= */

export const ReportQuerySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  cityId: z.uuid().optional(),
});
export type ReportQuery = z.infer<typeof ReportQuerySchema>;

export interface ReportMoney {
  currency: string;
  currencyMinorUnit: number;
  grossFareMinor: number;
  commissionMinor: number;
  promoCostMinor: number;
  creditsUsedMinor: number;
  averageFareMinor: number;
}

export interface ReportDay {
  date: string;
  requested: number;
  completed: number;
  cancelled: number;
  noDrivers: number;
}

export interface ReportSummary {
  from: string;
  to: string;
  cityId: string | null;
  /** IANA zone of the calendar days used (the cities' own zone; UTC when they differ). */
  timezone: string;
  rides: {
    requested: number;
    completed: number;
    cancelledByPassenger: number;
    cancelledByDriver: number;
    cancelledOther: number;
    noDriversFound: number;
    /** Completed ÷ requested, 0–1. */
    completionRate: number;
    averageDistanceKm: number | null;
    /** Seconds from acceptance to the driver arriving. */
    averagePickupWaitS: number | null;
    viaTrustedDriver: number;
    viaNegotiation: number;
  };
  money: ReportMoney[];
  people: {
    newPassengers: number;
    driversApproved: number;
    activeDrivers: number;
    activePassengers: number;
  };
  safety: {
    sos: number;
    reports: number;
    averageDriverRating: number | null;
    pinLocks: number;
  };
  support: { opened: number; resolved: number };
  days: ReportDay[];
}

/* ======================= Privacy & audit ======================= */

export const DeleteAccountSchema = z.object({
  /** The user types this word to confirm (any case). */
  confirm: z.string().trim(),
  /** The person accepts losing unused credits (they cannot be cashed out). */
  forfeitCredits: z.boolean().default(false),
});

export interface AdminAuditItem {
  id: string;
  actorType: 'ADMIN' | 'USER' | 'SYSTEM';
  actorName: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  before: unknown;
  after: unknown;
  metadata: unknown;
  createdAt: string;
}

export const AdminAuditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  entityId: z.string().trim().max(80).optional(),
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type AdminAuditQuery = z.infer<typeof AdminAuditQuerySchema>;

export interface AdminAuditResponse {
  items: AdminAuditItem[];
  nextCursor: string | null;
}

/* ======================= Demo environments ======================= */

/** A sign-in code shown to super admins in demo environments instead of an SMS. */
export interface DemoOtpCodeDto {
  phoneE164: string;
  code: string;
  sentAt: string;
  expiresAt: string;
}
