import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type CreateTripShareInput, type PublicTripDto, type TripShareDto } from '@vrumbora/contracts';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../env/env.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { safetyIncidents, tripShares } from '../../infrastructure/database/schema/index.js';
import { FavoritesFacade } from '../favorites/index.js';
import { NotificationsFacade } from '../notifications/index.js';
import { RideAccess, type RideSnapshot } from './ride-access.js';

/** A shared link keeps working this long after the ride ends, then shows nothing. */
export const SHARE_GRACE_MS = 30 * 60 * 1000;
export const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Live trip links: anyone with the link can follow the ride on a web page, without an
 * account. The token is 24 random bytes; only its hash is stored, so a database leak does
 * not reveal working links. Links show no phone numbers and stop working 30 minutes after
 * the ride ends, or at once when revoked.
 */
@Injectable()
export class TripSharesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly rides: RideAccess,
    private readonly favorites: FavoritesFacade,
    private readonly notifications: NotificationsFacade,
  ) {}

  async create(user: UserPrincipal, rideId: string, input: CreateTripShareInput): Promise<TripShareDto> {
    const ride = await this.rides.rideFor(user, rideId);
    if (!ride || !this.rides.isActive(ride)) throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION);
    const { row, url } = await this.newLink(ride.id, user.userId, null);
    const recipients = await this.favorites.tripShareRecipients(user.userId, input.trustedContactIds);
    await this.notifications.notify({
      userIds: recipients.flatMap((r) => (r.userId ? [r.userId] : [])),
      type: 'TRIP_SHARED',
      titleKey: 'notify.tripSharedTitle',
      bodyKey: 'notify.tripSharedBody',
      params: { name: (user.mode === 'DRIVER' ? ride.driverFirstName : ride.passengerFirstName) ?? '—', url },
      entityType: 'TRIP_SHARE',
      entityId: row.id,
    });
    return { id: row.id, url, notified: recipients.length, createdAt: row.createdAt.toISOString(), revokedAt: null };
  }

  /** Also used by SOS: returns the one-time URL. */
  async newLink(rideId: string, userId: string, incidentId: string | null) {
    const token = randomBytes(24).toString('base64url');
    const [row] = await this.db.insert(tripShares).values({ rideId, sharedByUserId: userId, tokenHash: hash(token), incidentId }).returning();
    return { row: row!, url: `${this.env.PUBLIC_WEB_URL.replace(/\/$/, '')}/trip/${token}` };
  }

  async list(user: UserPrincipal, rideId: string): Promise<TripShareDto[]> {
    await this.rides.rideFor(user, rideId);
    const rows = await this.db
      .select()
      .from(tripShares)
      .where(and(eq(tripShares.rideId, rideId), eq(tripShares.sharedByUserId, user.userId)))
      .orderBy(desc(tripShares.createdAt));
    return rows.map((r) => ({ id: r.id, url: null, notified: 0, createdAt: r.createdAt.toISOString(), revokedAt: r.revokedAt?.toISOString() ?? null }));
  }

  async revoke(user: UserPrincipal, rideId: string, shareId: string, now = new Date()): Promise<void> {
    const res = await this.db
      .update(tripShares)
      .set({ revokedAt: now })
      .where(and(eq(tripShares.id, shareId), eq(tripShares.rideId, rideId), eq(tripShares.sharedByUserId, user.userId), isNull(tripShares.revokedAt)))
      .returning({ id: tripShares.id });
    if (res.length === 0) throw new AppError(ErrorCode.NOT_FOUND);
  }

  /** The public page. Every failure looks the same (404), so links cannot be probed. */
  async publicView(token: string, now = new Date()): Promise<PublicTripDto> {
    if (!TOKEN_RE.test(token)) throw new AppError(ErrorCode.NOT_FOUND);
    const [share] = await this.db
      .select()
      .from(tripShares)
      .where(and(eq(tripShares.tokenHash, hash(token)), isNull(tripShares.revokedAt)))
      .limit(1);
    if (!share) throw new AppError(ErrorCode.NOT_FOUND);
    const ride = await this.rides.snapshot(share.rideId);
    if (!ride) throw new AppError(ErrorCode.NOT_FOUND);
    const expiresAt = endOf(ride);
    if (expiresAt && expiresAt.getTime() < now.getTime()) throw new AppError(ErrorCode.NOT_FOUND);
    const [sos] = await this.db
      .select({ id: safetyIncidents.id })
      .from(safetyIncidents)
      .where(and(eq(safetyIncidents.rideId, ride.id), eq(safetyIncidents.type, 'SOS'), ne(safetyIncidents.status, 'RESOLVED')))
      .limit(1);
    return {
      status: ride.status,
      passengerFirstName: ride.passengerFirstName,
      driver: ride.driverProfileId
        ? { firstName: ride.driverFirstName, vehicle: ride.vehicle, location: ride.driverLocation }
        : null,
      pickup: ride.pickup,
      dropoff: ride.dropoff,
      startedAt: ride.startedAt?.toISOString() ?? null,
      completedAt: ride.completedAt?.toISOString() ?? null,
      sosActive: Boolean(sos),
      expiresAt: expiresAt?.toISOString() ?? null,
    };
  }
}

function endOf(ride: RideSnapshot): Date | null {
  const ended = ride.completedAt ?? ride.cancelledAt;
  if (ended) return new Date(ended.getTime() + SHARE_GRACE_MS);
  // NO_DRIVERS_FOUND has no end timestamp: the link simply stops.
  return ride.status === 'NO_DRIVERS_FOUND' ? new Date(0) : null;
}
