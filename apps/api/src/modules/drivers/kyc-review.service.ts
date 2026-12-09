import { Inject, Injectable } from '@nestjs/common';
import {
  DriverStatus,
  ErrorCode,
  UserRole,
  type AdminDriverDetail,
  type AdminDriverListQuery,
  type AdminDriverListResponse,
  type DriverDecisionDto,
  type ReviewItemDto,
} from '@vrumbora/contracts';
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import {
  auditLogs,
  cities,
  driverDocuments,
  driverProfiles,
  userRoles,
  users,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { ObjectStorage } from '../../infrastructure/storage/object-storage.js';
import { AuditService, inScope, scopeOf } from '../admin/index.js';
import { DriversFacade } from './drivers.facade.js';
import { KycRepository, toApplicationDto, vehicleEligibility, type DriverProfileRow, type KycSnapshot } from './kyc.repository.js';

const VIEW_URL_TTL_SEC = 60;
/** Suspension reason set by the expiry job; approving the renewal lifts it automatically. */
export const AUTO_SUSPENSION_DOCUMENT_EXPIRED = 'DOCUMENT_EXPIRED';
/** Suspension reason set when the driver's only usable vehicle passed its category's age limit. */
export const AUTO_SUSPENSION_VEHICLE_TOO_OLD = 'VEHICLE_TOO_OLD';
/** Automatic suspensions lift by themselves once the driver is compliant again. */
const AUTO_SUSPENSIONS: readonly string[] = [AUTO_SUSPENSION_DOCUMENT_EXPIRED, AUTO_SUSPENSION_VEHICLE_TOO_OLD];

interface Cursor {
  t: string;
  id: string;
}
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encodeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString('base64url');
function decodeCursor(raw: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (typeof c.t !== 'string' || typeof c.id !== 'string' || !TIMESTAMP_RE.test(c.t) || !UUID_RE.test(c.id)) throw new Error();
    return c;
  } catch {
    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Invalid cursor');
  }
}

