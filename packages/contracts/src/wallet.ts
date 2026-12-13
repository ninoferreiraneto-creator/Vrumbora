import { z } from 'zod';

/**
 * Phase 7 — wallet, credits and "instant digital change".
 * Money is always integer minor units + ISO 4217 currency. A positive balance means the
 * platform owes the holder; a negative driver balance is commission the driver owes.
 */

/** Two-sided change: the passenger has this long to confirm before it needs an operator. */
export const CHANGE_CONFIRM_WINDOW_MIN = 10;
/** Velocity rule: change proposals a driver may make in 24 hours. */
export const MAX_CHANGE_PROPOSALS_PER_DAY = 20;

export const ChangeStatus = {
  PROPOSED: 'PROPOSED',
  CONFIRMED: 'CONFIRMED',
  DISPUTED: 'DISPUTED',
  EXPIRED: 'EXPIRED',
  REJECTED: 'REJECTED',
} as const;
export type ChangeStatus = (typeof ChangeStatus)[keyof typeof ChangeStatus];
export const CHANGE_STATUSES = Object.values(ChangeStatus) as [ChangeStatus, ...ChangeStatus[]];

export const LedgerEntryKind = {
  COMMISSION: 'COMMISSION',
  TAX_ON_COMMISSION: 'TAX_ON_COMMISSION',
  CREDITS_REDEEMED: 'CREDITS_REDEEMED',
  CREDITS_REDEEMED_COMPENSATION: 'CREDITS_REDEEMED_COMPENSATION',
  CHANGE_RECEIVED: 'CHANGE_RECEIVED',
  CHANGE_ISSUED: 'CHANGE_ISSUED',
  DRIVER_PAYMENT: 'DRIVER_PAYMENT',
  DRIVER_PAYOUT: 'DRIVER_PAYOUT',
  ADJUSTMENT: 'ADJUSTMENT',
  REVERSAL: 'REVERSAL',
  PROMO_DISCOUNT: 'PROMO_DISCOUNT',
} as const;
export type LedgerEntryKind = (typeof LedgerEntryKind)[keyof typeof LedgerEntryKind];

export interface ChangeTransferDto {
  id: string;
  rideId: string;
  currency: string;
  currencyMinorUnit: number;
  cashPayableMinor: number;
  cashReceivedMinor: number;
  changeAmountMinor: number;
  status: ChangeStatus;
  proposedAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  /** Shown to the passenger so they can recognise the trip. */
  driverFirstName: string | null;
}

export interface WalletTransactionDto {
  id: string;
  kind: LedgerEntryKind;
  amountMinor: number;
  balanceAfterMinor: number;
  rideId: string | null;
  createdAt: string;
}

export interface WalletBalanceDto {
  currency: string;
  currencyMinorUnit: number;
  balanceMinor: number;
}

export interface WalletDto {
  /** Credits are offered in the passenger's home country only where the operator enabled them. */
  creditsEnabled: boolean;
  balances: WalletBalanceDto[];
  pendingChanges: ChangeTransferDto[];
}

export interface WalletTransactionsResponse {
  items: WalletTransactionDto[];
  nextCursor: string | null;
}

export const WalletTransactionsQuerySchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  cursor: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type WalletTransactionsQuery = z.infer<typeof WalletTransactionsQuerySchema>;

export const RidePaymentSchema = z.object({ applyCredits: z.boolean() });
export type RidePaymentInput = z.infer<typeof RidePaymentSchema>;

export const ProposeChangeSchema = z.object({
  cashReceivedMinor: z.number().int().positive().refine(Number.isSafeInteger),
  changeAmountMinor: z.number().int().positive().refine(Number.isSafeInteger),
});
export type ProposeChangeInput = z.infer<typeof ProposeChangeSchema>;

export const DisputeChangeSchema = z.object({ reason: z.string().trim().max(300).optional() });

export interface DriverLedgerDto {
  currency: string;
  currencyMinorUnit: number;
  /** > 0 the platform owes you; < 0 you owe the platform (commission on cash rides). */
  balanceMinor: number;
  /** Going online is blocked below this (negative) balance; null = no limit in your country. */
  debtLimitMinor: number | null;
  blocked: boolean;
  /** Can this driver send change as credits in their country? */
  changeEnabled: boolean;
  maxChangeMinor: number | null;
  recent: WalletTransactionDto[];
}

