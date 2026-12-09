/**
 * Pure KYC rules: given a driver's document types, vehicles and documents, decide what is
 * missing to submit the application and what still blocks approval. No I/O here, so the
 * rules are unit-tested directly (kyc-rules.spec.ts).
 */
import type { DocumentStatus, VehicleStatus } from '@vrumbora/contracts';

export interface DocTypeRow {
  id: string;
  code: string;
  appliesTo: 'DRIVER' | 'VEHICLE';
  name: Record<string, string>;
  required: boolean;
  requiresExpiry: boolean;
  vehicleCategoryIds: string[] | null;
  contentTypes: string[] | null;
  sortOrder: number;
}

export interface VehicleRow {
  id: string;
  vehicleCategoryId: string;
  status: VehicleStatus;
  createdAt: Date;
}

export interface DocRow {
  id: string;
  documentTypeId: string;
  vehicleId: string | null;
  status: DocumentStatus;
  /** ISO date (YYYY-MM-DD) or null. */
  expiresOn: string | null;
  createdAt: Date;
}

export interface RequirementSlot {
  docType: DocTypeRow;
  vehicleId: string | null;
  /** Most relevant document for display: pending > valid approved > latest other. */
  document: DocRow | null;
  /** A document is awaiting review or approved and still valid. */
  submitted: boolean;
  /** An approved document is on file and not expired. */
  approved: boolean;
}

export interface KycEvaluation {
  slots: RequirementSlot[];
  canSubmit: boolean;
  missing: string[];
  approvable: boolean;
  blockers: string[];
  /** The vehicle that becomes active on approval (first fully approved one). */
  approvableVehicleId: string | null;
}

/** Vehicles that still count (not rejected or retired). */
export const isLiveVehicle = (v: VehicleRow) => v.status === 'PENDING_REVIEW' || v.status === 'APPROVED';

const notExpired = (d: DocRow, today: string) => d.expiresOn === null || d.expiresOn > today;

export function docTypeAppliesToVehicle(t: DocTypeRow, vehicleCategoryId: string): boolean {
  return t.appliesTo === 'VEHICLE' && (t.vehicleCategoryIds === null || t.vehicleCategoryIds.includes(vehicleCategoryId));
}

export const slotCode = (code: string, vehicleId: string | null) =>
  vehicleId ? `DOCUMENT:${code}:${vehicleId}` : `DOCUMENT:${code}`;

function buildSlot(docType: DocTypeRow, vehicleId: string | null, docs: DocRow[], today: string): RequirementSlot {
  const mine = docs
    .filter((d) => d.documentTypeId === docType.id && d.vehicleId === vehicleId)
    .filter((d) => d.status !== 'PENDING_UPLOAD' && d.status !== 'SUPERSEDED')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const pending = mine.find((d) => d.status === 'PENDING_REVIEW' && notExpired(d, today));
  const approved = mine.find((d) => d.status === 'APPROVED' && notExpired(d, today));
  return {
    docType,
    vehicleId,
    document: pending ?? approved ?? mine[0] ?? null,
    submitted: !!(pending ?? approved),
    approved: !!approved,
  };
}