/** Admin side of KYC: review queue, document/vehicle review and the approval decision. */
@Injectable()
export class KycReviewService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repo: KycRepository,
    private readonly storage: ObjectStorage,
    private readonly drivers: DriversFacade,
    private readonly audit: AuditService,
    private readonly events: DomainEventBus,
  ) {}

  /** Oldest submissions first (fair queue), keyset-paginated, limited to the admin's scope. */
  async list(admin: AdminPrincipal, q: AdminDriverListQuery): Promise<AdminDriverListResponse> {
    const scope = scopeOf(admin);
    const sortKey = sql<Date>`coalesce(${driverProfiles.submittedAt}, ${driverProfiles.createdAt})`;
    const conditions: (SQL | undefined)[] = [
      q.status ? eq(driverProfiles.status, q.status) : undefined,
      scope.countries ? inArray(cities.countryId, scope.countries) : undefined,
      scope.cities ? inArray(cities.id, scope.cities) : undefined,
    ];
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      const t = sql`${c.t}::timestamptz`;
      conditions.push(or(sql`${sortKey} > ${t}`, and(sql`${sortKey} = ${t}`, sql`${driverProfiles.id} > ${c.id}::uuid`)));
    }
    const rows = await this.db
      .select({
        id: driverProfiles.id,
        userId: driverProfiles.userId,
        firstName: users.firstName,
        lastName: users.lastName,
        phoneE164: users.phoneE164,
        cityId: cities.id,
        cityName: cities.name,
        status: driverProfiles.status,
        submittedAt: driverProfiles.submittedAt,
        updatedAt: driverProfiles.updatedAt,
        cursorKey: sql<string>`${sortKey}::text`,
      })
      .from(driverProfiles)
      .innerJoin(users, eq(users.id, driverProfiles.userId))
      .innerJoin(cities, eq(cities.id, driverProfiles.cityId))
      .where(and(...conditions.filter(Boolean)))
      .orderBy(asc(sortKey), asc(driverProfiles.id))
      .limit(q.limit + 1);

    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => ({
        id: r.id,
        userId: r.userId,
        fullName: [r.firstName, r.lastName].filter(Boolean).join(' ') || null,
        phoneE164: r.phoneE164,
        cityId: r.cityId,
        cityName: r.cityName,
        status: r.status as DriverStatus,
        submittedAt: r.submittedAt?.toISOString() ?? null,
        updatedAt: r.updatedAt.toISOString(),
      })),
      nextCursor:
        rows.length > q.limit && last ? encodeCursor({ t: last.cursorKey, id: last.id }) : null,
    };
  }

  async detail(admin: AdminPrincipal, profileId: string): Promise<AdminDriverDetail> {
    const snap = await this.scopedSnapshot(admin, profileId);
    const history = await this.db
      .select({
        action: auditLogs.action,
        at: auditLogs.createdAt,
        actorType: auditLogs.actorType,
        actorId: auditLogs.actorId,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, 'driver_profile'), eq(auditLogs.entityId, profileId)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return {
      application: toApplicationDto(snap),
      user: { ...snap.user, createdAt: snap.user.createdAt.toISOString() },
      city: { id: snap.city.id, name: snap.city.name, countryIso2: snap.city.countryIso2 },
      approvable: snap.evaluation.approvable,
      blockers: snap.evaluation.blockers,
      history: history.map((h) => ({ ...h, at: h.at.toISOString() })),
    };
  }

  /** A 60-second link to view one document. Every view is audited (who saw whose ID). */
  async documentViewUrl(
    admin: AdminPrincipal,
    profileId: string,
    documentId: string,
    ip: string | undefined,
  ): Promise<{ url: string; expiresAt: string }> {
    const snap = await this.scopedSnapshot(admin, profileId);
    const doc = snap.documents.find((d) => d.id === documentId);
    if (!doc || doc.status === 'PENDING_UPLOAD') throw new AppError(ErrorCode.NOT_FOUND);
    await this.audit.record({
      actorType: 'ADMIN',
      actorId: admin.adminId,
      action: 'kyc.document_viewed',
      entityType: 'driver_profile',
      entityId: profileId,
      metadata: { documentId },
      ip: ip ?? null,
    });
    const url = await this.storage.presignDownload({
      bucket: this.storage.kycBucket,
      key: doc.storageKey,
      expiresInSec: VIEW_URL_TTL_SEC,
    });
    return { url, expiresAt: new Date(Date.now() + VIEW_URL_TTL_SEC * 1000).toISOString() };
  }

  async reviewDocument(admin: AdminPrincipal, profileId: string, documentId: string, dto: ReviewItemDto): Promise<AdminDriverDetail> {
    const snap = await this.scopedSnapshot(admin, profileId);
    const reinstated = await this.db.transaction(async (tx) => {
      const profile = await this.lock(tx, profileId);
      const [doc] = await tx
        .select()
        .from(driverDocuments)
        .where(and(eq(driverDocuments.id, documentId), eq(driverDocuments.driverProfileId, profileId)))
        .for('update');
      if (!doc) throw new AppError(ErrorCode.NOT_FOUND);
      const allowed =
        doc.status === 'PENDING_REVIEW' || (doc.status === 'APPROVED' && dto.decision === 'REJECT');
      if (!allowed) throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);

      if (dto.decision === 'APPROVE') {
        if (doc.expiresOn && doc.expiresOn <= snap.today) throw new AppError(ErrorCode.DOCUMENT_ALREADY_EXPIRED);
        // The renewal replaces the previously approved copy in the same slot.
        await tx
          .update(driverDocuments)
          .set({ status: 'SUPERSEDED' })
          .where(
            and(
              eq(driverDocuments.driverProfileId, profileId),
              eq(driverDocuments.documentTypeId, doc.documentTypeId),
              doc.vehicleId ? eq(driverDocuments.vehicleId, doc.vehicleId) : isNull(driverDocuments.vehicleId),
              eq(driverDocuments.status, 'APPROVED'),
            ),
          );
      }
      await tx
        .update(driverDocuments)
        .set({
          status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          rejectionReason: dto.decision === 'REJECT' ? (dto.reason ?? null) : null,
          reviewedByAdminId: admin.adminId,
          reviewedAt: new Date(),
        })
        .where(eq(driverDocuments.id, documentId));
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: dto.decision === 'APPROVE' ? 'kyc.document_approved' : 'kyc.document_rejected',
          entityType: 'driver_profile',
          entityId: profileId,
          before: { status: doc.status },
          metadata: { documentId, reason: dto.reason ?? null },
        },
        tx,
      );
      return this.maybeAutoReinstate(tx, profile, admin);
    });

    this.events.publish('driver.document_reviewed', {
      userId: snap.profile.userId,
      documentId,
      status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      reason: dto.reason ?? null,
    });
    if (reinstated) await this.announce(snap.profile, DriverStatus.APPROVED, null);
    return this.detail(admin, profileId);
  }

  async reviewVehicle(admin: AdminPrincipal, profileId: string, vehicleId: string, dto: ReviewItemDto): Promise<AdminDriverDetail> {
    const snap = await this.scopedSnapshot(admin, profileId);
    const reinstated = await this.db.transaction(async (tx) => {
      const profile = await this.lock(tx, profileId);
      const [vehicle] = await tx
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.id, vehicleId), eq(vehicles.driverProfileId, profileId)))
        .for('update');
      if (!vehicle) throw new AppError(ErrorCode.NOT_FOUND);
      const allowed =
        vehicle.status === 'PENDING_REVIEW' || (vehicle.status === 'APPROVED' && dto.decision === 'REJECT');
      if (!allowed) throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      // The vehicle an approved driver is working with cannot be pulled out from under them;
      // suspend the driver first.
      if (dto.decision === 'REJECT' && profile.activeVehicleId === vehicleId && profile.status === 'APPROVED') {
        throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      }
      // A vehicle that waited in the queue past 1 January may have aged out meanwhile.
      if (dto.decision === 'APPROVE' && vehicleEligibility(vehicle, snap).length === 0) {
        throw new AppError(ErrorCode.VEHICLE_TOO_OLD);
      }
      await tx
        .update(vehicles)
        .set({
          status: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          rejectionReason: dto.decision === 'REJECT' ? (dto.reason ?? null) : null,
          reviewedByAdminId: admin.adminId,
          reviewedAt: new Date(),
        })
        .where(eq(vehicles.id, vehicleId));
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: dto.decision === 'APPROVE' ? 'kyc.vehicle_approved' : 'kyc.vehicle_rejected',
          entityType: 'driver_profile',
          entityId: profileId,
          before: { status: vehicle.status },
          metadata: { vehicleId, reason: dto.reason ?? null },
        },
        tx,
      );
      return dto.decision === 'APPROVE' ? this.maybeAutoReinstate(tx, profile, admin) : false;
    });
    if (reinstated) await this.announce(snap.profile, DriverStatus.APPROVED, null);
    return this.detail(admin, profileId);
  }

  async decide(admin: AdminPrincipal, profileId: string, dto: DriverDecisionDto): Promise<AdminDriverDetail> {
    const before = await this.scopedSnapshot(admin, profileId);
    const next: DriverStatus =
      dto.decision === 'APPROVE'
        ? DriverStatus.APPROVED
        : dto.decision === 'REQUEST_CHANGES'
          ? DriverStatus.CHANGES_REQUESTED
          : DriverStatus.REJECTED;

    await this.db.transaction(async (tx) => {
      const profile = await this.lock(tx, profileId);
      const from = profile.status as DriverStatus;
      const allowedFrom: DriverStatus[] =
        dto.decision === 'REJECT' ? ['PENDING_REVIEW', 'CHANGES_REQUESTED'] : ['PENDING_REVIEW'];
      if (!allowedFrom.includes(from)) throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);

      if (next === DriverStatus.APPROVED) {
        const snap = await this.repo.snapshot(profileId, tx);
        if (!snap?.evaluation.approvable || !snap.evaluation.approvableVehicleId) {
          throw new AppError(ErrorCode.KYC_REQUIREMENTS_NOT_MET, undefined, {
            blockers: snap?.evaluation.blockers ?? [],
          });
        }
        await tx
          .update(driverProfiles)
          .set({
            status: next,
            approvedAt: new Date(),
            approvedByAdminId: admin.adminId,
            decisionReason: null,
            activeVehicleId: snap.evaluation.approvableVehicleId,
          })
          .where(eq(driverProfiles.id, profileId));
        // user_roles belongs to the auth module, but granting the role must commit atomically
        // with the approval, so it is written here inside the same transaction.
        await tx
          .insert(userRoles)
          .values({ userId: profile.userId, roleCode: UserRole.DRIVER, grantedByAdminId: admin.adminId })
          .onConflictDoNothing();
      } else {
        await tx
          .update(driverProfiles)
          .set({ status: next, decisionReason: dto.reason ?? null })
          .where(eq(driverProfiles.id, profileId));
      }
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: `driver.${dto.decision.toLowerCase()}`,
          entityType: 'driver_profile',
          entityId: profileId,
          before: { status: from },
          after: { status: next },
          metadata: { reason: dto.reason ?? null },
        },
        tx,
      );
    });
    await this.announce(before.profile, next, dto.reason ?? null);
    return this.detail(admin, profileId);
  }

  async suspend(admin: AdminPrincipal, profileId: string, reason: string): Promise<AdminDriverDetail> {
    const before = await this.scopedSnapshot(admin, profileId);
    await this.db.transaction(async (tx) => {
      const profile = await this.lock(tx, profileId);
      if (profile.status !== 'APPROVED') throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      await this.setSuspended(tx, profileId, reason, { actorType: 'ADMIN', actorId: admin.adminId });
    });
    await this.announce(before.profile, DriverStatus.SUSPENDED, reason);
    return this.detail(admin, profileId);
  }

  async reinstate(admin: AdminPrincipal, profileId: string): Promise<AdminDriverDetail> {
    const before = await this.scopedSnapshot(admin, profileId);
    await this.db.transaction(async (tx) => {
      const profile = await this.lock(tx, profileId);
      if (profile.status !== 'SUSPENDED') throw new AppError(ErrorCode.INVALID_STATE_TRANSITION);
      const snap = await this.repo.snapshot(profileId, tx);
      if (!snap?.evaluation.approvable) {
        throw new AppError(ErrorCode.KYC_REQUIREMENTS_NOT_MET, undefined, { blockers: snap?.evaluation.blockers ?? [] });
      }
      await this.setApprovedAgain(tx, profile, snap, { actorType: 'ADMIN', actorId: admin.adminId });
    });
    await this.announce(before.profile, DriverStatus.APPROVED, null);
    return this.detail(admin, profileId);
  }

  /** Used by the expiry job (actor SYSTEM). Caller holds the profile lock. */
  async setSuspended(
    tx: DbOrTx,
    profileId: string,
    reason: string,
    actor: { actorType: 'ADMIN' | 'SYSTEM'; actorId: string | null },
  ): Promise<void> {
    await tx
      .update(driverProfiles)
      .set({ status: 'SUSPENDED', suspensionReason: reason })
      .where(eq(driverProfiles.id, profileId));
    await this.audit.record(
      {
        ...actor,
        action: 'driver.suspended',
        entityType: 'driver_profile',
        entityId: profileId,
        before: { status: 'APPROVED' },
        after: { status: 'SUSPENDED' },
        metadata: { reason },
      },
      tx,
    );
  }

  /** Publishes the change and drops cached status so guards see it at once. */
  async announce(profile: DriverProfileRow, status: DriverStatus, reason: string | null): Promise<void> {
    await this.drivers.invalidate(profile.userId);
    this.events.publish('driver.status_changed', {
      userId: profile.userId,
      driverProfileId: profile.id,
      status,
      reason,
    });
  }

  lock(tx: DbOrTx, profileId: string): Promise<DriverProfileRow> {
    return this.repo.lockProfile(tx, profileId).then((p) => {
      if (!p) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
      return p;
    });
  }

  private async setApprovedAgain(
    tx: DbOrTx,
    profile: DriverProfileRow,
    snap: KycSnapshot,
    actor: { actorType: 'ADMIN' | 'SYSTEM'; actorId: string | null },
  ): Promise<void> {
    const activeStillOk =
      profile.activeVehicleId && snap.vehicles.some((v) => v.id === profile.activeVehicleId && v.status === 'APPROVED');
    await tx
      .update(driverProfiles)
      .set({
        status: 'APPROVED',
        suspensionReason: null,
        activeVehicleId: activeStillOk ? profile.activeVehicleId : snap.evaluation.approvableVehicleId,
      })
      .where(eq(driverProfiles.id, profile.id));
    await this.audit.record(
      {
        ...actor,
        action: 'driver.reinstated',
        entityType: 'driver_profile',
        entityId: profile.id,
        before: { status: 'SUSPENDED' },
        after: { status: 'APPROVED' },
      },
      tx,
    );
  }

  /** A driver auto-suspended for an expired document is reinstated once the renewal is approved. */
  private async maybeAutoReinstate(tx: DbOrTx, profile: DriverProfileRow, admin: AdminPrincipal): Promise<boolean> {
    if (profile.status !== 'SUSPENDED' || !AUTO_SUSPENSIONS.includes(profile.suspensionReason ?? '')) return false;
    const snap = await this.repo.snapshot(profile.id, tx);
    if (!snap?.evaluation.approvable) return false;
    await this.setApprovedAgain(tx, profile, snap, { actorType: 'ADMIN', actorId: admin.adminId });
    return true;
  }

  private async scopedSnapshot(admin: AdminPrincipal, profileId: string): Promise<KycSnapshot> {
    const snap = await this.repo.snapshot(profileId);
    if (!snap) throw new AppError(ErrorCode.DRIVER_APPLICATION_NOT_FOUND);
    if (!inScope(scopeOf(admin), snap.city.countryId, snap.city.id)) throw new AppError(ErrorCode.ADMIN_SCOPE_DENIED);
    return snap;
  }
}
