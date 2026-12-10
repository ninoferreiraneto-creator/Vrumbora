import { ErrorCode, RideStatus } from '@vrumbora/contracts';
import { AppError } from '../../common/errors/app-error.js';

export type RideActor = 'PASSENGER' | 'DRIVER' | 'SYSTEM' | 'ADMIN';
export type RideAction =
  | 'ASSIGN'
  | 'ARRIVE'
  | 'START'
  | 'COMPLETE'
  | 'PASSENGER_CANCEL'
  | 'DRIVER_CANCEL'
  | 'ADMIN_CANCEL'
  | 'EXPIRE';

interface Transition {
  from: readonly RideStatus[];
  to: RideStatus;
  actors: readonly RideActor[];
}

/**
 * The ride lifecycle as data (architecture §6.5). Every change goes through `nextStatus`,
 * and the SQL update repeats the `from` condition so two racing requests cannot both win.
 *
 *   SEARCHING ─accept→ DRIVER_ASSIGNED ─arrive→ DRIVER_ARRIVED ─start→ IN_PROGRESS ─complete→ COMPLETED
 *      │  └─ search timeout → NO_DRIVERS_FOUND          │                  │
 *      └──────── passenger cancels → CANCELLED ←────────┴──────────────────┘
 *   A driver who backs out before the trip starts puts the ride back to SEARCHING.
 */
export const RIDE_TRANSITIONS: Record<RideAction, Transition> = {
  ASSIGN: { from: ['SEARCHING'], to: 'DRIVER_ASSIGNED', actors: ['DRIVER'] },
  ARRIVE: { from: ['DRIVER_ASSIGNED'], to: 'DRIVER_ARRIVED', actors: ['DRIVER'] },
  START: { from: ['DRIVER_ARRIVED'], to: 'IN_PROGRESS', actors: ['DRIVER'] },
  COMPLETE: { from: ['IN_PROGRESS'], to: 'COMPLETED', actors: ['DRIVER'] },
  PASSENGER_CANCEL: { from: ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'], to: 'CANCELLED', actors: ['PASSENGER'] },
  DRIVER_CANCEL: { from: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED'], to: 'SEARCHING', actors: ['DRIVER'] },
  ADMIN_CANCEL: { from: ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED', 'IN_PROGRESS'], to: 'CANCELLED', actors: ['ADMIN'] },
  EXPIRE: { from: ['SEARCHING'], to: 'NO_DRIVERS_FOUND', actors: ['SYSTEM'] },
};

export function nextStatus(from: RideStatus, action: RideAction, actor: RideActor): RideStatus {
  const t = RIDE_TRANSITIONS[action];
  if (!t.actors.includes(actor) || !t.from.includes(from)) {
    throw new AppError(ErrorCode.INVALID_RIDE_TRANSITION, `Cannot ${action} a ride that is ${from}`, { from, action });
  }
  return t.to;
}

export const isTerminal = (s: RideStatus) =>
  s === RideStatus.COMPLETED || s === RideStatus.CANCELLED || s === RideStatus.NO_DRIVERS_FOUND;
