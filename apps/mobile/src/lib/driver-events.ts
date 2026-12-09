/**
 * Tiny in-app signal: the realtime socket announces KYC updates, screens that show the
 * driver application listen and reload. (The socket only announces; data comes from REST.)
 */
type Listener = () => void;
const listeners = new Set<Listener>();

export const driverApplicationEvents = {
  emit(): void {
    for (const l of listeners) l();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
