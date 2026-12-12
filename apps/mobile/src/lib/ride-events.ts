import type { ServerEvents } from '@vrumbora/contracts';

type RideEventName =
  | 'ride.request.new'
  | 'ride.request.withdrawn'
  | 'ride.request.updated'
  | 'ride.offer.countered'
  | 'ride.offer.closed'
  | 'ride.phase_changed'
  | 'favorite.share_received'
  | 'trusted_contact.invited'
  | 'ride.status_changed'
  | 'ride.driver_location'
  | 'notification.new'
  | 'safety.sos.acknowledged'
  | 'wallet.change.updated';
type Listener<K extends RideEventName> = (data: ServerEvents[K]) => void;

const listeners = new Map<RideEventName, Set<Listener<RideEventName>>>();

/**
 * Ride events from the realtime socket, fanned out to the screens that care. The socket
 * only announces; screens re-read the ride over REST when something important changes.
 */
export const rideEvents = {
  emit<K extends RideEventName>(name: K, data: ServerEvents[K]): void {
    for (const l of listeners.get(name) ?? []) (l as Listener<K>)(data);
  },
  subscribe<K extends RideEventName>(name: K, listener: Listener<K>): () => void {
    const set = listeners.get(name) ?? new Set();
    set.add(listener as Listener<RideEventName>);
    listeners.set(name, set);
    return () => set.delete(listener as Listener<RideEventName>);
  },
};

export const RIDE_EVENT_NAMES: readonly RideEventName[] = [
  'ride.request.new',
  'ride.request.withdrawn',
  'ride.request.updated',
  'ride.offer.countered',
  'ride.offer.closed',
  'ride.phase_changed',
  'favorite.share_received',
  'trusted_contact.invited',
  'ride.status_changed',
  'ride.driver_location',
  'notification.new',
  'safety.sos.acknowledged',
  'wallet.change.updated',
];