/* ---------- Admin finance ---------- */

export interface AdminDriverBalanceItem {
  driverProfileId: string;
  driverName: string;
  phoneE164: string | null;
  cityName: Record<string, string> | null;
  currency: string;
  currencyMinorUnit: number;
  balanceMinor: number;
  debtLimitMinor: number | null;
  blocked: boolean;
}

export const AdminDriverBalancesQuerySchema = z.object({
  owing: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export interface AdminDriverBalancesResponse {
  items: AdminDriverBalanceItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const AdminDriverMoneySchema = z.object({
  /** PAYMENT: the driver paid the company (debt goes down). PAYOUT: the company paid the driver. */
  type: z.enum(['PAYMENT', 'PAYOUT']),
  amountMinor: z.number().int().positive().refine(Number.isSafeInteger),
  currency: z.string().regex(/^[A-Z]{3}$/),
  reference: z.string().trim().min(3).max(120),
  /** Repeating a request with the same key never posts twice. */
  idempotencyKey: z.string().trim().min(8).max(80),
});
export type AdminDriverMoneyInput = z.infer<typeof AdminDriverMoneySchema>;

export const AdminAdjustmentSchema = z.object({
  target: z.enum(['DRIVER', 'PASSENGER']),
  targetId: z.uuid(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Signed: positive credits the holder, negative debits them. */
  amountMinor: z
    .number()
    .int()
    .refine((n) => n !== 0 && Number.isSafeInteger(n), 'Must be a non-zero amount'),
  reason: z.string().trim().min(5).max(300),
  idempotencyKey: z.string().trim().min(8).max(80),
});
export type AdminAdjustmentInput = z.infer<typeof AdminAdjustmentSchema>;

export interface AdminChangeItem extends ChangeTransferDto {
  passengerName: string | null;
  passengerPhone: string | null;
  driverName: string;
  driverPhone: string | null;
  resolutionNote: string | null;
}

export const AdminChangesQuerySchema = z.object({
  status: z.enum(CHANGE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export interface AdminChangesResponse {
  items: AdminChangeItem[];
  total: number;
  page: number;
  pageSize: number;
}

export const AdminResolveChangeSchema = z.object({
  decision: z.enum(['CONFIRM', 'REJECT']),
  note: z.string().trim().min(3).max(500),
});
export type AdminResolveChangeInput = z.infer<typeof AdminResolveChangeSchema>;

export interface ReconciliationCurrency {
  currency: string;
  currencyMinorUnit: number;
  /** Must be 0: every journal sums to zero. */
  sumOfBalancesMinor: number;
  passengerCreditsMinor: number;
  driversOwedMinor: number;
  driversOwingMinor: number;
  commissionRevenueMinor: number;
  taxPayableMinor: number;
  promotionsCostMinor: number;
}

export interface ReconciliationReport {
  generatedAt: string;
  ok: boolean;
  currencies: ReconciliationCurrency[];
  /** Accounts whose cached balance differs from the sum of their entries (must be empty). */
  driftedAccountIds: string[];
  /** Journals whose entries do not sum to zero (must be empty). */
  unbalancedJournalIds: string[];
  pendingChanges: number;
  disputedChanges: number;
}

export interface AdminCountryWalletSettings {
  countryId: string;
  iso2: string;
  name: Record<string, string>;
  currency: string;
  currencyMinorUnit: number;
  creditsEnabled: boolean;
  maxChangeCreditMinor: number | null;
  driverDebtLimitMinor: number | null;
  platformCommissionBps: number;
}

export const AdminCountryWalletSchema = z.object({
  creditsEnabled: z.boolean(),
  maxChangeCreditMinor: z.number().int().positive().refine(Number.isSafeInteger).nullable(),
  driverDebtLimitMinor: z.number().int().min(0).refine(Number.isSafeInteger).nullable(),
});
export type AdminCountryWalletInput = z.infer<typeof AdminCountryWalletSchema>;
