import { Logger, type OnModuleInit } from '@nestjs/common';
import {
  type OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  AppMode,
  REALTIME_NAMESPACE,
  type RealtimeEnvelope,
  type ServerEvents,
} from '@vrumbora/contracts';
import type { Server, Socket } from 'socket.io';
import { uuidv7 } from 'uuidv7';
import type { UserPrincipal } from '../../common/auth/auth-context.js';
import { DomainEventBus } from '../../common/events/domain-events.js';
import { AuthGuard } from '../auth/index.js';

export const userRoom = (userId: string) => `user:${userId}`;
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;
export const driverRoom = (driverProfileId: string) => `driver:${driverProfileId}`;

/**
 * Server → client push channel. Commands go over REST; this socket only announces.
 * Rooms: user:{id} always, session:{sid} per device, driver:{dpid} only in Driver Mode.
 */
@WebSocketGateway({ namespace: REALTIME_NAMESPACE, cors: { origin: true } })
export class RealtimeGateway implements OnGatewayConnection, OnModuleInit {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger('Realtime');

  constructor(
    private readonly auth: AuthGuard,
    private readonly events: DomainEventBus,
  ) {}

  onModuleInit(): void {
    this.events.subscribe('user.mode_changed', async ({ userId, sessionId, mode }) => {
      this.emitToSession(sessionId, 'session.mode_changed', { mode });
      // Driver rooms are only for Driver Mode; the client reconnects with its new token.
      const sockets = await this.server.in(sessionRoom(sessionId)).fetchSockets();
      for (const s of sockets) {
        if (mode === AppMode.PASSENGER) {
          for (const room of s.rooms) if (room.startsWith('driver:')) s.leave(room);
        }
      }
      this.logger.debug(`mode_changed user=${userId} mode=${mode}`);
    });
    this.events.subscribe('driver.status_changed', ({ userId, status, reason }) => {
      this.emitToUser(userId, 'driver.approval_updated', { status, reason: reason ?? null });
    });
    this.events.subscribe('driver.document_reviewed', ({ userId, documentId, status, reason }) => {
      this.emitToUser(userId, 'driver.document_reviewed', { documentId, status, reason: reason ?? null });
    });
    this.events.subscribe('ride.request.offered', ({ driverProfileId, request }) => {
      this.emitToDriver(driverProfileId, 'ride.request.new', request);
    });
    this.events.subscribe('ride.request.withdrawn', ({ rideId, driverProfileIds, reason }) => {
      for (const id of driverProfileIds) this.emitToDriver(id, 'ride.request.withdrawn', { rideId, reason });
    });
    this.events.subscribe('ride.request.updated', ({ rideId, offerMinor, driverProfileIds }) => {
      for (const id of driverProfileIds) this.emitToDriver(id, 'ride.request.updated', { rideId, offerMinor });
    });
    this.events.subscribe('ride.offer.countered', ({ passengerUserId, offer }) => {
      this.emitToUser(passengerUserId, 'ride.offer.countered', offer);
    });
    this.events.subscribe('ride.offer.closed', ({ rideId, offerId, status, userIds, driverProfileIds }) => {
      for (const id of userIds) this.emitToUser(id, 'ride.offer.closed', { rideId, offerId, status });
      for (const id of driverProfileIds) this.emitToDriver(id, 'ride.offer.closed', { rideId, offerId, status });
    });
    this.events.subscribe('ride.phase_changed', ({ rideId, passengerUserId, phase }) => {
      this.emitToUser(passengerUserId, 'ride.phase_changed', { rideId, phase });
    });
    this.events.subscribe('favorite.share_received', ({ userId, ...data }) => {
      this.emitToUser(userId, 'favorite.share_received', data);
    });
    this.events.subscribe('trusted_contact.invited', ({ userId, ...data }) => {
      this.emitToUser(userId, 'trusted_contact.invited', data);
    });
    this.events.subscribe('notification.created', ({ userId, notification }) => {
      this.emitToUser(userId, 'notification.new', notification);
    });
    this.events.subscribe('wallet.change.proposed', ({ passengerUserId, change }) => {
      this.emitToUser(passengerUserId, 'wallet.change.updated', change);
    });
    this.events.subscribe('wallet.change.resolved', ({ userIds, change }) => {
      for (const id of userIds) this.emitToUser(id, 'wallet.change.updated', change);
    });
    this.events.subscribe('safety.sos.acknowledged', ({ userId, incidentId }) => {
      this.emitToUser(userId, 'safety.sos.acknowledged', { incidentId });
    });
    this.events.subscribe('ride.status_changed', ({ rideId, status, at, userIds }) => {
      for (const id of userIds) this.emitToUser(id, 'ride.status_changed', { rideId, status, at });
    });
    this.events.subscribe('ride.driver_location', ({ passengerUserId, ...data }) => {
      this.emitToUser(passengerUserId, 'ride.driver_location', data);
    });
    this.events.subscribe('user.session_revoked', ({ sessionId, reason }) => {
      this.emitToSession(sessionId, 'session.revoked', { reason });
      this.server.in(sessionRoom(sessionId)).disconnectSockets(true);
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = (client.handshake.auth as { token?: unknown })?.token;
      if (typeof token !== 'string') throw new Error('missing token');
      const principal: UserPrincipal = await this.auth.authenticateUser(token);
      client.data.principal = principal;
      await client.join([userRoom(principal.userId), sessionRoom(principal.sessionId)]);
      if (principal.mode === AppMode.DRIVER && principal.driverProfileId) {
        await client.join(driverRoom(principal.driverProfileId));
      }
    } catch {
      client.emit('error', { code: 'UNAUTHENTICATED' });
      client.disconnect(true);
    }
  }

  emitToUser<K extends keyof ServerEvents>(userId: string, type: K, data: ServerEvents[K]): void {
    this.server.to(userRoom(userId)).emit(type, envelope(type, data));
  }

  /** Driver rooms exist only for sockets in Driver Mode, so passengers never get ride requests. */
  emitToDriver<K extends keyof ServerEvents>(driverProfileId: string, type: K, data: ServerEvents[K]): void {
    this.server.to(driverRoom(driverProfileId)).emit(type, envelope(type, data));
  }

  emitToSession<K extends keyof ServerEvents>(sessionId: string, type: K, data: ServerEvents[K]): void {
    this.server.to(sessionRoom(sessionId)).emit(type, envelope(type, data));
  }
}

function envelope<K extends keyof ServerEvents>(type: K, data: ServerEvents[K]): RealtimeEnvelope<K> {
  return { id: uuidv7(), type, occurredAt: new Date().toISOString(), version: 1, data };
}
