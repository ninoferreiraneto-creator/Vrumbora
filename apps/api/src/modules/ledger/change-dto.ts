import type { ChangeStatus, ChangeTransferDto } from '@vrumbora/contracts';
import type { changeTransfers } from '../../infrastructure/database/schema/index.js';

export type ChangeTransferRow = typeof changeTransfers.$inferSelect;

/** A proposal nobody answered in time reads as EXPIRED even before the sweep stores it. */
export function effectiveChangeStatus(row: Pick<ChangeTransferRow, 'status' | 'expiresAt'>, now = new Date()): ChangeStatus {
  return row.status === 'PROPOSED' && row.expiresAt <= now ? 'EXPIRED' : (row.status as ChangeStatus);
}

export function toChangeTransferDto(row: ChangeTransferRow, minorUnit: number, driverFirstName: string | null, now = new Date()): ChangeTransferDto {
  return {
    id: row.id,
    rideId: row.rideId,
    currency: row.currency,
    currencyMinorUnit: minorUnit,
    cashPayableMinor: row.cashPayableMinor,
    cashReceivedMinor: row.cashReceivedMinor,
    changeAmountMinor: row.changeAmountMinor,
    status: effectiveChangeStatus(row, now),
    proposedAt: row.proposedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    driverFirstName,
  };
}
