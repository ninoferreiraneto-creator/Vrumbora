import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';
import { DB, type DbOrTx } from '../../infrastructure/database/database.module.js';
import { auditLogs } from '../../infrastructure/database/schema/index.js';

export interface AuditEntry {
  actorType: 'ADMIN' | 'USER' | 'SYSTEM';
  actorId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
  ip?: string | null;
}

/** Writes to the append-only audit log. Pass a transaction to audit atomically with a change. */
@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: DbOrTx) {}

  async record(entry: AuditEntry, tx: DbOrTx = this.db): Promise<void> {
    await tx.insert(auditLogs).values({
      id: uuidv7(),
      actorType: entry.actorType,
      actorId: entry.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType ?? null,
      entityId: entry.entityId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
      metadata: entry.metadata ?? null,
      ip: entry.ip ?? null,
    });
  }
}
