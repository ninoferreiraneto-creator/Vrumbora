import { Inject, Injectable } from '@nestjs/common';
import { UserRole, type UserStatus } from '@vrumbora/contracts';
import { and, eq, isNull } from 'drizzle-orm';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import {
  countries,
  passengerProfiles,
  userRoles,
  users,
} from '../../infrastructure/database/schema/index.js';

export interface UserRecord {
  id: string;
  phoneE164: string;
  firstName: string | null;
  lastName: string | null;
  preferredLocale: string | null;
  status: UserStatus;
  tokenVersion: number;
  homeCountryIso2: string | null;
}

@Injectable()
export class UsersRepository {
  constructor(@Inject(DB) private readonly db: Database) {}

  private select() {
    return this.db
      .select({
        id: users.id,
        phoneE164: users.phoneE164,
        firstName: users.firstName,
        lastName: users.lastName,
        preferredLocale: users.preferredLocale,
        status: users.status,
        tokenVersion: users.tokenVersion,
        homeCountryIso2: countries.iso2,
      })
      .from(users)
      .leftJoin(countries, eq(countries.id, users.homeCountryId));
  }

  async findById(id: string): Promise<UserRecord | null> {
    const [row] = await this.select().where(eq(users.id, id)).limit(1);
    return (row as UserRecord | undefined) ?? null;
  }

  /**
   * Returns the user for a verified phone, creating it on first login with the
   * PASSENGER role and a passenger profile, atomically.
   */
  async findOrCreateByPhone(input: {
    phoneE164: string;
    countryId: string;
    locale: string;
  }): Promise<{ user: UserRecord; created: boolean }> {
    const created = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(users)
        .values({
          phoneE164: input.phoneE164,
          phoneVerifiedAt: new Date(),
          homeCountryId: input.countryId,
          preferredLocale: input.locale,
        })
        .onConflictDoNothing({ target: users.phoneE164 })
        .returning({ id: users.id });
      const row = inserted[0];
      if (!row) return false;
      await tx.insert(userRoles).values({ userId: row.id, roleCode: UserRole.PASSENGER });
      await tx.insert(passengerProfiles).values({ userId: row.id });
      return true;
    });
    const [user] = await this.select().where(eq(users.phoneE164, input.phoneE164)).limit(1);
    if (!user) throw new Error('User vanished after upsert');
    return { user: user as UserRecord, created };
  }

  async getActiveRoles(userId: string): Promise<UserRole[]> {
    const rows = await this.db
      .select({ role: userRoles.roleCode })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), isNull(userRoles.revokedAt)));
    return rows.map((r) => r.role as UserRole);
  }

  async updateProfile(
    userId: string,
    patch: { firstName?: string; lastName?: string; preferredLocale?: string },
  ): Promise<void> {
    if (Object.keys(patch).length === 0) return;
    await this.db.update(users).set(patch).where(eq(users.id, userId));
  }

  async setLastActiveMode(userId: string, mode: string): Promise<void> {
    await this.db.update(users).set({ lastActiveMode: mode }).where(eq(users.id, userId));
  }
}
