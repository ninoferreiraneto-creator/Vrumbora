import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AddVehicleDto,
  type CompleteDocumentUploadDto,
  type DocumentUploadTicket,
  type DriverApplicationDto,
  type DriverDocumentDto,
  type DriverStatus,
  type RequestDocumentUploadDto,
  type VehicleDto,
} from '@vrumbora/contracts';
import { and, count, eq, isNull, lt } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  driverDocuments,
  driverProfiles,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { ObjectStorage, sniffContentType } from '../../infrastructure/storage/object-storage.js';
import { AuditService } from '../admin/index.js';
import { ConfigFacade } from '../config/index.js';
import { DriversFacade } from './drivers.facade.js';
import { checkVehicle, docTypeAppliesToVehicle, isLiveVehicle, normalizePlate } from './kyc-rules.js';
import {
  DOCUMENT_UPLOAD_STATUSES,
  EDITABLE_STATUSES,
  KycRepository,
  toApplicationDto,
  toDocumentDto,
  toVehicleDto,
  type DriverProfileRow,
} from './kyc.repository.js';

const UPLOAD_URL_TTL_SEC = 300;
const MAX_LIVE_VEHICLES = 3;
/** Unfinished upload tickets a driver may hold at once (abuse guard). */
const MAX_PENDING_UPLOADS = 10;

const isUniqueViolation = (e: unknown, constraint: string) => {
  const err = e as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } };
  const c = err.cause ?? err;
  return c.code === '23505' && c.constraint_name === constraint;
};

