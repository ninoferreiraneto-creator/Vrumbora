import { RIDE_STATUSES, type RideStatus } from '@vrumbora/contracts';
import { isTerminal, nextStatus, RIDE_TRANSITIONS, type RideAction } from './ride-state.js';

describe('ride state machine', () => {
  it('walks the happy path', () => {
    let s: RideStatus = 'SEARCHING';
    s = nextStatus(s, 'ASSIGN', 'DRIVER');
    s = nextStatus(s, 'ARRIVE', 'DRIVER');
    s = nextStatus(s, 'START', 'DRIVER');
    s = nextStatus(s, 'COMPLETE', 'DRIVER');
    expect(s).toBe('COMPLETED');
  });

  it('sends a ride back to searching when the driver backs out before the trip', () => {
    expect(nextStatus('DRIVER_ASSIGNED', 'DRIVER_CANCEL', 'DRIVER')).toBe('SEARCHING');
    expect(nextStatus('DRIVER_ARRIVED', 'DRIVER_CANCEL', 'DRIVER')).toBe('SEARCHING');
    expect(() => nextStatus('IN_PROGRESS', 'DRIVER_CANCEL', 'DRIVER')).toThrow(/Cannot DRIVER_CANCEL/);
  });

  it('lets the passenger cancel until the trip starts', () => {
    for (const s of ['SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ARRIVED'] as const) {
      expect(nextStatus(s, 'PASSENGER_CANCEL', 'PASSENGER')).toBe('CANCELLED');
    }
    expect(() => nextStatus('IN_PROGRESS', 'PASSENGER_CANCEL', 'PASSENGER')).toThrow();
  });

  it('rejects the wrong actor', () => {
    expect(() => nextStatus('SEARCHING', 'ASSIGN', 'PASSENGER')).toThrow();
    expect(() => nextStatus('IN_PROGRESS', 'COMPLETE', 'PASSENGER')).toThrow();
    expect(() => nextStatus('SEARCHING', 'EXPIRE', 'DRIVER')).toThrow();
  });

  it('never leaves a terminal status', () => {
    for (const s of RIDE_STATUSES.filter(isTerminal)) {
      for (const [action, t] of Object.entries(RIDE_TRANSITIONS)) {
        for (const actor of t.actors) expect(() => nextStatus(s, action as RideAction, actor)).toThrow();
      }
    }
  });
});
