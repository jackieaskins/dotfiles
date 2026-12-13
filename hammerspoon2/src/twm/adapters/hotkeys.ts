// Binds the hotkeys that run commands.

import type { ResolvedKeybind } from "../config/keybinds";
import type { Manager } from "../engine/manager";
import type { Command } from "../engine/types";

/** Commands that run again and again while their keys are held. */
const REPEATING = new Set<Command>(["grow", "shrink"]);

export function bindHotkeys(
  keybinds: ResolvedKeybind[],
  manager: Manager,
): void {
  for (const { command, mods, key } of keybinds) {
    const run = () => {
      manager.run(command);
    };
    const onRepeat = REPEATING.has(command) ? run : null;
    if (!hs.hotkey.bind(mods, key, run, null, onRepeat)) {
      console.error(
        `TWM: couldn't bind ${[...mods, key].join(" ")} (${command})`,
      );
    }
  }
}
