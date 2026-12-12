import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type AdminAuditQuery, type AdminAuditResponse } from '@vrumbora/contracts';
import { and, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  adminUsers,
  auditLogs,
  authSessions,
  changeTransfers,
  deviceTokens,
  driverProfiles,
  favoriteDrivers,
  ledgerAccounts,
  ledgerEntries,
  notifications,
  passengerProfiles,
  ratings,
  rides,
  safetyIncidents,
  supportMessages,
  supportTickets,
  trustedContacts,
  userRoles,
  users,
  vehicles,
} from '../../infrastructure/database/schema/index.js';
import { AuditService } from '../admin/index.js';
import { SessionService } from '../auth/index.js';
import { LedgerFacade } from '../ledger/index.js';
import { DriverLocationStore } from '../location/index.js';

const ACTIVE = ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'] as const;

/**
 * The person's rights over their data: a copy of everything we hold about them, and
 * deleting the account. Deleting anonymises the person; trip, money and safety records are
 * kept without their identity because the law and other people (drivers, passengers,
 * auditors) depend on them.
 */
@Injectable()
export class PrivacyService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly store: DriverLocationStore,
    private readonly sessions: SessionService,
    private readonly ledger: LedgerFacade,
  ) {}

  async export(userId: string): Promise<Record<string, unknown>> {
    const [user] = await this.db
      .select({
        id: users.id,
        phone: users.phoneE164,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        preferredLocale: users.preferredLocale,
        status: users.status,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!user) throw new AppError(ErrorCode.NOT_FOUND);
    const [driver] = await this.db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
    const rideCols = {
      id: rides.id,
      status: rides.status,
      requestedAt: rides.requestedAt,
      completedAt: rides.completedAt,
      pickupAddress: rides.pickupAddress,
      dropoffAddress: rides.dropoffAddress,
      currency: rides.currency,
      agreedFareMinor: rides.agreedFareMinor,
      cashPayableMinor: rides.cashPayableMinor,
      creditsAppliedMinor: rides.creditsAppliedMinor,
      promoDiscountMinor: rides.promoDiscountMinor,
    };
    const [
      roles,
      passengerSettings,
      asPassenger,
      asDriver,
      ratingsGiven,
      contacts,
      favorites,
      tickets,
      money,
      changes,
      incidents,
      inbox,
      sessions,
      myVehicles,
    ] = await Promise.all([
      this.db.select({ role: userRoles.roleCode }).from(userRoles).where(eq(userRoles.userId, userId)),
      this.db.select().from(passengerProfiles).where(eq(passengerProfiles.userId, userId)),
      this.db.select(rideCols).from(rides).where(eq(rides.passengerUserId, userId)).orderBy(desc(rides.requestedAt)),
      driver ? this.db.select(rideCols).from(rides).where(eq(rides.driverProfileId, driver.id)).orderBy(desc(rides.requestedAt)) : Promise.resolve([]),
      this.db.select({ rideId: ratings.rideId, stars: ratings.stars, tags: ratings.tags, comment: ratings.comment, createdAt: ratings.createdAt }).from(ratings).where(eq(ratings.raterUserId, userId)),
      this.db
        .select({ name: trustedContacts.displayName, phone: trustedContacts.contactPhoneE164, relationship: trustedContacts.relationship, status: trustedContacts.status })
        .from(trustedContacts)
        .where(eq(trustedContacts.ownerUserId, userId)),
      this.db.select({ driverProfileId: favoriteDrivers.driverProfileId, createdAt: favoriteDrivers.createdAt }).from(favoriteDrivers).where(eq(favoriteDrivers.passengerUserId, userId)),
      this.ticketsWithMessages(userId),
      this.db
        .select({ kind: ledgerEntries.kind, amountMinor: ledgerEntries.amountMinor, currency: ledgerAccounts.currency, rideId: ledgerEntries.rideId, createdAt: ledgerEntries.createdAt })
        .from(ledgerEntries)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
        .where(or(eq(ledgerAccounts.userId, userId), driver ? eq(ledgerAccounts.driverProfileId, driver.id) : sql`false`))
        .orderBy(desc(ledgerEntries.createdAt)),
      this.db.select().from(changeTransfers).where(or(eq(changeTransfers.passengerUserId, userId), driver ? eq(changeTransfers.driverProfileId, driver.id) : sql`false`)),
      this.db
        .select({ id: safetyIncidents.id, type: safetyIncidents.type, status: safetyIncidents.status, rideId: safetyIncidents.rideId, description: safetyIncidents.description, createdAt: safetyIncidents.createdAt })
        .from(safetyIncidents)
        .where(eq(safetyIncidents.reporterUserId, userId)),
      this.db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(200),
      this.db
        .select({ deviceId: authSessions.deviceId, createdAt: authSessions.createdAt, lastUsedAt: authSessions.lastUsedAt, revokedAt: authSessions.revokedAt })
        .from(authSessions)
        .where(eq(authSessions.userId, userId)),
      driver ? this.db.select({ make: vehicles.make, model: vehicles.model, year: vehicles.year, color: vehicles.color, plate: vehicles.plateNumber, status: vehicles.status }).from(vehicles).where(eq(vehicles.driverProfileId, driver.id)) : Promise.resolve([]),
    ]);
    await this.audit.record({ actorType: 'USER', actorId: userId, action: 'privacy.exported', entityType: 'USER', entityId: userId });
    return {
      generatedAt: new Date().toISOString(),
      notice: 'Copy of the personal data VRUMBORA holds about this account.',
      user,
      roles: roles.map((r) => r.role),
      passengerSettings: passengerSettings[0] ?? null,
      driver: driver ? { id: driver.id, status: driver.status, cityId: driver.cityId, approvedAt: driver.approvedAt, vehicles: myVehicles } : null,
      ridesAsPassenger: asPassenger,
      ridesAsDriver: asDriver,
      ratingsGiven,
      trustedContacts: contacts,
      favoriteDrivers: favorites,
      supportTickets: tickets,
      moneyMovements: money,
      changeTransfers: changes,
      safetyReports: incidents,
      notifications: inbox,
      sessions,
    };
  }

  /** Irreversible. Refused while something still ties the person to an open obligation. */
  async deleteAccount(userId: string, confirm: string, forfeitCredits = false, now = new Date()): Promise<void> {
    if (!['DELETE', 'APAGAR', 'ELIMINAR'].includes(confirm.toUpperCase())) throw new AppError(ErrorCode.CONFIRMATION_REQUIRED);
    const [driver] = await this.db.select({ id: driverProfiles.id }).from(driverProfiles).where(eq(driverProfiles.userId, userId));
    const [active] = await this.db
      .select({ id: rides.id })
      .from(rides)
      .where(and(inArray(rides.status, [...ACTIVE]), or(eq(rides.passengerUserId, userId), driver ? eq(rides.driverProfileId, driver.id) : sql`false`)))
      .limit(1);
    if (active) throw new AppError(ErrorCode.ACTIVE_RIDE_IN_PROGRESS);
    await this.db.transaction(async (tx) => {
      // Money owed either way between a driver and the company must be settled first.
      if (driver) {
        const [owed] = await tx
          .select({ id: ledgerAccounts.id })
          .from(ledgerAccounts)
          .where(and(eq(ledgerAccounts.driverProfileId, driver.id), ne(ledgerAccounts.balanceMinor, 0)))
          .limit(1)
          .for('update');
        if (owed) throw new AppError(ErrorCode.ACCOUNT_HAS_BALANCE);
      }
      // Unused passenger credits cannot be cashed out: the person may give them up, but
      // only knowingly. Locked so a change confirmed at the same moment is not lost.
      const credits = await tx
        .select({ currency: ledgerAccounts.currency, balanceMinor: ledgerAccounts.balanceMinor })
        .from(ledgerAccounts)
        .where(and(eq(ledgerAccounts.userId, userId), eq(ledgerAccounts.ownerType, 'USER_CREDITS'), ne(ledgerAccounts.balanceMinor, 0)))
        .for('update');
      if (credits.length > 0 && !forfeitCredits) {
        const c = credits[0]!;
        throw new AppError(ErrorCode.CREDITS_FORFEIT_REQUIRED, undefined, { currency: c.currency, amountMinor: c.balanceMinor });
      }
      for (const c of credits) {
        await this.ledger.post(tx, {
          type: 'ADJUSTMENT',
          currency: c.currency,
          idempotencyKey: `privacy:${userId}:forfeit:${c.currency}`,
          createdBy: { type: 'USER', id: userId },
          memo: 'Unused credits given up when the account was deleted',
          lines: [
            { owner: { type: 'USER_CREDITS', userId }, amountMinor: -c.balanceMinor, kind: 'ADJUSTMENT' },
            { owner: { type: 'PLATFORM', code: 'ADJUSTMENTS' }, amountMinor: c.balanceMinor, kind: 'ADJUSTMENT' },
          ],
        });
      }
      await tx
        .update(users)
        .set({
          // Frees the phone number: the person can sign up again as a new account.
          phoneE164: `deleted:${userId}`,
          email: null,
          firstName: null,
          lastName: null,
          status: 'DELETED',
          tokenVersion: sql`${users.tokenVersion} + 1`,
        })
        .where(eq(users.id, userId));
      await tx.update(authSessions).set({ revokedAt: now, revokeReason: 'ACCOUNT_DELETED' }).where(and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)));
      await tx.delete(deviceTokens).where(eq(deviceTokens.userId, userId));
      await tx.delete(trustedContacts).where(eq(trustedContacts.ownerUserId, userId));
      await tx.update(trustedContacts).set({ contactUserId: null, status: 'DECLINED' }).where(eq(trustedContacts.contactUserId, userId));
      await tx.delete(favoriteDrivers).where(eq(favoriteDrivers.passengerUserId, userId));
      await tx.delete(notifications).where(eq(notifications.userId, userId));
      if (driver) await tx.update(driverProfiles).set({ status: 'SUSPENDED' }).where(eq(driverProfiles.id, driver.id));
      await this.audit.record({ actorType: 'USER', actorId: userId, action: 'privacy.account_deleted', entityType: 'USER', entityId: userId, metadata: { creditsForfeited: credits } }, tx);
    });
    // Drop the cached auth state so the old access token stops working at once.
    await this.sessions.invalidateUserAuthState(userId);
    if (driver) await this.store.remove(driver.id);
  }

  async auditLog(q: AdminAuditQuery): Promise<AdminAuditResponse> {
    const conds: (SQL | undefined)[] = [];
    if (q.action) conds.push(sql`${auditLogs.action} ILIKE ${`${q.action.replace(/[%_\\]/g, '\\$&')}%`}`);
    if (q.entityId) conds.push(eq(auditLogs.entityId, q.entityId));
    if (q.cursor) conds.push(lt(auditLogs.id, q.cursor));
    const rows = await this.db
      .select({ a: auditLogs, adminName: adminUsers.displayName })
      .from(auditLogs)
      .leftJoin(adminUsers, and(eq(auditLogs.actorType, 'ADMIN'), eq(adminUsers.id, auditLogs.actorId)))
      .where(and(...conds))
      .orderBy(desc(auditLogs.id))
      .limit(q.limit + 1);
    const items = rows.slice(0, q.limit).map((r) => ({
      id: r.a.id,
      actorType: r.a.actorType as 'ADMIN' | 'USER' | 'SYSTEM',
      actorName: r.adminName,
      action: r.a.action,
      entityType: r.a.entityType,
      entityId: r.a.entityId,
      before: r.a.before,
      after: r.a.after,
      metadata: r.a.metadata,
      createdAt: r.a.createdAt.toISOString(),
    }));
    return { items, nextCursor: rows.length > q.limit ? items[items.length - 1]!.id : null };
  }

  private async ticketsWithMessages(userId: string) {
    const tickets = await this.db.select().from(supportTickets).where(eq(supportTickets.userId, userId));
    if (tickets.length === 0) return [];
    const msgs = await this.db
      .select({ ticketId: supportMessages.ticketId, author: supportMessages.authorType, body: supportMessages.body, createdAt: supportMessages.createdAt })
      .from(supportMessages)
      .where(inArray(supportMessages.ticketId, tickets.map((t) => t.id)))
      .orderBy(supportMessages.createdAt);
    return tickets.map((t) => ({ id: t.id, category: t.category, subject: t.subject, status: t.status, createdAt: t.createdAt, messages: msgs.filter((m) => m.ticketId === t.id) }));
  }
}
