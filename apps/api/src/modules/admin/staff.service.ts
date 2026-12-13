import { Inject, Injectable } from '@nestjs/common';
import { hash as hashPassword, verify as verifyPassword } from '@node-rs/argon2';
import {
  AdminRole,
  ErrorCode,
  type AdminChangePasswordInput,
  type AdminCreateStaffInput,
  type AdminStaffCredentials,
  type AdminStaffDto,
  type AdminUpdateStaffInput,
} from '@vrumbora/contracts';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { randomInt } from 'node:crypto';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { encrypt } from '../../common/crypto/crypto.js';
import { generateTotpSecret, otpauthUri } from '../../common/crypto/totp.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database, type DbOrTx } from '../../infrastructure/database/database.module.js';
import { adminUsers, cities, countries } from '../../infrastructure/database/schema/index.js';
import { REDIS } from '../../infrastructure/redis/redis.module.js';
import { AdminTokenState } from './admin-token-state.js';
import { AuditService } from './audit.service.js';

type AdminRow = typeof adminUsers.$inferSelect;

/** No look-alike characters (0/O, 1/l/I): the password is read off a screen and typed. */
const LOOK_ALIKES = new Set(['0', '1', 'l', 'I', 'O', 'o']);
const PASSWORD_ALPHABET = [
  ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i)),
  ...Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)),
  ...Array.from({ length: 10 }, (_, i) => String(i)),
].filter((c) => !LOOK_ALIKES.has(c));

function temporaryPassword(): string {
  const chars = Array.from({ length: 20 }, () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)]);
  // Groups of 5 are easier to copy: xxxxx-xxxxx-xxxxx-xxxxx.
  return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
}

