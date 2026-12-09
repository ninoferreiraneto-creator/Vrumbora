import { Inject, Injectable } from '@nestjs/common';
import type {
  DocumentStatus,
  DriverApplicationDto,
  DriverDocumentDto,
  DriverStatus,
  VehicleCategoryDto,
  VehicleDto,
  VehicleStatus,
} from '@vrumbora/contracts';
import { and, asc, eq } from 'drizzle-orm';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  cities,
  cityVehicleCategories,
  countries,
  documentTypes,
  driverDocuments,
  driverProfiles,
  users,
  vehicleCategories,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { evaluateKyc, todayIn, type DocTypeRow, type KycEvaluation } from './kyc-rules.js';

export type DriverProfileRow = typeof driverProfiles.$inferSelect;
export type VehicleRecord = typeof vehicles.$inferSelect;
export type DocumentRecord = typeof driverDocuments.$inferSelect;

export interface KycSnapshot {
  profile: DriverProfileRow;
  user: { id: string; phoneE164: string; firstName: string | null; lastName: string | null; createdAt: Date };
  city: { id: string; name: Record<string, string>; timezone: string; countryId: string; countryIso2: string };
  docTypes: DocTypeRow[];
  vehicles: VehicleRecord[];
  documents: DocumentRecord[];
  categories: VehicleCategoryDto[];
  today: string;
  evaluation: KycEvaluation;
}

/** Statuses in which the applicant may change vehicles and submit. */
export const EDITABLE_STATUSES: readonly DriverStatus[] = ['DRAFT', 'CHANGES_REQUESTED'];
/** Statuses in which documents may be (re)uploaded: also renewals by approved/suspended drivers. */
export const DOCUMENT_UPLOAD_STATUSES: readonly DriverStatus[] = ['DRAFT', 'CHANGES_REQUESTED', 'APPROVED', 'SUSPENDED'];

/** Data access for driver applications, vehicles and documents (owned by modules/drivers). */
@Injectable()
export class KycRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  async findProfileByUser(userId: string, tx: DbOrTx = this.db): Promise<DriverProfileRow | null> {
    const [row] = await tx.select().from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1);
    return row ?? null;
  }

  async findProfile(id: string, tx: DbOrTx = this.db): Promise<DriverProfileRow | null> {
    const [row] = await tx.select().from(driverProfiles).where(eq(driverProfiles.id, id)).limit(1);
    return row ?? null;
  }

  /** Row-locks the profile so concurrent submissions/decisions serialize. */
  async lockProfile(tx: DbOrTx, id: string): Promise<DriverProfileRow | null> {
    const [row] = await tx.select().from(driverProfiles).where(eq(driverProfiles.id, id)).for('update').limit(1);
    return row ?? null;
  }

  async snapshot(profileId: string, tx: DbOrTx = this.db): Promise<KycSnapshot | null> {
    const profile = await this.findProfile(profileId, tx);
    if (!profile) return null;
    const [[user], [city]] = await Promise.all([
      tx
        .select({
          id: users.id,
          phoneE164: users.phoneE164,
          firstName: users.firstName,
          lastName: users.lastName,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, profile.userId)),
      tx
        .select({
          id: cities.id,
          name: cities.name,
          timezone: cities.timezone,
          countryId: cities.countryId,
          countryIso2: countries.iso2,
        })
        .from(cities)
        .innerJoin(countries, eq(countries.id, cities.countryId))
        .where(eq(cities.id, profile.cityId)),
    ]);
    if (!user || !city) throw new Error(`Driver profile ${profileId} has a dangling user or city`);

    const [docTypeRows, vehicleRows, documentRows, categoryRows] = await Promise.all([
      tx
        .select()
        .from(documentTypes)
        .where(and(eq(documentTypes.countryId, city.countryId), eq(documentTypes.active, true)))
        .orderBy(asc(documentTypes.sortOrder)),
      tx.select().from(vehicles).where(eq(vehicles.driverProfileId, profileId)).orderBy(asc(vehicles.createdAt)),
      tx.select().from(driverDocuments).where(eq(driverDocuments.driverProfileId, profileId)),
      tx
        .select({
          id: vehicleCategories.id,
          code: vehicleCategories.code,
          kind: vehicleCategories.kind,
          name: vehicleCategories.name,
          seats: vehicleCategories.seats,
          minVehicleYear: cityVehicleCategories.minVehicleYear,
        })
        .from(cityVehicleCategories)
        .innerJoin(vehicleCategories, eq(vehicleCategories.id, cityVehicleCategories.vehicleCategoryId))
        .where(and(eq(cityVehicleCategories.cityId, city.id), eq(cityVehicleCategories.enabled, true)))
        .orderBy(asc(cityVehicleCategories.sortOrder)),
    ]);

    const docTypes: DocTypeRow[] = docTypeRows.map((t) => ({
      id: t.id,
      code: t.code,
      appliesTo: t.appliesTo as DocTypeRow['appliesTo'],
      name: t.name,
      required: t.required,
      requiresExpiry: t.requiresExpiry,
      vehicleCategoryIds: t.vehicleCategoryIds,
      sortOrder: t.sortOrder,
    }));
    const today = todayIn(city.timezone);
    const evaluation = evaluateKyc({
      docTypes,
      vehicles: vehicleRows.map((v) => ({ ...v, status: v.status as VehicleStatus })),
      documents: documentRows.map((d) => ({ ...d, status: d.status as DocumentStatus })),
      today,
      hasLegalName: !!user.firstName?.trim() && !!user.lastName?.trim(),
    });
    return {
      profile,
      user,
      city,
      docTypes,
      vehicles: vehicleRows,
      documents: documentRows,
      categories: categoryRows.map((c) => ({ ...c, kind: c.kind as VehicleCategoryDto['kind'] })),
      today,
      evaluation,
    };
  }
}

