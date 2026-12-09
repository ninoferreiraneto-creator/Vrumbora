import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { DriverStatus } from '@vrumbora/contracts';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  cities,
  cityVehicleCategories,
  driverDocuments,
  driverProfiles,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { AuditService } from '../admin/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { DriverApplicationService } from './driver-application.service.js';
import {
  AUTO_SUSPENSION_DOCUMENT_EXPIRED,
  AUTO_SUSPENSION_VEHICLE_TOO_OLD,
  KycReviewService,
} from './kyc-review.service.js';
import { KycRepository, vehicleEligibility, type DriverProfileRow } from './kyc.repository.js';

const INTERVAL_MS = 60 * 60 * 1000;
const LOCK_KEY = 'job:kyc-expiry:lock';
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

/**
 * Hourly: marks documents past their expiry date (in the city's own time zone) as EXPIRED,
 * moves vehicles that passed their category's age limit to a category they still qualify
 * for (or retires them), suspends approved drivers who no longer meet the requirements,
 * and deletes abandoned upload tickets. A Redis lock makes sure only one API instance runs it at a time.
 */
@Injectable()
export class DocumentExpiryJob implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('DocumentExpiryJob');
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) private readonly env: Env,
    private readonly repo: KycRepository,
    private readonly review: KycReviewService,
    private readonly applications: DriverApplicationService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    // Tests call runOnce() directly so they control timing.
    if (this.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    const acquired = await this.redis.set(LOCK_KEY, '1', 'EX', 15 * 60, 'NX');
    if (!acquired) return;
    try {
      const r = await this.runOnce();
      if (r.expired || r.suspended || r.purged || r.vehiclesRecategorized || r.vehiclesRetired) this.logger.log(JSON.stringify(r));
    } catch (e) {
      this.logger.error('KYC expiry run failed', e as Error);
    } finally {
      await this.redis.del(LOCK_KEY);
    }
  }

  async runOnce(now = new Date()): Promise<{
    expired: number;
    suspended: number;
    purged: number;
    vehiclesRecategorized: number;
    vehiclesRetired: number;
  }> {
    const aging = await this.ageOutVehicles(now);
    const cityToday = sql`(${now.toISOString()}::timestamptz AT TIME ZONE ${cities.timezone})::date`;
    const due = await this.db
      .select({ id: driverDocuments.id, profileId: driverDocuments.driverProfileId })
      .from(driverDocuments)
      .innerJoin(driverProfiles, eq(driverProfiles.id, driverDocuments.driverProfileId))
      .innerJoin(cities, eq(cities.id, driverProfiles.cityId))
      .where(
        and(
          inArray(driverDocuments.status, ['APPROVED', 'PENDING_REVIEW']),
          sql`${driverDocuments.expiresOn} <= ${cityToday}`,
        ),
      );
    if (due.length) {
      await this.db
        .update(driverDocuments)
        .set({ status: 'EXPIRED' })
        .where(inArray(driverDocuments.id, due.map((d) => d.id)));
    }

    let suspended = aging.suspended;
    for (const profileId of new Set(due.map((d) => d.profileId))) {
      if (await this.suspendIfNonCompliant(profileId, AUTO_SUSPENSION_DOCUMENT_EXPIRED)) suspended++;
    }

    const purged = await this.applications.purgeStaleUploads(new Date(now.getTime() - STALE_UPLOAD_MS));
    return {
      expired: due.length,
      suspended,
      purged,
      vehiclesRecategorized: aging.recategorized,
      vehiclesRetired: aging.retired,
    };
  }

  /**
   * Vehicles past the age limit of their category, by the city's calendar year. Each moves to
   * the first category (city order) it still qualifies for, e.g. Comfort (7 years) → Economy
   * (10 years); with none left it is retired (INACTIVE, plate freed). A driver left without a
   * usable vehicle is suspended until a newer one is approved.
   */
  private async ageOutVehicles(now: Date): Promise<{ recategorized: number; retired: number; suspended: number }> {
    const cityYear = sql`extract(year from (${now.toISOString()}::timestamptz AT TIME ZONE ${cities.timezone}))`;
    const aged = await this.db
      .select({ vehicleId: vehicles.id, profileId: vehicles.driverProfileId, cityYear: sql<string>`${cityYear}::int` })
      .from(vehicles)
      .innerJoin(driverProfiles, eq(driverProfiles.id, vehicles.driverProfileId))
      .innerJoin(cities, eq(cities.id, driverProfiles.cityId))
      .innerJoin(
        cityVehicleCategories,
        and(
          eq(cityVehicleCategories.cityId, driverProfiles.cityId),
          eq(cityVehicleCategories.vehicleCategoryId, vehicles.vehicleCategoryId),
        ),
      )
      .where(
        and(
          inArray(vehicles.status, ['PENDING_REVIEW', 'APPROVED']),
          sql`${cityVehicleCategories.maxVehicleAgeYears} IS NOT NULL`,
          sql`${cityYear} - ${vehicles.year} > ${cityVehicleCategories.maxVehicleAgeYears}`,
        ),
      );

    let recategorized = 0;
    let retired = 0;
    const touchedProfiles = new Set<string>();
    for (const row of aged) {
      await this.db.transaction(async (tx) => {
        await this.repo.lockProfile(tx, row.profileId);
        const snap = await this.repo.snapshot(row.profileId, tx);
        const vehicle = snap?.vehicles.find((v) => v.id === row.vehicleId);
        if (!snap || !vehicle) return;
        const fallback = vehicleEligibility(vehicle, { ...snap, currentYear: Number(row.cityYear) })[0];
        if (fallback) {
          await tx.update(vehicles).set({ vehicleCategoryId: fallback.id }).where(eq(vehicles.id, vehicle.id));
          recategorized++;
        } else {
          await tx
            .update(vehicles)
            .set({ status: 'INACTIVE', rejectionReason: AUTO_SUSPENSION_VEHICLE_TOO_OLD })
            .where(eq(vehicles.id, vehicle.id));
          retired++;
          touchedProfiles.add(row.profileId);
        }
        await this.audit.record(
          {
            actorType: 'SYSTEM',
            action: fallback ? 'driver.vehicle_recategorized' : 'driver.vehicle_retired',
            entityType: 'driver_profile',
            entityId: row.profileId,
            metadata: { vehicleId: vehicle.id, from: vehicle.vehicleCategoryId, to: fallback?.id ?? null, year: vehicle.year },
          },
          tx,
        );
      });
    }

    let suspended = 0;
    for (const profileId of touchedProfiles) {
      if (await this.suspendIfNonCompliant(profileId, AUTO_SUSPENSION_VEHICLE_TOO_OLD)) suspended++;
    }
    return { recategorized, retired, suspended };
  }

  /**
   * Suspends an approved driver who no longer meets the requirements; if they still do but
   * their active vehicle was retired, switches them to another approved vehicle.
   */
  private async suspendIfNonCompliant(profileId: string, reason: string): Promise<boolean> {
    const suspended = await this.db.transaction(async (tx): Promise<DriverProfileRow | null> => {
      const p = await this.repo.lockProfile(tx, profileId);
      if (p?.status !== DriverStatus.APPROVED) return null;
      const snap = await this.repo.snapshot(profileId, tx);
      if (!snap) return null;
      if (snap.evaluation.approvable) {
        const active = snap.vehicles.find((v) => v.id === p.activeVehicleId);
        if (active?.status !== 'APPROVED' && snap.evaluation.approvableVehicleId) {
          await tx
            .update(driverProfiles)
            .set({ activeVehicleId: snap.evaluation.approvableVehicleId })
            .where(eq(driverProfiles.id, profileId));
        }
        return null;
      }
      await this.review.setSuspended(tx, profileId, reason, { actorType: 'SYSTEM', actorId: null });
      return p;
    });
    if (!suspended) return false;
    await this.review.announce(suspended, DriverStatus.SUSPENDED, reason);
    return true;
  }
}
