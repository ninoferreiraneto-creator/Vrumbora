import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type AdminTicketActionInput,
  type AdminTicketDetail,
  type AdminTicketListResponse,
  type AdminTicketsQuery,
  type CreateTicketInput,
  type SupportCategory,
  type SupportStatus,
  type SupportTicketDto,
} from '@vrumbora/contracts';
import { and, asc, count, desc, eq, inArray, ne, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  adminUsers,
  cities,
  driverProfiles,
  rides,
  supportMessages,
  supportTickets,
  users,
} from '../../infrastructure/database/schema/index.js';
import { AuditService, scopeOf } from '../admin/index.js';

const PAGE = 50;
/** A person can have this many unresolved requests at once (stops floods). */
const MAX_OPEN_PER_USER = 5;
type TicketRow = typeof supportTickets.$inferSelect;
type MessageRow = typeof supportMessages.$inferSelect;

@Injectable()
export class SupportService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: DomainEventBus,
    private readonly audit: AuditService,
  ) {}

  /* ---------------- customer ---------------- */

  async create(userId: string, role: 'PASSENGER' | 'DRIVER', driverProfileId: string | null, input: CreateTicketInput, now = new Date()): Promise<SupportTicketDto> {
    if (input.rideId) {
      const [r] = await this.db.select({ p: rides.passengerUserId, d: rides.driverProfileId }).from(rides).where(eq(rides.id, input.rideId));
      // Only a ride you took part in can be attached; anything else reads as not found.
      if (!r || (r.p !== userId && (!driverProfileId || r.d !== driverProfileId))) throw new AppError(ErrorCode.NOT_FOUND);
    }
    const [open] = await this.db
      .select({ n: count() })
      .from(supportTickets)
      .where(and(eq(supportTickets.userId, userId), ne(supportTickets.status, 'RESOLVED')));
    if ((open?.n ?? 0) >= MAX_OPEN_PER_USER) throw new AppError(ErrorCode.RATE_LIMITED);
    const id = await this.db.transaction(async (tx) => {
      const [t] = await tx
        .insert(supportTickets)
        .values({ userId, role, rideId: input.rideId ?? null, category: input.category, subject: input.subject, lastMessageAt: now, createdAt: now })
        .returning({ id: supportTickets.id });
      await tx.insert(supportMessages).values({ ticketId: t!.id, authorType: 'USER', authorUserId: userId, body: input.body, createdAt: now });
      return t!.id;
    });
    return this.mine(userId, id);
  }

  async list(userId: string): Promise<SupportTicketDto[]> {
    const rows = await this.db.select().from(supportTickets).where(eq(supportTickets.userId, userId)).orderBy(desc(supportTickets.lastMessageAt)).limit(50);
    return rows.map((t) => toDto(t, []));
  }

  async mine(userId: string, id: string): Promise<SupportTicketDto> {
    const [t] = await this.db.select().from(supportTickets).where(and(eq(supportTickets.id, id), eq(supportTickets.userId, userId)));
    if (!t) throw new AppError(ErrorCode.NOT_FOUND);
    return toDto(t, await this.messages(id));
  }

  /** Writing again re-opens an answered (or resolved) request for the team. */
  async reply(userId: string, id: string, body: string, now = new Date()): Promise<SupportTicketDto> {
    await this.db.transaction(async (tx) => {
      const [t] = await tx.select().from(supportTickets).where(and(eq(supportTickets.id, id), eq(supportTickets.userId, userId))).for('update');
      if (!t) throw new AppError(ErrorCode.NOT_FOUND);
      // A closed request stays closed: the person opens a new one, so history stays clear.
      if (t.status === 'RESOLVED') throw new AppError(ErrorCode.TICKET_CLOSED);
      await tx.insert(supportMessages).values({ ticketId: id, authorType: 'USER', authorUserId: userId, body, createdAt: now });
      await tx.update(supportTickets).set({ status: 'OPEN', lastMessageAt: now }).where(eq(supportTickets.id, id));
    });
    return this.mine(userId, id);
  }

  async close(userId: string, id: string, now = new Date()): Promise<SupportTicketDto> {
    const res = await this.db
      .update(supportTickets)
      .set({ status: 'RESOLVED', resolvedAt: now })
      .where(and(eq(supportTickets.id, id), eq(supportTickets.userId, userId), ne(supportTickets.status, 'RESOLVED')))
      .returning({ id: supportTickets.id });
    if (res.length === 0) {
      await this.mine(userId, id); // 404 if not theirs
      throw new AppError(ErrorCode.TICKET_CLOSED);
    }
    return this.mine(userId, id);
  }

  /* ---------------- support team ---------------- */

  async adminList(admin: AdminPrincipal, q: AdminTicketsQuery): Promise<AdminTicketListResponse> {
    const conds: (SQL | undefined)[] = [];
    if (q.status === 'ACTIVE') conds.push(ne(supportTickets.status, 'RESOLVED'));
    else if (q.status !== 'ALL') conds.push(eq(supportTickets.status, q.status));
    if (q.category) conds.push(eq(supportTickets.category, q.category));
    const assignee = alias(adminUsers, 'assignee');
    const rideCity = alias(cities, 'ride_city');
    const from = () =>
      this.db
        .select({ t: supportTickets, first: users.firstName, last: users.lastName, assignee: assignee.displayName })
        .from(supportTickets)
        .innerJoin(users, eq(users.id, supportTickets.userId))
        .leftJoin(rides, eq(rides.id, supportTickets.rideId))
        .leftJoin(rideCity, eq(rideCity.id, rides.cityId))
        .leftJoin(assignee, eq(assignee.id, supportTickets.assignedAdminId));
    const where = and(...conds, this.scopeJoinCond(admin, rideCity.countryId, rides.cityId));
    const [rows, [total], [open]] = await Promise.all([
      from()
        .where(where)
        // Waiting for us first, oldest waiting first.
        .orderBy(sql`CASE ${supportTickets.status} WHEN 'OPEN' THEN 0 WHEN 'ANSWERED' THEN 1 ELSE 2 END`, asc(supportTickets.lastMessageAt))
        .limit(PAGE)
        .offset((q.page - 1) * PAGE),
      this.db
        .select({ n: count() })
        .from(supportTickets)
        .innerJoin(users, eq(users.id, supportTickets.userId))
        .leftJoin(rides, eq(rides.id, supportTickets.rideId))
        .leftJoin(rideCity, eq(rideCity.id, rides.cityId))
        .where(where),
      this.db
        .select({ n: count() })
        .from(supportTickets)
        .innerJoin(users, eq(users.id, supportTickets.userId))
        .leftJoin(rides, eq(rides.id, supportTickets.rideId))
        .leftJoin(rideCity, eq(rideCity.id, rides.cityId))
        .where(and(this.scopeJoinCond(admin, rideCity.countryId, rides.cityId), eq(supportTickets.status, 'OPEN'))),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.t.id,
        category: r.t.category as SupportCategory,
        subject: r.t.subject,
        status: r.t.status as SupportStatus,
        role: r.t.role as 'PASSENGER' | 'DRIVER',
        userName: [r.first, r.last].filter(Boolean).join(' ') || '—',
        lastMessageAt: r.t.lastMessageAt.toISOString(),
        createdAt: r.t.createdAt.toISOString(),
        assignedTo: r.assignee,
      })),
      total: total?.n ?? 0,
      page: q.page,
      pageSize: PAGE,
      openCount: open?.n ?? 0,
    };
  }

  async adminDetail(admin: AdminPrincipal, id: string): Promise<AdminTicketDetail> {
    const t = await this.adminTicket(admin, id);
    const msgs = await this.db
      .select({ m: supportMessages, staff: adminUsers.displayName })
      .from(supportMessages)
      .leftJoin(adminUsers, eq(adminUsers.id, supportMessages.authorAdminId))
      .where(eq(supportMessages.ticketId, id))
      .orderBy(asc(supportMessages.createdAt), asc(supportMessages.id));
    const [u] = await this.db.select({ first: users.firstName, last: users.lastName, phone: users.phoneE164 }).from(users).where(eq(users.id, t.userId));
    const [a] = t.assignedAdminId ? await this.db.select({ name: adminUsers.displayName }).from(adminUsers).where(eq(adminUsers.id, t.assignedAdminId)) : [];
    return {
      ...toDto(t, []),
      userId: t.userId,
      userName: [u?.first, u?.last].filter(Boolean).join(' ') || '—',
      userPhone: u?.phone?.startsWith('deleted:') ? null : (u?.phone ?? null),
      assignedTo: a?.name ?? null,
      messages: msgs.map((r) => ({ ...toMessage(r.m), staffName: r.staff })),
    };
  }

  async adminAct(admin: AdminPrincipal, id: string, input: AdminTicketActionInput, now = new Date()): Promise<AdminTicketDetail> {
    if (!input.body && !input.resolve) throw new AppError(ErrorCode.VALIDATION_FAILED, 'body or resolve is required', { issues: [{ path: 'body', message: 'Required' }] });
    const t = await this.adminTicket(admin, id);
    await this.db.transaction(async (tx) => {
      if (input.body) {
        await tx.insert(supportMessages).values({ ticketId: id, authorType: 'ADMIN', authorAdminId: admin.adminId, body: input.body, createdAt: now });
      }
      await tx
        .update(supportTickets)
        .set({
          status: input.resolve ? 'RESOLVED' : 'ANSWERED',
          resolvedAt: input.resolve ? now : null,
          lastMessageAt: input.body ? now : t.lastMessageAt,
          assignedAdminId: t.assignedAdminId ?? admin.adminId,
        })
        .where(eq(supportTickets.id, id));
      await this.audit.record(
        { actorType: 'ADMIN', actorId: admin.adminId, action: input.resolve ? 'support.resolved' : 'support.replied', entityType: 'SUPPORT_TICKET', entityId: id },
        tx,
      );
    });
    if (input.body) this.events.publish('support.replied', { userId: t.userId, ticketId: id, subject: t.subject });
    return this.adminDetail(admin, id);
  }

  private async adminTicket(admin: AdminPrincipal, id: string): Promise<TicketRow> {
    const rideCity = alias(cities, 'ride_city');
    const [r] = await this.db
      .select({ t: supportTickets })
      .from(supportTickets)
      .innerJoin(users, eq(users.id, supportTickets.userId))
      .leftJoin(rides, eq(rides.id, supportTickets.rideId))
      .leftJoin(rideCity, eq(rideCity.id, rides.cityId))
      .where(and(eq(supportTickets.id, id), this.scopeJoinCond(admin, rideCity.countryId, rides.cityId)));
    if (!r) throw new AppError(ErrorCode.NOT_FOUND);
    return r.t;
  }

  private async messages(ticketId: string) {
    const rows = await this.db.select().from(supportMessages).where(eq(supportMessages.ticketId, ticketId)).orderBy(asc(supportMessages.createdAt), asc(supportMessages.id));
    return rows.map(toMessage);
  }

  /** Scoped like safety: by the ride's country/city when there is a ride, else the customer's home country. */
  private scopeJoinCond(admin: AdminPrincipal, rideCountry: AnyColumn, rideCity: AnyColumn): SQL | undefined {
    const s = scopeOf(admin);
    const conds: SQL[] = [];
    if (s.countries) {
      if (s.countries.length === 0) return sql`false`;
      conds.push(inArray(sql`COALESCE(${rideCountry}, ${users.homeCountryId})`, s.countries));
    }
    if (s.cities) {
      // City-scoped staff see the requests about rides in their cities, and drivers based there.
      conds.push(
        or(
          inArray(rideCity, s.cities),
          sql`${supportTickets.rideId} IS NULL AND EXISTS (SELECT 1 FROM ${driverProfiles} WHERE ${driverProfiles.userId} = ${supportTickets.userId} AND ${inArray(driverProfiles.cityId, s.cities)})`,
        )!,
      );
    }
    return conds.length ? and(...conds) : undefined;
  }
}

function toMessage(m: MessageRow) {
  return { id: m.id, author: m.authorType as 'USER' | 'ADMIN', body: m.body, createdAt: m.createdAt.toISOString() };
}

function toDto(t: TicketRow, messages: ReturnType<typeof toMessage>[]): SupportTicketDto {
  return {
    id: t.id,
    role: t.role as 'PASSENGER' | 'DRIVER',
    category: t.category as SupportCategory,
    subject: t.subject,
    status: t.status as SupportStatus,
    rideId: t.rideId,
    lastMessageAt: t.lastMessageAt.toISOString(),
    createdAt: t.createdAt.toISOString(),
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
    messages,
  };
}
