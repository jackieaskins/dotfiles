// What happens before Hammerspoon reloads or quits.

import type { Parking } from "./backend";

/** Why Hammerspoon is shutting down, as `hs.onShutdown` says. */
export type ShutdownReason = "reload" | "quit";

export interface Running {
  /** Saves the state. Undefined if it isn't being saved. */
  saver?: { flush(): void };
  /** The backend, if it parks windows. */
  parking?: Parking;
}

/**
 * Saves the state, and on quitting, shows every parked window. A reload leaves
 * them parked, and the next start reads where they belong from the state, so
 * nothing flashes. It saves first, so that the state still has them parked.
 * It all has to happen now: Hammerspoon goes once this returns.
 */
export function shutDown(reason: ShutdownReason, running: Running): void {
  running.saver?.flush();
  if (reason === "quit") running.parking?.restoreAll();
}
