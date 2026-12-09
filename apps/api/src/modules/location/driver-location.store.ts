import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../infrastructure/redis/redis.module.js';

export type DriverLiveStatus = 'AVAILABLE' | 'ON_RIDE';

export interface DriverLiveState {
  driverProfileId: string;
  userId: string;
  cityId: string;
  vehicleId: string;
  /** Categories the active vehicle may serve right now. */
  categoryIds: string[];
  status: DriverLiveStatus;
  rideId: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  /** Device time of the last fix (ISO 8601). */
  at: string;
}

export interface NearbyDriver {
  driverProfileId: string;
  distanceM: number;
}

/**
 * A driver whose phone stops reporting disappears after this long. Phones send a fix every
 * few seconds while online, so 90 s tolerates short signal drops without showing ghosts.
 */
export const STATE_TTL_SEC = 90;

const stateKey = (driverProfileId: string) => `driver:state:${driverProfileId}`;
const geoKey = (cityId: string, categoryId: string) => `geo:drivers:${cityId}:${categoryId}`;

/**
 * Live driver positions, kept only in Redis (fast "who is within 2 km?" queries; nothing
 * here is precious). Only AVAILABLE drivers are in the GEO sets, one set per city and
 * vehicle category, so a search never returns a driver who cannot take the ride.
 */
@Injectable()
export class DriverLocationStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async get(driverProfileId: string): Promise<DriverLiveState | null> {
    const h = await this.redis.hgetall(stateKey(driverProfileId));
    return parseState(driverProfileId, h);
  }

  /** Writes the full state and (re)indexes the driver according to its status. */
  async put(state: DriverLiveState): Promise<void> {
    const previous = await this.get(state.driverProfileId);
    const m = this.redis.multi();
    m.del(stateKey(state.driverProfileId));
    m.hset(stateKey(state.driverProfileId), serialize(state));
    m.expire(stateKey(state.driverProfileId), STATE_TTL_SEC);
    // Drop index entries the new state no longer justifies (category changed, now on a ride).
    for (const c of previous?.categoryIds ?? []) {
      if (state.status !== 'AVAILABLE' || previous?.cityId !== state.cityId || !state.categoryIds.includes(c)) {
        m.zrem(geoKey(previous!.cityId, c), state.driverProfileId);
      }
    }
    if (state.status === 'AVAILABLE') {
      for (const c of state.categoryIds) m.geoadd(geoKey(state.cityId, c), state.lng, state.lat, state.driverProfileId);
    }
    await m.exec();
  }

  async remove(driverProfileId: string): Promise<DriverLiveState | null> {
    const state = await this.get(driverProfileId);
    const m = this.redis.multi();
    for (const c of state?.categoryIds ?? []) m.zrem(geoKey(state!.cityId, c), driverProfileId);
    m.del(stateKey(driverProfileId));
    await m.exec();
    return state;
  }

  /** New position for an online driver; returns the updated state, or null if offline. */
  async updatePosition(
    driverProfileId: string,
    fix: { lat: number; lng: number; heading: number | null; at: string },
  ): Promise<DriverLiveState | null> {
    const state = await this.get(driverProfileId);
    if (!state) return null;
    const next = { ...state, ...fix };
    const m = this.redis.multi();
    m.hset(stateKey(driverProfileId), {
      lat: String(fix.lat),
      lng: String(fix.lng),
      heading: fix.heading === null ? '' : String(fix.heading),
      at: fix.at,
    });
    m.expire(stateKey(driverProfileId), STATE_TTL_SEC);
    if (state.status === 'AVAILABLE') {
      for (const c of state.categoryIds) m.geoadd(geoKey(state.cityId, c), fix.lng, fix.lat, driverProfileId);
    }
    await m.exec();
    return next;
  }

  /**
   * Closest AVAILABLE drivers within `radiusM`, nearest first. Entries whose driver went
   * silent (state expired) or is no longer available are cleaned up on the way.
   */
  async findNearby(input: {
    cityId: string;
    categoryId: string;
    lat: number;
    lng: number;
    radiusM: number;
    limit: number;
  }): Promise<NearbyDriver[]> {
    const key = geoKey(input.cityId, input.categoryId);
    const raw = (await this.redis.geosearch(
      key,
      'FROMLONLAT',
      input.lng,
      input.lat,
      'BYRADIUS',
      input.radiusM,
      'm',
      'ASC',
      'COUNT',
      Math.max(input.limit * 3, 10),
      'WITHDIST',
    )) as [string, string][];
    if (raw.length === 0) return [];
    const p = this.redis.pipeline();
    for (const [id] of raw) p.hget(stateKey(id), 'status');
    const statuses = (await p.exec()) ?? [];
    const result: NearbyDriver[] = [];
    const stale: string[] = [];
    raw.forEach(([id, dist], i) => {
      if (statuses[i]?.[1] === 'AVAILABLE') result.push({ driverProfileId: id, distanceM: Math.round(Number(dist)) });
      else stale.push(id);
    });
    if (stale.length) await this.redis.zrem(key, ...stale);
    return result.slice(0, input.limit);
  }
}

function serialize(s: DriverLiveState): Record<string, string> {
  return {
    userId: s.userId,
    cityId: s.cityId,
    vehicleId: s.vehicleId,
    categoryIds: s.categoryIds.join(','),
    status: s.status,
    rideId: s.rideId ?? '',
    lat: String(s.lat),
    lng: String(s.lng),
    heading: s.heading === null ? '' : String(s.heading),
    at: s.at,
  };
}

function parseState(driverProfileId: string, h: Record<string, string>): DriverLiveState | null {
  if (!h.userId || !h.cityId || !h.status || !h.vehicleId) return null;
  return {
    driverProfileId,
    userId: h.userId,
    cityId: h.cityId,
    vehicleId: h.vehicleId,
    categoryIds: h.categoryIds ? h.categoryIds.split(',') : [],
    status: h.status as DriverLiveStatus,
    rideId: h.rideId || null,
    lat: Number(h.lat),
    lng: Number(h.lng),
    heading: h.heading ? Number(h.heading) : null,
    at: h.at ?? new Date(0).toISOString(),
  };
}
