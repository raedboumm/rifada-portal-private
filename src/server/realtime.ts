import "server-only";
import { EventEmitter } from "node:events";

// Live notification signals (D-111, D-157): writers call `signalUsers` and every open stream of
// those users re-reads its bell. The signal travels in memory, so the app runs as ONE Node process.
// shortcut: the stream reads 300 ms after the signal, so a writer's transaction slower than that shows
// on the next signal or reconnect; poll a signal table instead if the app ever runs several processes.

export type SignalKind = "new" | "read";

// One bus per process, kept across hot reloads in development.
const g = globalThis as unknown as { portalRealtime?: EventEmitter };
const bus = (g.portalRealtime ??= new EventEmitter().setMaxListeners(0));

/** Subscribes to one user's signals; returns the unsubscribe function. */
export function subscribeUser(userId: string, onSignal: (kind: SignalKind) => void): () => void {
  bus.on(userId, onSignal);
  return () => {
    bus.off(userId, onSignal);
  };
}

/** Signals users that their notifications changed. */
export function signalUsers(userIds: readonly string[], kind: SignalKind): void {
  for (const userId of new Set(userIds)) bus.emit(userId, kind);
}