export function evaluateKyc(input: {
  docTypes: DocTypeRow[];
  vehicles: VehicleRow[];
  documents: DocRow[];
  /** Today in the city's time zone, YYYY-MM-DD. */
  today: string;
  hasLegalName: boolean;
}): KycEvaluation {
  const { docTypes, documents, today } = input;
  const types = [...docTypes].sort((a, b) => a.sortOrder - b.sortOrder);
  const live = input.vehicles.filter(isLiveVehicle).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  const driverSlots = types.filter((t) => t.appliesTo === 'DRIVER').map((t) => buildSlot(t, null, documents, today));
  const vehicleSlots = new Map<string, RequirementSlot[]>(
    live.map((v) => [
      v.id,
      types.filter((t) => docTypeAppliesToVehicle(t, v.vehicleCategoryId)).map((t) => buildSlot(t, v.id, documents, today)),
    ]),
  );
  const slots = [...driverSlots, ...[...vehicleSlots.values()].flat()];
  const code = (s: RequirementSlot) => slotCode(s.docType.code, s.vehicleId);

  // Submitting needs every required document uploaded for the driver and each live vehicle.
  const missing: string[] = [];
  if (!input.hasLegalName) missing.push('PROFILE_NAME');
  if (live.length === 0) missing.push('VEHICLE');
  for (const s of slots) if (s.docType.required && !s.submitted) missing.push(code(s));

  // Approval needs approved driver documents and at least one approved vehicle whose
  // required documents are all approved too.
  const blockers: string[] = [];
  if (!input.hasLegalName) blockers.push('PROFILE_NAME');
  for (const s of driverSlots) if (s.docType.required && !s.approved) blockers.push(code(s));
  const approvedVehicles = live.filter((v) => v.status === 'APPROVED');
  const complete = approvedVehicles.find((v) =>
    (vehicleSlots.get(v.id) ?? []).every((s) => !s.docType.required || s.approved),
  );
  if (!complete) {
    if (approvedVehicles.length === 0) blockers.push('VEHICLE');
    for (const v of approvedVehicles) {
      for (const s of vehicleSlots.get(v.id) ?? []) if (s.docType.required && !s.approved) blockers.push(code(s));
    }
  }

  return {
    slots,
    canSubmit: missing.length === 0,
    missing,
    approvable: blockers.length === 0,
    blockers,
    approvableVehicleId: complete?.id ?? null,
  };
}

/** Normalizes a plate for uniqueness checks: uppercase, without spaces or dashes. */
export const normalizePlate = (plate: string) => plate.toUpperCase().replace(/[\s-]/g, '');

/** Today's date (YYYY-MM-DD) in an IANA time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// --- Vehicle eligibility per category -------------------------------------------------

export interface CategoryRule {
  id: string;
  kind: 'CAR' | 'MOTO' | 'VAN';
  maxVehicleAgeYears: number | null;
  allowedColors: string[] | null;
  allowedMakes: string[] | null;
}

export interface VehicleFacts {
  year: number;
  color: string;
  make: string;
}

export const normalizeMake = (make: string) => make.trim().toUpperCase().replace(/\s+/g, ' ');

/** Oldest model year a category accepts in `currentYear` (null = no limit). */
export const minModelYear = (rule: Pick<CategoryRule, 'maxVehicleAgeYears'>, currentYear: number) =>
  rule.maxVehicleAgeYears === null ? null : currentYear - rule.maxVehicleAgeYears;

/** First day (YYYY-MM-DD) a vehicle of `year` is too old for a rule, or null. */
export const agesOutOn = (year: number, rule: Pick<CategoryRule, 'maxVehicleAgeYears'>) =>
  rule.maxVehicleAgeYears === null ? null : `${year + rule.maxVehicleAgeYears + 1}-01-01`;

/** Checks one vehicle against one category rule (body type is checked by the caller). */
export function checkVehicle(v: VehicleFacts, rule: CategoryRule, currentYear: number): 'OK' | 'TOO_OLD' | 'NOT_ELIGIBLE' {
  const min = minModelYear(rule, currentYear);
  if (min !== null && v.year < min) return 'TOO_OLD';
  if (rule.allowedColors && !rule.allowedColors.includes(v.color)) return 'NOT_ELIGIBLE';
  if (rule.allowedMakes && !rule.allowedMakes.map(normalizeMake).includes(normalizeMake(v.make))) return 'NOT_ELIGIBLE';
  return 'OK';
}

/**
 * Categories (in the given order, i.e. the city's sort order) a vehicle can serve: same body
 * type as its registered category, and passing that category's age/colour/make rules.
 */
export function eligibleCategories(
  v: VehicleFacts,
  kind: CategoryRule['kind'],
  rules: CategoryRule[],
  currentYear: number,
): CategoryRule[] {
  return rules.filter((r) => r.kind === kind && checkVehicle(v, r, currentYear) === 'OK');
}