/** Staff accounts for the admin console. Super admins only; every change is audited. */
@Injectable()
export class StaffService {
  private readonly encKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(ENV) env: Env,
    private readonly audit: AuditService,
    private readonly tokenState: AdminTokenState,
  ) {
    this.encKey = Buffer.from(env.DATA_ENCRYPTION_KEY_B64, 'base64');
  }

  async list(): Promise<AdminStaffDto[]> {
    const rows = await this.db.select().from(adminUsers).orderBy(asc(adminUsers.status), asc(adminUsers.displayName));
    return rows.map(toDto);
  }

  async create(actor: AdminPrincipal, input: AdminCreateStaffInput, ip?: string): Promise<AdminStaffCredentials> {
    const email = input.email.trim().toLowerCase();
    const scope = await this.checkScope(input.role, input.scopeCountryIds, input.scopeCityIds);
    const password = temporaryPassword();
    const secret = generateTotpSecret();
    const passwordHash = await hashPassword(password);

    const row = await this.db.transaction(async (tx) => {
      const [taken] = await tx.select({ id: adminUsers.id }).from(adminUsers).where(sql`lower(${adminUsers.email}) = ${email}`).limit(1);
      if (taken) throw new AppError(ErrorCode.ADMIN_EMAIL_TAKEN);
      const [created] = await tx
        .insert(adminUsers)
        .values({
          email,
          displayName: input.displayName,
          role: input.role,
          scopeCountryIds: scope.countries,
          scopeCityIds: scope.cities,
          passwordHash,
          totpSecretEnc: encrypt(secret, this.encKey),
        })
        .onConflictDoNothing()
        .returning();
      if (!created) throw new AppError(ErrorCode.ADMIN_EMAIL_TAKEN);
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: actor.adminId,
          action: 'staff.created',
          entityType: 'ADMIN_USER',
          entityId: created.id,
          after: auditView(created),
          ip: ip ?? null,
        },
        tx,
      );
      return created;
    });
    return { staff: toDto(row), temporaryPassword: password, otpauthUri: otpauthUri(secret, email) };
  }

  async update(actor: AdminPrincipal, id: string, input: AdminUpdateStaffInput, ip?: string): Promise<AdminStaffDto> {
    const changesAccess = input.role !== undefined || input.status !== undefined || input.scopeCountryIds !== undefined || input.scopeCityIds !== undefined;
    // An admin cannot lock themselves out or raise/lower their own access.
    if (id === actor.adminId && changesAccess) throw new AppError(ErrorCode.ADMIN_SELF_CHANGE);

    const row = await this.db.transaction(async (tx) => {
      const before = await this.lockForChange(tx, id);
      const role = input.role ?? (before.role as AdminRole);
      const scope = await this.checkScope(role, input.scopeCountryIds ?? before.scopeCountryIds, input.scopeCityIds ?? before.scopeCityIds);
      const status = input.status ?? (before.status as 'ACTIVE' | 'DISABLED');

      const stillSuper = role === AdminRole.SUPER_ADMIN && status === 'ACTIVE';
      if (before.role === AdminRole.SUPER_ADMIN && before.status === 'ACTIVE' && !stillSuper) {
        await this.assertAnotherSuperAdmin(tx, id);
      }

      const accessChanged =
        role !== before.role ||
        status !== before.status ||
        !sameSet(scope.countries, before.scopeCountryIds) ||
        !sameSet(scope.cities, before.scopeCityIds);

      const [after] = await tx
        .update(adminUsers)
        .set({
          displayName: input.displayName ?? before.displayName,
          role,
          status,
          scopeCountryIds: scope.countries,
          scopeCityIds: scope.cities,
          ...(accessChanged ? { tokenVersion: sql`${adminUsers.tokenVersion} + 1` } : {}),
          updatedAt: new Date(),
        })
        .where(eq(adminUsers.id, id))
        .returning();
      await this.audit.record(
        {
          actorType: 'ADMIN',
          actorId: actor.adminId,
          action: 'staff.updated',
          entityType: 'ADMIN_USER',
          entityId: id,
          before: auditView(before),
          after: auditView(after!),
          ip: ip ?? null,
        },
        tx,
      );
      return after!;
    });
    await this.tokenState.invalidate(id);
    return toDto(row);
  }

  /** New password and new authenticator secret; the person's current sign-ins stop working. */
  async resetCredentials(actor: AdminPrincipal, id: string, ip?: string): Promise<AdminStaffCredentials> {
    if (id === actor.adminId) throw new AppError(ErrorCode.ADMIN_SELF_CHANGE);
    const password = temporaryPassword();
    const secret = generateTotpSecret();
    const passwordHash = await hashPassword(password);
    const row = await this.db.transaction(async (tx) => {
      await this.lockForChange(tx, id);
      const [after] = await tx
        .update(adminUsers)
        .set({
          passwordHash,
          totpSecretEnc: encrypt(secret, this.encKey),
          tokenVersion: sql`${adminUsers.tokenVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(adminUsers.id, id))
        .returning();
      await this.audit.record(
        { actorType: 'ADMIN', actorId: actor.adminId, action: 'staff.credentials_reset', entityType: 'ADMIN_USER', entityId: id, ip: ip ?? null },
        tx,
      );
      return after!;
    });
    await this.tokenState.invalidate(id);
    await this.redis.del(`admin:login:failures:${row.email.toLowerCase()}`);
    return { staff: toDto(row), temporaryPassword: password, otpauthUri: otpauthUri(secret, row.email) };
  }

  /** Any admin, for their own account. Signs out every session, this one included. */
  async changeOwnPassword(actor: AdminPrincipal, input: AdminChangePasswordInput, ip?: string): Promise<void> {
    const [me] = await this.db.select().from(adminUsers).where(eq(adminUsers.id, actor.adminId)).limit(1);
    if (!me || me.status !== 'ACTIVE') throw new AppError(ErrorCode.UNAUTHENTICATED);
    const ok = await verifyPassword(me.passwordHash, input.currentPassword).catch(() => false);
    if (!ok) {
      await this.audit.record({ actorType: 'ADMIN', actorId: me.id, action: 'admin.password_change_failed', ip: ip ?? null });
      throw new AppError(ErrorCode.ADMIN_INVALID_CREDENTIALS);
    }
    const passwordHash = await hashPassword(input.newPassword);
    await this.db.transaction(async (tx) => {
      await tx
        .update(adminUsers)
        .set({ passwordHash, tokenVersion: sql`${adminUsers.tokenVersion} + 1`, updatedAt: new Date() })
        .where(eq(adminUsers.id, me.id));
      await this.audit.record({ actorType: 'ADMIN', actorId: me.id, action: 'admin.password_changed', ip: ip ?? null }, tx);
    });
    await this.tokenState.invalidate(me.id);
  }

  /* ---------------- helpers ---------------- */

  private async lockForChange(tx: DbOrTx, id: string): Promise<AdminRow> {
    const [row] = await tx.select().from(adminUsers).where(eq(adminUsers.id, id)).for('update');
    if (!row) throw new AppError(ErrorCode.NOT_FOUND);
    return row;
  }

  /** Locks every other active super admin so two concurrent demotions cannot both pass. */
  private async assertAnotherSuperAdmin(tx: DbOrTx, exceptId: string): Promise<void> {
    const others = await tx
      .select({ id: adminUsers.id })
      .from(adminUsers)
      .where(and(eq(adminUsers.role, AdminRole.SUPER_ADMIN), eq(adminUsers.status, 'ACTIVE'), ne(adminUsers.id, exceptId)))
      .for('update');
    if (others.length === 0) throw new AppError(ErrorCode.ADMIN_LAST_SUPER_ADMIN);
  }

  /**
   * Super admins see everything, so their scope is cleared. Everyone else needs at least one
   * country (an empty scope would show them nothing), and cities must belong to those countries.
   */
  private async checkScope(role: AdminRole, countryIds: string[], cityIds: string[]): Promise<{ countries: string[]; cities: string[] }> {
    if (role === AdminRole.SUPER_ADMIN) return { countries: [], cities: [] };
    const countryList = [...new Set(countryIds)];
    const cityList = [...new Set(cityIds)];
    if (countryList.length === 0) {
      throw invalid('scopeCountryIds', 'Choose at least one country');
    }
    const found = await this.db.select({ id: countries.id }).from(countries).where(inArray(countries.id, countryList));
    if (found.length !== countryList.length) {
      throw invalid('scopeCountryIds', 'Unknown country');
    }
    if (cityList.length) {
      const inCountries = await this.db
        .select({ id: cities.id })
        .from(cities)
        .where(and(inArray(cities.id, cityList), inArray(cities.countryId, countryList)));
      if (inCountries.length !== cityList.length) {
        throw invalid('scopeCityIds', 'Each city must belong to a chosen country');
      }
    }
    return { countries: countryList, cities: cityList };
  }
}

function invalid(path: string, message: string): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, message, { issues: [{ path, message }] });
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/** What the audit log keeps about an account: never the password hash or the authenticator secret. */
function auditView(a: AdminRow) {
  return {
    email: a.email,
    displayName: a.displayName,
    role: a.role,
    status: a.status,
    scopeCountryIds: a.scopeCountryIds,
    scopeCityIds: a.scopeCityIds,
  };
}

function toDto(a: AdminRow): AdminStaffDto {
  return {
    id: a.id,
    email: a.email,
    displayName: a.displayName,
    role: a.role as AdminRole,
    scopeCountryIds: a.scopeCountryIds,
    scopeCityIds: a.scopeCityIds,
    status: a.status as 'ACTIVE' | 'DISABLED',
    lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
  };
}
