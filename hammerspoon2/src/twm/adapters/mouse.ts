// Tells the manager when the left mouse button goes down and comes up.

import type { Manager } from "../engine/manager";

export function watchMouse(manager: Manager): void {
  const { leftMouseDown, leftMouseUp } = hs.eventtap.eventTypes;
  const tap = hs.eventtap.addWatcher(
    [leftMouseDown, leftMouseUp],
    ({ code, location: { x, y } }) => {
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
