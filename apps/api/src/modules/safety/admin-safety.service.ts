import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AdminIncidentActionInput,
  type AdminIncidentDetail,
  type AdminIncidentListItem,
  type AdminIncidentListResponse,
  type AdminIncidentsQuery,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentType,
} from '@vrumbora/contracts';
import { and, asc, count, desc, eq, inArray, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  adminUsers,
  cities,
  rides,
  safetyIncidentEvents,
  safetyIncidents,
  users,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, scopeOf } from '../admin/index.js';
import { NotificationsFacade } from '../notifications/index.js';
import { RideAccess } from './ride-access.js';

const NEXT: Record<AdminIncidentActionInput['action'], { to: IncidentStatus | null; event: string }> = {
  ACKNOWLEDGE: { to: 'ACKNOWLEDGED', event: 'ACKNOWLEDGED' },
  ESCALATE: { to: 'ESCALATED', event: 'ESCALATED' },
  RESOLVE: { to: 'RESOLVED', event: 'RESOLVED' },
  NOTE: { to: null, event: 'NOTE' },
};

/** The safety team's incident queue. Scoped like rides: by the ride's city, else the reporter's country. */
@Injectable()
export class AdminSafetyService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly rides: RideAccess,
    private readonly notifications: NotificationsFacade,
    private readonly events: DomainEventBus,
  ) {}

  async list(admin: AdminPrincipal, q: AdminIncidentsQuery): Promise<AdminIncidentListResponse> {
    const c = q.cursor ? decodeCursor(q.cursor) : null;
    const statusCond =
      q.status === 'ALL' ? undefined : q.status === 'ACTIVE' ? ne(safetyIncidents.status, 'RESOLVED') : eq(safetyIncidents.status, q.status);
    const rows = await this.base()
      .where(
        and(
          this.scopeCond(admin),
          statusCond,
          c ? or(lt(safetyIncidents.createdAt, c.t), and(eq(safetyIncidents.createdAt, c.t), lt(safetyIncidents.id, c.id))) : undefined,
        ),
      )
      .orderBy(desc(safetyIncidents.createdAt), desc(safetyIncidents.id))
      .limit(q.limit + 1);
    const [open] = await this.db
      .select({ n: count() })
      .from(safetyIncidents)
      .leftJoin(rides, eq(rides.id, safetyIncidents.rideId))
      .leftJoin(cities, eq(cities.id, rides.cityId))
      .innerJoin(users, eq(users.id, safetyIncidents.reporterUserId))
      .where(and(this.scopeCond(admin), eq(safetyIncidents.type, 'SOS'), ne(safetyIncidents.status, 'RESOLVED')));
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toItem),
      openSos: open?.n ?? 0,
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.i.createdAt, last.i.id) : null,
    };
  }

  async detail(admin: AdminPrincipal, id: string): Promise<AdminIncidentDetail> {
    const [row] = await this.base().where(and(eq(safetyIncidents.id, id), this.scopeCond(admin))).limit(1);
    if (!row) throw new AppError(ErrorCode.NOT_FOUND);
    const timeline = await this.db
      .select({ action: safetyIncidentEvents.action, adminName: adminUsers.displayName, note: safetyIncidentEvents.note, at: safetyIncidentEvents.createdAt })
      .from(safetyIncidentEvents)
      .leftJoin(adminUsers, eq(adminUsers.id, safetyIncidentEvents.adminId))
      .where(eq(safetyIncidentEvents.incidentId, id))
      .orderBy(asc(safetyIncidentEvents.createdAt), asc(safetyIncidentEvents.id));
    const ride = row.i.rideId ? await this.rides.snapshot(row.i.rideId) : null;
    return {
      ...toItem(row),
      description: row.i.description,
      reporterPhone: row.reporterPhone,
      location: row.lat === null || row.lng === null ? null : { lat: Number(row.lat), lng: Number(row.lng) },
      contactsNotified: row.i.contactsNotified,
      contactsNotifiedAt: row.i.contactsNotifiedAt?.toISOString() ?? null,
      resolvedAt: row.i.resolvedAt?.toISOString() ?? null,
      ride: ride && {
        id: ride.id,
        status: ride.status,
        pickupAddress: ride.pickup.address,
        dropoffAddress: ride.dropoff.address,
        passengerName: ride.passengerFirstName,
        passengerPhone: ride.passengerPhone,
        driverName: ride.driverFirstName,
        driverPhone: ride.driverPhone,
        vehicle: ride.vehicle ? `${ride.vehicle.make} ${ride.vehicle.model} · ${ride.vehicle.plateNumber}` : null,
        driverLocation: ride.driverLocation,
      },
      timeline: timeline.map((t) => ({ action: t.action, adminName: t.adminName, note: t.note, at: t.at.toISOString() })),
    };
  }

  async act(admin: AdminPrincipal, id: string, input: AdminIncidentActionInput, ip: string | undefined, now = new Date()): Promise<AdminIncidentDetail> {
    const before = await this.detail(admin, id);
    const step = NEXT[input.action];
    if (before.status === 'RESOLVED' && step.to !== null) throw new AppError(ErrorCode.INCIDENT_CLOSED);
    await this.db.transaction(async (tx) => {
      if (step.to) {
        const set: Partial<typeof safetyIncidents.$inferInsert> = { status: step.to, assignedAdminId: admin.adminId };
        if (step.to === 'ACKNOWLEDGED' || !before.acknowledgedAt) set.acknowledgedAt = sql`COALESCE(${safetyIncidents.acknowledgedAt}, ${now.toISOString()}::timestamptz)` as unknown as Date;
        if (step.to === 'RESOLVED') set.resolvedAt = now;
        const res = await tx
          .update(safetyIncidents)
          .set(set)
          .where(and(eq(safetyIncidents.id, id), ne(safetyIncidents.status, 'RESOLVED')))
          .returning({ id: safetyIncidents.id });
        if (res.length === 0) throw new AppError(ErrorCode.INCIDENT_CLOSED);
      }
      await tx.insert(safetyIncidentEvents).values({ incidentId: id, action: step.event, adminId: admin.adminId, note: input.note ?? null });
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: admin.adminId,
          action: `safety.incident.${input.action.toLowerCase()}`,
          entityType: 'safety_incident',
          entityId: id,
          before: { status: before.status },
          after: { status: step.to ?? before.status },
          metadata: input.note ? { note: input.note } : undefined,
          ip: ip ?? null,
        },
        tx,
      );
    });
    // Tell the person their SOS was seen: a human is on it.
    if (input.action === 'ACKNOWLEDGE' && before.type === 'SOS' && !before.acknowledgedAt) {
      const [r] = await this.db.select({ userId: safetyIncidents.reporterUserId }).from(safetyIncidents).where(eq(safetyIncidents.id, id));
      if (r) {
        this.events.publish('safety.sos.acknowledged', { userId: r.userId, incidentId: id });
        await this.notifications.notify({
          userIds: [r.userId],
          type: 'SOS_ACKNOWLEDGED',
          titleKey: 'notify.sosAckTitle',
          bodyKey: 'notify.sosAckBody',
          entityType: 'INCIDENT',
          entityId: id,
          urgent: true,
        });
      }
    }
    return this.detail(admin, id);
  }

  private base() {
    return this.db
      .select({
        i: safetyIncidents,
        lat: sql<number | null>`ST_Y(${safetyIncidents.location}::geometry)`,
        lng: sql<number | null>`ST_X(${safetyIncidents.location}::geometry)`,
        first: users.firstName,
        last: users.lastName,
        reporterPhone: users.phoneE164,
        cityName: cities.name,
      })
      .from(safetyIncidents)
      .innerJoin(users, eq(users.id, safetyIncidents.reporterUserId))
      .leftJoin(rides, eq(rides.id, safetyIncidents.rideId))
      .leftJoin(cities, eq(cities.id, rides.cityId));
  }

  /** Deny by default: an admin limited to some countries/cities sees only incidents there. */
  private scopeCond(admin: AdminPrincipal): SQL | undefined {
    const scope = scopeOf(admin);
    const conds: SQL[] = [];
    if (scope.countries) {
      if (scope.countries.length === 0) return sql`false`;
      conds.push(inArray(sql`COALESCE(${cities.countryId}, ${users.homeCountryId})`, scope.countries));
    }
    if (scope.cities) conds.push(inArray(rides.cityId, scope.cities));
    return conds.length ? and(...conds) : undefined;
  }
}

type BaseRow = Awaited<ReturnType<ReturnType<AdminSafetyService['base']>['execute']>>[number];

function toItem(r: BaseRow): AdminIncidentListItem {
  return {
    id: r.i.id,
    type: r.i.type as IncidentType,
    severity: r.i.severity as IncidentSeverity,
    status: r.i.status as IncidentStatus,
    reporterName: [r.first, r.last].filter(Boolean).join(' ') || '—',
    reporterRole: r.i.reporterRole as 'PASSENGER' | 'DRIVER',
    cityName: r.cityName ?? null,
    rideId: r.i.rideId,
    createdAt: r.i.createdAt.toISOString(),
    acknowledgedAt: r.i.acknowledgedAt?.toISOString() ?? null,
  };
}

const encodeCursor = (t: Date, id: string) => Buffer.from(JSON.stringify([t.toISOString(), id])).toString('base64url');
function decodeCursor(s: string): { t: Date; id: string } {
  try {
    const [t, id] = JSON.parse(Buffer.from(s, 'base64url').toString()) as [string, string];
    const d = new Date(t);
    if (Number.isNaN(d.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad');
    return { t: d, id };
  } catch {
    throw new AppError(ErrorCode.VALIDATION_FAILED);
  }
}
