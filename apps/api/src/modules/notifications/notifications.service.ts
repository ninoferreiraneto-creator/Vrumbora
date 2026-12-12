import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ErrorCode,
  type NotificationDto,
  type NotificationListResponse,
  type NotificationsQuery,
  type RegisterDeviceInput,
} from '@vrumbora/contracts';
import { translate } from '@vrumbora/i18n';
import { and, count, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors/app-error.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { deviceTokens, notifications, rides, users } from '../../infrastructure/database/schema/index.js';
import { PUSH_SENDER, SMS_SENDER, type PushSender, type SmsSender } from './senders.js';

export interface NotifyInput {
  userIds: string[];
  type: string;
  titleKey: string;
  bodyKey: string;
  params?: Record<string, string | number>;
  entityType?: string;
  entityId?: string;
  /** Keep it in the inbox (default) or only push it (frequent ride updates). */
  inbox?: boolean;
  urgent?: boolean;
}

type Row = typeof notifications.$inferSelect;

/**
 * One place that tells people things: the in-app inbox, the live socket and push
 * notifications for phones whose app is closed. Texts are translation keys, rendered in each
 * recipient's language for the push, and by the app itself in the inbox.
 */
@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger('Notifications');

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PUSH_SENDER) private readonly push: PushSender,
    @Inject(SMS_SENDER) private readonly smsSender: SmsSender,
    private readonly events: DomainEventBus,
  ) {}

  /** Mirrors important events of other modules as notifications (no module depends on this one). */
  onModuleInit(): void {
    this.events.subscribe('trusted_contact.invited', ({ userId, invitationId, ownerName }) =>
      this.notify({
        userIds: [userId],
        type: 'TRUSTED_INVITE',
        titleKey: 'notify.trustedInviteTitle',
        bodyKey: 'notify.trustedInviteBody',
        params: { name: ownerName },
        entityType: 'TRUSTED_CONTACT',
        entityId: invitationId,
      }),
    );
    this.events.subscribe('favorite.share_received', ({ userId, shareId, fromName }) =>
      this.notify({
        userIds: [userId],
        type: 'FAVORITE_SHARE',
        titleKey: 'notify.favoriteShareTitle',
        bodyKey: 'notify.favoriteShareBody',
        params: { name: fromName },
        entityType: 'FAVORITE_SHARE',
        entityId: shareId,
      }),
    );
    this.events.subscribe('driver.status_changed', ({ userId, status }) => {
      if (status !== 'APPROVED') return;
      return this.notify({ userIds: [userId], type: 'DRIVER_APPROVED', titleKey: 'notify.driverApprovedTitle', bodyKey: 'notify.driverApprovedBody' });
    });
    this.events.subscribe('wallet.change.proposed', ({ passengerUserId, change, amountText }) =>
      this.notify({
        userIds: [passengerUserId],
        type: 'CHANGE_PROPOSED',
        titleKey: 'notify.changeProposedTitle',
        bodyKey: 'notify.changeProposedBody',
        params: { amount: amountText, name: change.driverFirstName ?? '' },
        entityType: 'CHANGE_TRANSFER',
        entityId: change.id,
        urgent: true,
      }),
    );
    this.events.subscribe('wallet.change.resolved', ({ driverUserId, change }) => {
      if (!driverUserId || (change.status !== 'CONFIRMED' && change.status !== 'DISPUTED' && change.status !== 'REJECTED')) return;
      return this.notify({
        userIds: [driverUserId],
        type: `CHANGE_${change.status}`,
        titleKey: `notify.change${change.status[0]}${change.status.slice(1).toLowerCase()}Title`,
        bodyKey: `notify.change${change.status[0]}${change.status.slice(1).toLowerCase()}Body`,
        entityType: 'RIDE',
        entityId: change.rideId,
      });
    });
    this.events.subscribe('support.replied', ({ userId, ticketId, subject }) =>
      this.notify({
        userIds: [userId],
        type: 'SUPPORT_REPLY',
        titleKey: 'notify.supportReplyTitle',
        bodyKey: 'notify.supportReplyBody',
        params: { subject },
        entityType: 'SUPPORT_TICKET',
        entityId: ticketId,
      }),
    );
    // Ride progress: push only (the ride screen already shows it), for the passenger.
    this.events.subscribe('ride.status_changed', async ({ rideId, status }) => {
      const keys: Record<string, [string, string] | undefined> = {
        DRIVER_ASSIGNED: ['notify.driverAssignedTitle', 'notify.driverAssignedBody'],
        DRIVER_ARRIVED: ['notify.driverArrivedTitle', 'notify.driverArrivedBody'],
      };
      const k = keys[status];
      if (!k) return;
      const [r] = await this.db.select({ userId: rides.passengerUserId }).from(rides).where(eq(rides.id, rideId));
      if (r) await this.notify({ userIds: [r.userId], type: `RIDE_${status}`, titleKey: k[0], bodyKey: k[1], entityType: 'RIDE', entityId: rideId, inbox: false });
    });
  }

  async notify(input: NotifyInput): Promise<void> {
    const userIds = [...new Set(input.userIds)];
    if (userIds.length === 0) return;
    const params = input.params ?? {};
    if (input.inbox !== false) {
      const rows = await this.db
        .insert(notifications)
        .values(
          userIds.map((userId) => ({
            userId,
            type: input.type,
            titleKey: input.titleKey,
            bodyKey: input.bodyKey,
            params,
            entityType: input.entityType ?? null,
            entityId: input.entityId ?? null,
          })),
        )
        .returning();
      for (const r of rows) this.events.publish('notification.created', { userId: r.userId, notification: toDto(r) });
    }
    // Push never blocks or fails the caller.
    void this.sendPush(userIds, input, params).catch((e) => this.logger.error(`push failed: ${(e as Error).message}`));
  }

  /** Text message to a phone number; returns whether the provider accepted it. */
  async sms(phoneE164: string, text: string): Promise<boolean> {
    try {
      return await this.smsSender.send(phoneE164, text);
    } catch (e) {
      this.logger.error(`SMS failed: ${(e as Error).message}`);
      return false;
    }
  }

  private async sendPush(userIds: string[], input: NotifyInput, params: Record<string, string | number>) {
    const devices = await this.db
      .select({ token: deviceTokens.token, locale: deviceTokens.locale, userLocale: users.preferredLocale })
      .from(deviceTokens)
      .innerJoin(users, eq(users.id, deviceTokens.userId))
      .where(inArray(deviceTokens.userId, userIds));
    if (devices.length === 0) return;
    const { invalidTokens } = await this.push.send(
      devices.map((d) => {
        const locale = d.userLocale ?? d.locale;
        return {
          to: d.token,
          title: translate(locale, input.titleKey, params),
          body: translate(locale, input.bodyKey, params),
          data: { type: input.type, entityType: input.entityType ?? null, entityId: input.entityId ?? null },
          urgent: input.urgent ?? false,
        };
      }),
    );
    if (invalidTokens.length > 0) await this.db.delete(deviceTokens).where(inArray(deviceTokens.token, invalidTokens));
  }

  // ---- Inbox ----------------------------------------------------------------------------

  async list(userId: string, q: NotificationsQuery): Promise<NotificationListResponse> {
    const c = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = await this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          c ? or(lt(notifications.createdAt, c.t), and(eq(notifications.createdAt, c.t), lt(notifications.id, c.id))) : undefined,
        ),
      )
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(q.limit + 1);
    const [unread] = await this.db
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toDto),
      unread: unread?.n ?? 0,
      nextCursor: rows.length > q.limit && last ? encodeCursor(last) : null,
    };
  }

  async markRead(userId: string, id: string, now = new Date()): Promise<void> {
    const res = await this.db
      .update(notifications)
      .set({ readAt: sql`COALESCE(${notifications.readAt}, ${now.toISOString()}::timestamptz)` })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning({ id: notifications.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
  }

  async markAllRead(userId: string, now = new Date()): Promise<void> {
    await this.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  }

  /** A token belongs to the last account that signed in on that phone. */
  async registerDevice(userId: string, input: RegisterDeviceInput, locale: string | null, now = new Date()): Promise<void> {
    await this.db
      .insert(deviceTokens)
      .values({ userId, platform: input.platform, token: input.token, appVersion: input.appVersion ?? null, locale, lastSeenAt: now })
      .onConflictDoUpdate({
        target: deviceTokens.token,
        set: { userId, platform: input.platform, appVersion: input.appVersion ?? null, locale, lastSeenAt: now },
      });
  }

  async unregisterDevice(userId: string, token: string): Promise<void> {
    await this.db.delete(deviceTokens).where(and(eq(deviceTokens.userId, userId), eq(deviceTokens.token, token)));
  }
}

function toDto(r: Row): NotificationDto {
  return {
    id: r.id,
    type: r.type,
    titleKey: r.titleKey,
    bodyKey: r.bodyKey,
    params: r.params,
    entityType: r.entityType,
    entityId: r.entityId,
    readAt: r.readAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

const encodeCursor = (r: Row) => Buffer.from(JSON.stringify([r.createdAt.toISOString(), r.id])).toString('base64url');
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
