import { createHash } from 'node:crypto';
import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ErrorCode } from '@vrumbora/contracts';
import type { Redis } from 'ioredis';
import { AppError } from '../../common/errors/app-error.js';
import { ENV, type Env } from '../../env/env.js';
import { REDIS } from '../redis/redis.module.js';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteResult {
  distanceM: number;
  durationS: number;
  /** Google encoded polyline of the suggested path; null when the provider has none. */
  polyline: string | null;
  provider: 'google' | 'estimate';
}

const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Development stand-in: roads are ~30% longer than a straight line; city traffic ~25 km/h. */
export function estimateRoute(origin: LatLng, destination: LatLng): RouteResult {
  const distanceM = Math.round(haversineM(origin, destination) * 1.3);
  return { distanceM, durationS: Math.round(distanceM / (25 / 3.6)), polyline: null, provider: 'estimate' };
}

const CACHE_TTL_SEC = 600;
const GOOGLE_TIMEOUT_MS = 5000;
const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

/**
 * Road routing behind one interface. Fares are only as fair as the distance they are
 * based on, so production refuses the estimate provider (see env.ts). The Google key
 * lives only on the server: phones never see it for pricing.
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger('Routing');

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async route(origin: LatLng, destination: LatLng): Promise<RouteResult> {
    if (this.env.ROUTING_PROVIDER === 'estimate') return estimateRoute(origin, destination);

    // ~11 m grid: nearby requests share a cached route without noticeably changing the fare.
    const k = [origin.lat, origin.lng, destination.lat, destination.lng].map((v) => v.toFixed(4)).join(',');
    const key = `route:${createHash('sha1').update(k).digest('hex')}`;
    const cached = await this.redis.get(key);
    if (cached) return JSON.parse(cached) as RouteResult;

    const result = await this.google(origin, destination);
    await this.redis.set(key, JSON.stringify(result), 'EX', CACHE_TTL_SEC);
    return result;
  }

  private async google(origin: LatLng, destination: LatLng): Promise<RouteResult> {
    const waypoint = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
    let res: Response;
    try {
      res = await fetch(ROUTES_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.env.GOOGLE_MAPS_API_KEY ?? '',
          'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
        },
        body: JSON.stringify({
          origin: waypoint(origin),
          destination: waypoint(destination),
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
        }),
        signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      });
    } catch (e) {
      this.logger.warn(`Routes API unreachable: ${(e as Error).message}`);
      throw new AppError(ErrorCode.ROUTING_UNAVAILABLE);
    }
    if (!res.ok) {
      // Never log the request (it carries the key); the status and Google's message are enough.
      this.logger.warn(`Routes API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      throw new AppError(ErrorCode.ROUTING_UNAVAILABLE);
    }
    const body = (await res.json()) as {
      routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
    };
    const r = body.routes?.[0];
    if (!r || r.distanceMeters === undefined || !r.duration) throw new AppError(ErrorCode.ROUTE_NOT_FOUND);
    return {
      distanceM: r.distanceMeters,
      durationS: Math.round(Number.parseFloat(r.duration)),
      polyline: r.polyline?.encodedPolyline ?? null,
      provider: 'google',
    };
  }
}

@Global()
@Module({ providers: [RoutingService], exports: [RoutingService] })
export class RoutingModule {}