/** Applicant side of driver onboarding: any signed-in user may apply, in either mode. */
@Injectable()
export class DriverApplicationService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly repo: KycRepository,
    private readonly storage: ObjectStorage,
    private readonly config: ConfigFacade,
    private readonly drivers: DriversFacade,
    private readonly audit: AuditService,
    private readonly events: DomainEventBus,
  ) {}

  async get(userId: string): Promise<DriverApplicationDto> {
    const profile = await this.requireProfile(userId);
    return this.view(profile.id);
  }

  /** Creates the application (DRAFT). Idempotent; the city may change while still a draft. */
  async start(userId: string, cityId: string): Promise<DriverApplicationDto> {
    const city = await this.config.getServedCity(cityId);
    if (!city) throw new AppError(ErrorCode.CITY_NOT_AVAILABLE);

    const existing = await this.repo.findProfileByUser(userId);
    if (!existing) {
      const [created] = await this.db
        .insert(driverProfiles)
        .values({ userId, cityId })
        .onConflictDoNothing({ target: driverProfiles.userId })
        .returning({ id: driverProfiles.id });
      if (created) {
        await this.audit.record({
          actorType: 'USER',
          actorId: userId,
          action: 'driver.application_started',
          entityType: 'driver_profile',
          entityId: created.id,
          after: { cityId },
        });
        await this.drivers.invalidate(userId);
        return this.view(created.id);
      }
      // Lost a race with a parallel request: fall through to the existing row.
      return this.get(userId);
    }
    if (existing.cityId !== cityId) {
      const current = await this.config.getServedCity(existing.cityId);
      // Documents are country-specific, so only a draft may move, and only within its country.
      if (existing.status !== 'DRAFT' || current?.countryId !== city.countryId) {
        throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      }
      await this.db.update(driverProfiles).set({ cityId }).where(eq(driverProfiles.id, existing.id));
    }
    return this.view(existing.id);
  }

  async addVehicle(userId: string, dto: AddVehicleDto): Promise<VehicleDto> {
    const profile = await this.requireProfile(userId);
    const city = await this.config.getServedCity(profile.cityId);
    if (!city) throw new AppError(ErrorCode.CITY_NOT_AVAILABLE);

    const snap = await this.repo.snapshot(profile.id);
    if (!snap) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
    const category = snap.categories.find((c) => c.id === dto.vehicleCategoryId);
    if (!category) throw new AppError(ErrorCode.VEHICLE_CATEGORY_NOT_AVAILABLE);
    if (dto.year > snap.currentYear + 1) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Vehicle year is in the future');
    }
    const verdict = checkVehicle(dto, category, snap.currentYear);
    if (verdict === 'TOO_OLD') {
      throw new AppError(ErrorCode.VEHICLE_TOO_OLD, undefined, { minYear: category.minModelYear ?? dto.year });
    }
    if (verdict === 'NOT_ELIGIBLE') throw new AppError(ErrorCode.VEHICLE_NOT_ELIGIBLE);

    try {
      return await this.db.transaction(async (tx) => {
        const locked = await this.repo.lockProfile(tx, profile.id);
        // Approved and suspended drivers may add a vehicle too (e.g. replacing one that aged out).
        if (!locked || !DOCUMENT_UPLOAD_STATUSES.includes(locked.status as DriverStatus)) {
          throw new AppError(ErrorCode.DRIVER_APPLICATION_LOCKED);
        }
        const existing = await tx.select().from(vehicles).where(eq(vehicles.driverProfileId, profile.id));
        if (existing.filter((v) => isLiveVehicle({ ...v, status: v.status as VehicleDto['status'] })).length >= MAX_LIVE_VEHICLES) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, `At most ${MAX_LIVE_VEHICLES} vehicles`);
        }
        const [vehicle] = await tx
          .insert(vehicles)
          .values({
            driverProfileId: profile.id,
            vehicleCategoryId: dto.vehicleCategoryId,
            make: dto.make,
            model: dto.model,
            year: dto.year,
            color: dto.color,
            plateNumber: normalizePlate(dto.plateNumber),
            plateCountryId: city.countryId,
          })
          .returning();
        if (!vehicle) throw new Error('Vehicle insert returned nothing');
        await this.audit.record(
          {
            actorType: 'USER',
            actorId: userId,
            action: 'driver.vehicle_added',
            entityType: 'driver_profile',
            entityId: profile.id,
            metadata: { vehicleId: vehicle.id, plate: vehicle.plateNumber },
          },
          tx,
        );
        return toVehicleDto(vehicle, snap);
      });
    } catch (e) {
      if (isUniqueViolation(e, 'vehicles_plate_uq')) throw new AppError(ErrorCode.VEHICLE_PLATE_TAKEN);
      throw e;
    }
  }

  /**
   * Step 1 of an upload: validates the request, records a PENDING_UPLOAD document and returns a
   * short-lived presigned PUT. The file goes straight to storage, never through the API.
   */
  async requestUpload(userId: string, dto: RequestDocumentUploadDto): Promise<DocumentUploadTicket> {
    const profile = await this.requireProfile(userId);
    if (!DOCUMENT_UPLOAD_STATUSES.includes(profile.status as DriverStatus)) {
      throw new AppError(ErrorCode.DRIVER_APPLICATION_LOCKED);
    }
    if (dto.sizeBytes > this.env.KYC_MAX_UPLOAD_BYTES) {
      throw new AppError(ErrorCode.FILE_TOO_LARGE, undefined, { maxBytes: this.env.KYC_MAX_UPLOAD_BYTES });
    }

    const snap = await this.repo.snapshot(profile.id);
    if (!snap) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
    const docType = snap.docTypes.find((t) => t.id === dto.documentTypeId);
    if (!docType) throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_APPLICABLE);
    if (docType.contentTypes && !docType.contentTypes.includes(dto.contentType)) {
      throw new AppError(ErrorCode.FILE_TYPE_NOT_ALLOWED);
    }
    if (docType.appliesTo === 'DRIVER' && dto.vehicleId) throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_APPLICABLE);
    if (docType.appliesTo === 'VEHICLE') {
      const vehicle = snap.vehicles.find((v) => v.id === dto.vehicleId);
      if (
        !vehicle ||
        !isLiveVehicle({ ...vehicle, status: vehicle.status as VehicleDto['status'] }) ||
        !docTypeAppliesToVehicle(docType, vehicle.vehicleCategoryId)
      ) {
        throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_APPLICABLE);
      }
    }

    const [pending] = await this.db
      .select({ n: count() })
      .from(driverDocuments)
      .where(and(eq(driverDocuments.driverProfileId, profile.id), eq(driverDocuments.status, 'PENDING_UPLOAD')));
    if ((pending?.n ?? 0) >= MAX_PENDING_UPLOADS) throw new AppError(ErrorCode.RATE_LIMITED);

    const id = uuidv7();
    // The key contains only opaque ids: no names or document numbers leak into storage logs.
    const storageKey = `kyc/${profile.id}/${id}`;
    await this.db.insert(driverDocuments).values({
      id,
      driverProfileId: profile.id,
      vehicleId: docType.appliesTo === 'VEHICLE' ? (dto.vehicleId ?? null) : null,
      documentTypeId: docType.id,
      storageKey,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    });
    const upload = await this.storage.presignUpload({
      bucket: this.storage.kycBucket,
      key: storageKey,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
      expiresInSec: UPLOAD_URL_TTL_SEC,
    });
    return { documentId: id, upload };
  }

  /**
   * Step 2: the client says the PUT finished. The server checks the stored object itself
   * (size and real file type from its first bytes) before it enters the review queue.
   */
  async completeUpload(userId: string, documentId: string, dto: CompleteDocumentUploadDto): Promise<DriverDocumentDto> {
    const profile = await this.requireProfile(userId);
    const [doc] = await this.db
      .select()
      .from(driverDocuments)
      .where(and(eq(driverDocuments.id, documentId), eq(driverDocuments.driverProfileId, profile.id)))
      .limit(1);
    if (!doc || doc.status !== 'PENDING_UPLOAD') throw new AppError(ErrorCode.UPLOAD_NOT_FOUND);

    const snap = await this.repo.snapshot(profile.id);
    const docType = snap?.docTypes.find((t) => t.id === doc.documentTypeId);
    if (!snap || !docType) throw new AppError(ErrorCode.DOCUMENT_TYPE_NOT_APPLICABLE);
    if (docType.requiresExpiry && !dto.expiresOn) throw new AppError(ErrorCode.DOCUMENT_EXPIRY_REQUIRED);
    const expiresOn = docType.requiresExpiry ? (dto.expiresOn ?? null) : null;
    if (expiresOn && expiresOn <= snap.today) throw new AppError(ErrorCode.DOCUMENT_ALREADY_EXPIRED);

    const bucket = this.storage.kycBucket;
    const info = await this.storage.head(bucket, doc.storageKey);
    if (!info) throw new AppError(ErrorCode.UPLOAD_NOT_FOUND);
    const reject = async (error: AppError): Promise<never> => {
      await this.storage.delete(bucket, doc.storageKey);
      throw error;
    };
    if (info.sizeBytes > this.env.KYC_MAX_UPLOAD_BYTES) {
      await reject(new AppError(ErrorCode.FILE_TOO_LARGE, undefined, { maxBytes: this.env.KYC_MAX_UPLOAD_BYTES }));
    }
    if (info.sizeBytes !== doc.sizeBytes) {
      await reject(new AppError(ErrorCode.VALIDATION_FAILED, 'Uploaded size differs from the declared size'));
    }
    const sniffed = sniffContentType(await this.storage.readPrefix(bucket, doc.storageKey));
    if (sniffed !== doc.contentType) await reject(new AppError(ErrorCode.FILE_TYPE_NOT_ALLOWED));

    const updated = await this.db.transaction(async (tx) => {
      const locked = await this.repo.lockProfile(tx, profile.id);
      if (!locked || !DOCUMENT_UPLOAD_STATUSES.includes(locked.status as DriverStatus)) {
        throw new AppError(ErrorCode.DRIVER_APPLICATION_LOCKED);
      }
      // A newer upload replaces one still waiting for review in the same slot.
      const slot = and(
        eq(driverDocuments.driverProfileId, profile.id),
        eq(driverDocuments.documentTypeId, doc.documentTypeId),
        doc.vehicleId ? eq(driverDocuments.vehicleId, doc.vehicleId) : isNull(driverDocuments.vehicleId),
        eq(driverDocuments.status, 'PENDING_REVIEW'),
      );
      await tx.update(driverDocuments).set({ status: 'SUPERSEDED' }).where(slot);
      const [row] = await tx
        .update(driverDocuments)
        .set({ status: 'PENDING_REVIEW', expiresOn, uploadedAt: new Date() })
        .where(eq(driverDocuments.id, doc.id))
        .returning();
      if (!row) throw new Error('Document vanished');
      await this.audit.record(
        {
          actorType: 'USER',
          actorId: userId,
          action: 'driver.document_uploaded',
          entityType: 'driver_profile',
          entityId: profile.id,
          metadata: { documentId: doc.id, documentType: docType.code, vehicleId: doc.vehicleId },
        },
        tx,
      );
      return row;
    });
    return toDocumentDto(updated);
  }

  async submit(userId: string): Promise<DriverApplicationDto> {
    const profile = await this.requireProfile(userId);
    await this.db.transaction(async (tx) => {
      const locked = await this.repo.lockProfile(tx, profile.id);
      if (!locked) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
      if (!EDITABLE_STATUSES.includes(locked.status as DriverStatus)) {
        throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      }
      const snap = await this.repo.snapshot(profile.id, tx);
      if (!snap?.evaluation.canSubmit) {
        throw new AppError(ErrorCode.DRIVER_APPLICATION_INCOMPLETE, undefined, {
          missing: snap?.evaluation.missing ?? [],
        });
      }
      await tx
        .update(driverProfiles)
        .set({ status: 'PENDING_REVIEW', submittedAt: new Date() })
        .where(eq(driverProfiles.id, profile.id));
      await this.audit.record(
        {
          actorType: 'USER',
          actorId: userId,
          action: 'driver.application_submitted',
          entityType: 'driver_profile',
          entityId: profile.id,
          before: { status: locked.status },
          after: { status: 'PENDING_REVIEW' },
        },
        tx,
      );
    });
    await this.drivers.invalidate(userId);
    this.events.publish('driver.status_changed', {
      userId,
      driverProfileId: profile.id,
      status: 'PENDING_REVIEW',
    });
    return this.view(profile.id);
  }

  /** Deletes upload tickets that were never completed (and their objects, if any). */
  async purgeStaleUploads(olderThan: Date): Promise<number> {
    const stale = await this.db
      .select({ id: driverDocuments.id, key: driverDocuments.storageKey })
      .from(driverDocuments)
      .where(and(eq(driverDocuments.status, 'PENDING_UPLOAD'), lt(driverDocuments.createdAt, olderThan)))
      .limit(500);
    for (const s of stale) {
      await this.storage.delete(this.storage.kycBucket, s.key);
      await this.db
        .delete(driverDocuments)
        .where(and(eq(driverDocuments.id, s.id), eq(driverDocuments.status, 'PENDING_UPLOAD')));
    }
    return stale.length;
  }

  private async requireProfile(userId: string): Promise<DriverProfileRow> {
    const profile = await this.repo.findProfileByUser(userId);
    if (!profile) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
    return profile;
  }

  private async view(profileId: string): Promise<DriverApplicationDto> {
    const snap = await this.repo.snapshot(profileId);
    if (!snap) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
    return toApplicationDto(snap);
  }
}
