// Tells the manager when the left mouse button goes down and comes up, except
// when the TWM presses it itself.

import type { Manager } from "../engine/manager";

/**
 * How long after the TWM's own presses to keep ignoring the button: posted
 * events reach the watcher a moment after they're posted.
 */
const OWN_EVENTS_MS = 200;

/** How many of the TWM's own presses are going on. */
let ownPresses = 0;
/** Until when, in milliseconds, the last of them can still be heard. */
let ownPressesUntil = 0;

/**
 * Runs `body`, which posts left button events of its own, and keeps the
 * manager from hearing them, since they aren't the user's.
 */
export async function withOwnMouseEvents<T>(
  body: () => Promise<T>,
): Promise<T> {
  ownPresses++;
  try {
    return await body();
  } finally {
    ownPresses--;
    ownPressesUntil = Date.now() + OWN_EVENTS_MS;
  }
}

export function watchMouse(manager: Manager): void {
  const { leftMouseDown, leftMouseUp } = hs.eventtap.eventTypes;
  const tap = hs.eventtap.addWatcher(
    [leftMouseDown, leftMouseUp],
    ({ code, location: { x, y } }) => {
      if (ownPresses > 0 || Date.now() < ownPressesUntil) {
        return hs.eventtap.emit;
      }
      if (code === leftMouseDown) manager.mouseDown({ x, y });
      else manager.mouseUp({ x, y });
      return hs.eventtap.emit;
    },
    true, // Listen only.
  );
  if (!tap) {
    console.error("TWM: couldn't watch the mouse");
    return;
  }
  tap.start();
}
