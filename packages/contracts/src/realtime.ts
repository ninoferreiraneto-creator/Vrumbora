import type { AppMode, DriverStatus } from './enums.js';

/** Envelope for every server → client WebSocket event. Clients dedupe by `id`. */
export interface RealtimeEnvelope<T extends keyof ServerEvents = keyof ServerEvents> {
  id: string;
  type: T;
  occurredAt: string;
  version: 1;
  data: ServerEvents[T];
}

/** Server → client events available in Phase 2. Extended in later phases. */
export interface ServerEvents {
  'session.mode_changed': { mode: AppMode };
  'driver.approval_updated': { status: DriverStatus; reason?: string | null };
  'driver.document_reviewed': { documentId: string; status: 'APPROVED' | 'REJECTED'; reason?: string | null };
  'session.revoked': { reason: string };
}

export const REALTIME_NAMESPACE = '/realtime';
