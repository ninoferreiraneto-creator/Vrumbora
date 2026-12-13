import { Inject, Injectable } from '@nestjs/common';
import {
  ErrorCode,
  TRUSTED_CONTACTS_MAX,
  type CreateTrustedContactInput,
  type Relationship,
  type TrustedCircleResponse,
  type TrustedContactDto,
  type UpdateTrustedContactInput,
} from '@vrumbora/contracts';
import { and, asc, count, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { parsePhoneNumberWithError } from 'libphonenumber-js/max';
import { AppError } from '../../common/errors/app-error.js';
import { isUniqueViolation } from '../../common/errors/pg-errors.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { trustedContacts, users } from '../../infrastructure/database/schema/index.js';

type ContactRow = typeof trustedContacts.$inferSelect;

/** A trusted contact to alert. `userId` is set only for accepted contacts with the app. */
export interface CircleRecipient {
  id: string;
  name: string;
  phoneE164: string;
  userId: string | null;
  locale: string | null;
}

/**
 * A passenger's trusted circle: the people who get SOS alerts and trip shares (Phase 8) and
 * who can receive trusted-driver recommendations.
 *
 * Adding someone stores their phone number (SOS goes by SMS, app or not). If they use
 * VRUMBORA, they see an invitation and decide whether to link accounts; nothing that needs
 * their account (recommendations) happens until they accept.
 */
@Injectable()
export class TrustedContactsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly events: DomainEventBus,
  ) {}

  async circle(userId: string): Promise<TrustedCircleResponse> {
    const [me] = await this.db.select({ phone: users.phoneE164 }).from(users).where(eq(users.id, userId));
    const [contacts, invitations] = await Promise.all([
      this.db.select().from(trustedContacts).where(eq(trustedContacts.ownerUserId, userId)).orderBy(asc(trustedContacts.createdAt)),
      this.db
        .select({ c: trustedContacts, first: users.firstName, last: users.lastName })
        .from(trustedContacts)
        .innerJoin(users, eq(users.id, trustedContacts.ownerUserId))
        .where(
          and(
            eq(trustedContacts.status, 'PENDING'),
            or(
              eq(trustedContacts.contactUserId, userId),
              and(isNull(trustedContacts.contactUserId), eq(trustedContacts.contactPhoneE164, me?.phone ?? '')),
            ),
          ),
        )
        .orderBy(desc(trustedContacts.createdAt)),
    ]);
    return {
      contacts: contacts.map(toDto),
      invitations: invitations.map(({ c, first, last }) => ({
        id: c.id,
        ownerName: [first, last].filter(Boolean).join(' ') || '—',
        relationship: c.relationship as Relationship,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  async add(userId: string, input: CreateTrustedContactInput): Promise<TrustedContactDto> {
    const phone = normalizeContactPhone(input.phone);
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(trustedContacts).where(eq(trustedContacts.ownerUserId, userId));
    if (n >= TRUSTED_CONTACTS_MAX) throw new AppError(ErrorCode.TRUSTED_CONTACT_LIMIT, undefined, { max: TRUSTED_CONTACTS_MAX });
    const [owner] = await this.db.select({ phone: users.phoneE164, first: users.firstName, last: users.lastName }).from(users).where(eq(users.id, userId));
    if (owner?.phone === phone) throw new AppError(ErrorCode.VALIDATION_FAILED, 'You cannot add yourself', { field: 'phone' });
    const [existing] = await this.db.select({ id: users.id }).from(users).where(eq(users.phoneE164, phone)).limit(1);

    let row: ContactRow;
    try {
      [row] = (await this.db
        .insert(trustedContacts)
        .values({
          ownerUserId: userId,
          contactUserId: existing?.id ?? null,
          contactPhoneE164: phone,
          displayName: input.displayName,
          relationship: input.relationship,
          canReceiveSos: input.canReceiveSos,
          canReceiveTripShares: input.canReceiveTripShares,
          canReceiveFavoriteShares: input.canReceiveFavoriteShares,
        })
        .returning()) as [ContactRow];
    } catch (e) {
      if (isUniqueViolation(e, 'trusted_contacts_uq')) throw new AppError(ErrorCode.TRUSTED_CONTACT_EXISTS);
      throw e;
    }
    if (existing) {
      this.events.publish('trusted_contact.invited', {
        userId: existing.id,
        invitationId: row.id,
        ownerName: [owner?.first, owner?.last].filter(Boolean).join(' ') || '—',
      });
    }
    return toDto(row);
  }

  async update(userId: string, id: string, input: UpdateTrustedContactInput): Promise<TrustedContactDto> {
    const [row] = await this.db
      .update(trustedContacts)
      .set({
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.relationship !== undefined ? { relationship: input.relationship } : {}),
        ...(input.canReceiveSos !== undefined ? { canReceiveSos: input.canReceiveSos } : {}),
        ...(input.canReceiveTripShares !== undefined ? { canReceiveTripShares: input.canReceiveTripShares } : {}),
        ...(input.canReceiveFavoriteShares !== undefined ? { canReceiveFavoriteShares: input.canReceiveFavoriteShares } : {}),
      })
      .where(and(eq(trustedContacts.id, id), eq(trustedContacts.ownerUserId, userId)))
      .returning();
    if (!row) throw new AppError(ErrorCode.NOT_FOUND);
    return toDto(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const res = await this.db
      .delete(trustedContacts)
      .where(and(eq(trustedContacts.id, id), eq(trustedContacts.ownerUserId, userId)))
      .returning({ id: trustedContacts.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
  }

  /** The invited person accepts or declines being linked. */
  async respond(userId: string, id: string, accept: boolean): Promise<void> {
    const [me] = await this.db.select({ phone: users.phoneE164 }).from(users).where(eq(users.id, userId));
    const res = await this.db
      .update(trustedContacts)
      .set({ status: accept ? 'ACCEPTED' : 'DECLINED', contactUserId: userId, respondedAt: new Date() })
      .where(
        and(
          eq(trustedContacts.id, id),
          eq(trustedContacts.status, 'PENDING'),
          or(
            eq(trustedContacts.contactUserId, userId),
            and(isNull(trustedContacts.contactUserId), eq(trustedContacts.contactPhoneE164, me?.phone ?? '')),
          ),
        ),
      )
      .returning({ id: trustedContacts.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
  }

  /**
   * Who to alert when this person presses SOS: every contact allowed to receive SOS who has
   * not declined. Linked accounts get an in-app alert, everyone else an SMS.
   */
  async sosRecipients(ownerUserId: string): Promise<CircleRecipient[]> {
    const rows = await this.db
      .select({
        id: trustedContacts.id,
        name: trustedContacts.displayName,
        phoneE164: trustedContacts.contactPhoneE164,
        status: trustedContacts.status,
        contactUserId: trustedContacts.contactUserId,
        locale: users.preferredLocale,
      })
      .from(trustedContacts)
      .leftJoin(users, eq(users.id, trustedContacts.contactUserId))
      .where(and(eq(trustedContacts.ownerUserId, ownerUserId), eq(trustedContacts.canReceiveSos, true), ne(trustedContacts.status, 'DECLINED')));
    return rows.map((r) => ({ ...r, userId: r.status === 'ACCEPTED' ? r.contactUserId : null }));
  }

  /** Accepted contacts (with the app) allowed to receive trip shares, among the ids asked for. */
  async tripShareRecipients(ownerUserId: string, contactIds: string[]): Promise<CircleRecipient[]> {
    if (contactIds.length === 0) return [];
    const rows = await this.db
      .select({
        id: trustedContacts.id,
        name: trustedContacts.displayName,
        phoneE164: trustedContacts.contactPhoneE164,
        contactUserId: trustedContacts.contactUserId,
        locale: users.preferredLocale,
      })
      .from(trustedContacts)
      .innerJoin(users, eq(users.id, trustedContacts.contactUserId))
      .where(
        and(
          eq(trustedContacts.ownerUserId, ownerUserId),
          inArray(trustedContacts.id, contactIds),
          eq(trustedContacts.status, 'ACCEPTED'),
          eq(trustedContacts.canReceiveTripShares, true),
        ),
      );
    return rows.map((r) => ({ ...r, userId: r.contactUserId }));
  }
}

/**
 * Family can live abroad, so any valid mobile number in the world is accepted here (unlike
 * sign-up, which needs a country VRUMBORA serves).
 */
export function normalizeContactPhone(raw: string): string {
  try {
    const trimmed = raw.trim();
    const parsed = parsePhoneNumberWithError(trimmed.startsWith('+') ? trimmed : `+${trimmed}`);
    const type = parsed.getType();
    if (!parsed.isValid() || (type && !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(type))) throw new Error('invalid');
    return parsed.number;
  } catch {
    throw new AppError(ErrorCode.PHONE_INVALID);
  }

}

function toDto(c: ContactRow): TrustedContactDto {
  return {
    id: c.id,
    displayName: c.displayName,
    phoneE164: c.contactPhoneE164,
    relationship: c.relationship as Relationship,
    canReceiveSos: c.canReceiveSos,
    canReceiveTripShares: c.canReceiveTripShares,
    canReceiveFavoriteShares: c.canReceiveFavoriteShares,
    status: c.status as TrustedContactDto['status'],
  };
}
