import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ErrorCode,
  type IncidentSeverity,
  type IncidentStatus,
  type IncidentType,
  type LatLng,
  type MyIncidentDto,
  type ReportIncidentInput,
  type SafetySettingsDto,
  type SosInput,
} from '@vrumbora/contracts';
import { translate } from '@vrumbora/i18n';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  passengerProfiles,
  safetyIncidentEvents,
  safetyIncidents,
  tripShares,
  users,
} from '../../infrastructure/database/schema/index.js';
import { FavoritesFacade } from '../favorites/index.js';
import { NotificationsFacade } from '../notifications/index.js';
import { RideAccess, type RideSnapshot } from './ride-access.js';
import { TripSharesService } from './trip-shares.service.js';

type IncidentRow = typeof safetyIncidents.$inferSelect;

const REPORT_SEVERITY: Record<ReportIncidentInput['type'], IncidentSeverity> = {
  ACCIDENT: 'HIGH',
  HARASSMENT: 'HIGH',
  UNSAFE_DRIVING: 'MEDIUM',
  ROUTE_DEVIATION: 'MEDIUM',
  OTHER: 'LOW',
};

export const pointSql = (p: LatLng) => sql`ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography`;
export const mapsLink = (p: LatLng) => `https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * SOS, incident reports and the safety PIN setting.
 *
 * SOS has one goal: help reaches the person fast, even if their app dies a second later.
 * The incident is written first (ops see it on the dashboard immediately); then the trusted
 * circle is alerted — in the app for linked contacts, by SMS for everyone else — with a
 * live trip link when there is a ride, or a map link to the last known position.
 */
@Injectable()
export class SafetyService implements OnModuleInit {
  private readonly logger = new Logger('Safety');

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly rides: RideAccess,
    private readonly shares: TripSharesService,
    private readonly favorites: FavoritesFacade,
    private readonly notifications: NotificationsFacade,
    private readonly events: DomainEventBus,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('ride.pin_locked', ({ rideId, passengerUserId }) => this.pinLocked(rideId, passengerUserId));
  }

  // ---- SOS -------------------------------------------------------------------------------

  async sos(user: UserPrincipal, input: SosInput, now = new Date()): Promise<MyIncidentDto> {
    const ride = await this.rides.rideFor(user, input.rideId);
    const role = user.mode === 'DRIVER' && ride?.driverProfileId === user.driverProfileId ? 'DRIVER' : 'PASSENGER';
    const where = input.location ?? ride?.driverLocation ?? null;

    let incident: IncidentRow;
    try {
      incident = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(safetyIncidents)
          .values({
            rideId: ride?.id ?? null,
            reporterUserId: user.userId,
            reporterRole: role,
            type: 'SOS',
            severity: 'CRITICAL',
            location: where ? (pointSql(where) as unknown as string) : null,
          })
          .returning();
        await tx.insert(safetyIncidentEvents).values({ incidentId: row!.id, action: 'CREATED' });
        return row!;
      });
    } catch (e) {
      // Pressed again while an SOS is open: same alert, fresher position.
      if (!isUniqueViolation(e, 'safety_incidents_one_open_sos')) throw e;
      const [open] = await this.db
        .select()
        .from(safetyIncidents)
        .where(and(eq(safetyIncidents.reporterUserId, user.userId), eq(safetyIncidents.type, 'SOS'), ne(safetyIncidents.status, 'RESOLVED')));
      if (!open) throw e;
      if (input.location) await this.updateLocation(user.userId, open.id, input.location);
      // The link token is never stored, so a repeated press cannot return it again.
      return this.toMine(open, null);
    }
    this.logger.warn(`SOS ${incident.id} raised by a ${role.toLowerCase()}${ride ? ` on ride ${ride.id}` : ''}`);

    const shareUrl = ride && this.rides.isActive(ride) ? (await this.shares.newLink(ride.id, user.userId, incident.id)).url : null;
    const notified = await this.alertCircle(user.userId, ride, role, shareUrl, where);
    const [updated] = await this.db
      .update(safetyIncidents)
      .set({ contactsNotified: notified, contactsNotifiedAt: now })
      .where(eq(safetyIncidents.id, incident.id))
      .returning();
    await this.db.insert(safetyIncidentEvents).values({ incidentId: incident.id, action: 'CONTACTS_NOTIFIED', note: String(notified) });
    return this.toMine(updated!, shareUrl);
  }

  private async alertCircle(
    userId: string,
    ride: RideSnapshot | null,
    role: 'PASSENGER' | 'DRIVER',
    shareUrl: string | null,
    where: LatLng | null,
  ): Promise<number> {
    const [me] = await this.db
      .select({ first: users.firstName, last: users.lastName, locale: users.preferredLocale })
      .from(users)
      .where(eq(users.id, userId));
    const name = [me?.first, me?.last].filter(Boolean).join(' ') || '—';
    const link = shareUrl ?? (where ? mapsLink(where) : '');
    const recipients = await this.favorites.sosRecipients(userId);
    const v = role === 'PASSENGER' ? ride?.vehicle : null;
    // The car as a person reads it, in their language: "Toyota Yaris branco · LD-12-34-AB".
    const vehicleIn = (locale: string | null) =>
      v ? `${v.make} ${v.model} (${translate(locale, `onboarding.colors.${v.color}`)}) · ${v.plateNumber}.` : '';
    await this.notifications.notify({
      userIds: recipients.flatMap((r) => (r.userId ? [r.userId] : [])),
      type: 'SOS_CONTACT',
      titleKey: 'notify.sosTitle',
      bodyKey: link ? 'notify.sosBody' : 'notify.sosBodyNoLink',
      params: { name, url: link },
      urgent: true,
    });
    // Everyone gets the SMS too: an SOS must not depend on the contact's app being open.
    // People without the app get it in the language of the person asking for help.
    const sent = await Promise.all(
      recipients.map((r) => {
        const locale = r.locale ?? me?.locale ?? null;
        return this.notifications.sms(
          r.phoneE164,
          translate(locale, link ? 'safety.sosSms' : 'safety.sosSmsNoLink', { name, url: link, vehicle: vehicleIn(locale) }),
        );
      }),
    );
    return sent.filter(Boolean).length;
  }

  /** The app keeps sending the position while the SOS screen is open. */
  async updateLocation(userId: string, incidentId: string, location: LatLng): Promise<void> {
    const res = await this.db
      .update(safetyIncidents)
      .set({ location: pointSql(location) as unknown as string })
      .where(and(eq(safetyIncidents.id, incidentId), eq(safetyIncidents.reporterUserId, userId), ne(safetyIncidents.status, 'RESOLVED')))
      .returning({ id: safetyIncidents.id });
    if (res.length === 0) throw new AppError(ErrorCode.INCIDENT_CLOSED);
  }

  /** "I am safe": closes the SOS and tells the circle. Ops still see the full record. */
  async markSafe(userId: string, incidentId: string, now = new Date()): Promise<MyIncidentDto> {
    const [row] = await this.db.transaction(async (tx) => {
      const res = await tx
        .update(safetyIncidents)
        .set({ status: 'RESOLVED', resolvedAt: now })
        .where(
          and(
            eq(safetyIncidents.id, incidentId),
            eq(safetyIncidents.reporterUserId, userId),
            eq(safetyIncidents.type, 'SOS'),
            ne(safetyIncidents.status, 'RESOLVED'),
          ),
        )
        .returning();
      if (res.length > 0) await tx.insert(safetyIncidentEvents).values({ incidentId, action: 'CANCELLED_BY_USER' });
      return res;
    });
    if (!row) throw new AppError(ErrorCode.INCIDENT_CLOSED);
    await this.db.update(tripShares).set({ revokedAt: now }).where(eq(tripShares.incidentId, incidentId));
    const [me] = await this.db.select({ first: users.firstName }).from(users).where(eq(users.id, userId));
    const recipients = await this.favorites.sosRecipients(userId);
    const params = { name: me?.first ?? '—' };
    await this.notifications.notify({
      userIds: recipients.flatMap((r) => (r.userId ? [r.userId] : [])),
      type: 'SOS_SAFE',
      titleKey: 'notify.safeTitle',
      bodyKey: 'notify.safeBody',
      params,
    });
    if (row.contactsNotified > 0) {
      await Promise.all(recipients.map((r) => this.notifications.sms(r.phoneE164, translate(r.locale, 'safety.safeSms', params))));
    }
    return this.toMine(row, null);
  }

  // ---- Reports ---------------------------------------------------------------------------

  async report(user: UserPrincipal, input: ReportIncidentInput): Promise<MyIncidentDto> {
    const ride = input.rideId ? await this.rides.rideFor(user, input.rideId) : null;
    const role = user.mode === 'DRIVER' && ride?.driverProfileId === user.driverProfileId ? 'DRIVER' : 'PASSENGER';
    const row = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(safetyIncidents)
        .values({
          rideId: ride?.id ?? null,
          reporterUserId: user.userId,
          reporterRole: role,
          type: input.type,
          severity: REPORT_SEVERITY[input.type],
          description: input.description,
          location: input.location ? (pointSql(input.location) as unknown as string) : null,
        })
        .returning();
      await tx.insert(safetyIncidentEvents).values({ incidentId: row!.id, action: 'CREATED' });
      return row!;
    });
    return this.toMine(row, null);
  }

  async mine(userId: string): Promise<MyIncidentDto[]> {
    const rows = await this.db
      .select()
      .from(safetyIncidents)
      .where(eq(safetyIncidents.reporterUserId, userId))
      .orderBy(desc(safetyIncidents.createdAt))
      .limit(50);
    return rows.map((r) => this.toMine(r, null));
  }

  /** Too many wrong PINs: alert the safety team and warn the passenger. */
  private async pinLocked(rideId: string, passengerUserId: string): Promise<void> {
    const [row] = await this.db
      .insert(safetyIncidents)
      .values({ rideId, reporterUserId: passengerUserId, reporterRole: 'PASSENGER', type: 'PIN_FAILURES', severity: 'HIGH' })
      .returning();
    await this.db.insert(safetyIncidentEvents).values({ incidentId: row!.id, action: 'CREATED' });
    this.logger.warn(`Safety PIN locked on ride ${rideId}: incident ${row!.id}`);
    await this.notifications.notify({
      userIds: [passengerUserId],
      type: 'PIN_LOCKED',
      titleKey: 'notify.pinLockedTitle',
      bodyKey: 'notify.pinLockedBody',
      entityType: 'RIDE',
      entityId: rideId,
      urgent: true,
    });
  }

  // ---- Settings --------------------------------------------------------------------------

  async settings(userId: string): Promise<SafetySettingsDto> {
    const [p] = await this.db.select({ pin: passengerProfiles.safetyPinEnabled }).from(passengerProfiles).where(eq(passengerProfiles.userId, userId));
    return { safetyPinEnabled: p?.pin ?? false };
  }

  /** Applies to rides assigned from now on. */
  async setSettings(userId: string, input: SafetySettingsDto): Promise<SafetySettingsDto> {
    await this.db
      .insert(passengerProfiles)
      .values({ userId, safetyPinEnabled: input.safetyPinEnabled })
      .onConflictDoUpdate({ target: passengerProfiles.userId, set: { safetyPinEnabled: input.safetyPinEnabled } });
    return this.settings(userId);
  }

  // ---- helpers ---------------------------------------------------------------------------

  private toMine(r: IncidentRow, shareUrl: string | null): MyIncidentDto {
    return {
      id: r.id,
      type: r.type as IncidentType,
      severity: r.severity as IncidentSeverity,
      status: r.status as IncidentStatus,
      rideId: r.rideId,
      contactsNotified: r.contactsNotified,
      shareUrl,
      acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }
}