export function toDocumentDto(d: DocumentRecord): DriverDocumentDto {
  return {
    id: d.id,
    documentTypeId: d.documentTypeId,
    vehicleId: d.vehicleId,
    status: d.status as DocumentStatus,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    expiresOn: d.expiresOn,
    rejectionReason: d.rejectionReason,
    uploadedAt: d.uploadedAt?.toISOString() ?? null,
    reviewedAt: d.reviewedAt?.toISOString() ?? null,
  };
}

export function toVehicleDto(v: VehicleRecord): VehicleDto {
  return {
    id: v.id,
    vehicleCategoryId: v.vehicleCategoryId,
    make: v.make,
    model: v.model,
    year: v.year,
    color: v.color,
    plateNumber: v.plateNumber,
    status: v.status as VehicleStatus,
    rejectionReason: v.rejectionReason,
  };
}

export function toApplicationDto(s: KycSnapshot): DriverApplicationDto {
  const docsById = new Map(s.documents.map((d) => [d.id, d]));
  const status = s.profile.status as DriverStatus;
  return {
    profile: {
      id: s.profile.id,
      cityId: s.profile.cityId,
      status,
      decisionReason: status === 'SUSPENDED' ? s.profile.suspensionReason : s.profile.decisionReason,
      submittedAt: s.profile.submittedAt?.toISOString() ?? null,
      approvedAt: s.profile.approvedAt?.toISOString() ?? null,
      activeVehicleId: s.profile.activeVehicleId,
    },
    vehicles: s.vehicles.map(toVehicleDto),
    requirements: s.evaluation.slots.map((slot) => {
      const doc = slot.document ? docsById.get(slot.document.id) : undefined;
      return {
        documentType: {
          id: slot.docType.id,
          code: slot.docType.code,
          appliesTo: slot.docType.appliesTo,
          name: slot.docType.name,
          required: slot.docType.required,
          requiresExpiry: slot.docType.requiresExpiry,
          vehicleCategoryIds: slot.docType.vehicleCategoryIds,
        },
        vehicleId: slot.vehicleId,
        document: doc ? toDocumentDto(doc) : null,
        satisfied: slot.submitted,
      };
    }),
    vehicleCategories: s.categories,
    canSubmit: EDITABLE_STATUSES.includes(status) && s.evaluation.canSubmit,
    missing: s.evaluation.missing,
    editable: EDITABLE_STATUSES.includes(status),
  };
}
