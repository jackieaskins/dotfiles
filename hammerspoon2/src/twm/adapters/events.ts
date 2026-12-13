// Tells the manager what happens to windows.

import type { Manager } from "../engine/manager";
import type { HsWindowDriver } from "./window-driver";

/**
 * Starts passing on events about the filter's windows. On the virtual backend,
 * a native desktop switch means nothing, except when a display is appearing.
 */
export function watchEvents(
  filter: HSWindowFilter,
  manager: Manager,
  driver: HsWindowDriver,
  { isVirtual }: { isVirtual: boolean },
): void {
  function on(
    events: HSWindowFilterEvent[],
    handle: (win: HSWindow) => void,
  ): void {
    for (const event of events) {
      filter.on(event, (win) => {
        if (win) handle(win);
      });
    }
  }

  // Comes before any other event about a window, including `windowCreated`.
  on(["windowAllowed"], (win) => {
    driver.remember(win);
    manager.addWindow(win.id);
  });

  on(["windowDestroyed", "windowRejected"], ({ id }) => {
    if (manager.removeWindow(id)) driver.forget(id);
  });

  on(
    [
      "windowMinimized",
      "windowUnminimized",
      "windowFullscreened",
      "windowUnfullscreened",
      "windowHidden",
      "windowUnhidden",
    ],
    ({ id }) => {
      manager.updateHidden(id);
    },
  );

  // Each pass checks which windows are on the space.
  on(["windowInCurrentSpace", "windowNotInCurrentSpace"], () => {
    manager.relayout();
  });

  // Covers resizing too.
  on(["windowMoved"], ({ id }) => {
    manager.handleMoved(id);
  });

  on(["windowFocused"], ({ id }) => {
    manager.focusWindow(id);
  });

  hs.screen.on("spaceChange", (change) => {
    // It has no screen just before one that's being connected appears. By then
    // macOS has already taken the screen's desktops from the others.
    if (change && !change.screen) manager.freeze();
    else if (!isVirtual) manager.relayout();
  });

  hs.screen.on("change", () => {
    manager.updateDisplays();
  });

  hs.power.on("screensDidLock", () => {
    manager.lock();
  });
  hs.power.on("screensDidUnlock", () => {
    manager.unlock();
  });
}
