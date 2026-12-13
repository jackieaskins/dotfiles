// The default keybinds, and the config's changes to them.

import { HYPER, MEH } from "../../constants";
import type { BackendKind, Command } from "../engine/types";
import type { Keybind, TwmConfig } from "./schema";

/**
 * Meh R is taken: `src/config.ts` binds it to reload Hammerspoon. Hyper , never
 * reaches Hammerspoon, even though binding it succeeds.
 */
const DEFAULT_KEYBINDS: Record<Command, Keybind> = {
  "layout-next": { mods: MEH, key: "." },
  "layout-previous": { mods: MEH, key: "," },
  "stack-toggle": { mods: MEH, key: "s" },
  "flip-orientation": { mods: MEH, key: "/" },
  "flip-main": { mods: MEH, key: "m" },
  "main-count-down": { mods: MEH, key: "[" },
  "main-count-up": { mods: MEH, key: "]" },
  promote: { mods: MEH, key: "return" },
  grow: { mods: MEH, key: "=" },
  shrink: { mods: MEH, key: "-" },
  "reset-sizes": { mods: MEH, key: "0" },
  "focus-left": { mods: MEH, key: "h" },
  "focus-down": { mods: MEH, key: "j" },
  "focus-up": { mods: MEH, key: "k" },
  "focus-right": { mods: MEH, key: "l" },
  "swap-left": { mods: HYPER, key: "h" },
  "swap-down": { mods: HYPER, key: "j" },
  "swap-up": { mods: HYPER, key: "k" },
  "swap-right": { mods: HYPER, key: "l" },
  "float-toggle": { mods: MEH, key: "f" },
  "move-to-space-1": { mods: MEH, key: "1" },
  "move-to-space-2": { mods: MEH, key: "2" },
  "move-to-space-3": { mods: MEH, key: "3" },
  "move-to-space-4": { mods: MEH, key: "4" },
  "move-to-space-5": { mods: MEH, key: "5" },
  "move-to-space-6": { mods: MEH, key: "6" },
  "move-to-space-7": { mods: MEH, key: "7" },
  "move-to-space-8": { mods: MEH, key: "8" },
  "move-to-space-9": { mods: MEH, key: "9" },
  "reset-space": { mods: MEH, key: "t" },
  "reset-profile": { mods: HYPER, key: "t" },
  "go-to-space-1": { mods: ["ctrl"], key: "1" },
  "go-to-space-2": { mods: ["ctrl"], key: "2" },
  "go-to-space-3": { mods: ["ctrl"], key: "3" },
  "go-to-space-4": { mods: ["ctrl"], key: "4" },
  "go-to-space-5": { mods: ["ctrl"], key: "5" },
  "go-to-space-6": { mods: ["ctrl"], key: "6" },
  "go-to-space-7": { mods: ["ctrl"], key: "7" },
  "go-to-space-8": { mods: ["ctrl"], key: "8" },
  "go-to-space-9": { mods: ["ctrl"], key: "9" },
  "restore-all": { mods: HYPER, key: "r" },
};

/** Every command, in the default keybinds' order. */
export const COMMANDS = Object.keys(DEFAULT_KEYBINDS) as Command[];

/** Bound on the virtual backend only: on the native one, nothing is parked. */
const VIRTUAL_ONLY = new Set<Command>(["restore-all"]);

/** See `TwmConfig.switchDesktopMods`. */
const DEFAULT_SWITCH_DESKTOP_MODS = ["ctrl", "alt", "cmd"];

/** The modifiers of macOS's "Switch to Desktop N" shortcuts. */
export function resolveSwitchDesktopMods(config: TwmConfig): string[] {
  return config.switchDesktopMods ?? DEFAULT_SWITCH_DESKTOP_MODS;
}

/** Every name `hs.hotkey` takes for a modifier, and the one to compare by. */
export const MODIFIER_NAMES: Readonly<Partial<Record<string, string>>> = {
  cmd: "cmd",
  command: "cmd",
  "⌘": "cmd",
  shift: "shift",
  "⇧": "shift",
  alt: "alt",
  option: "alt",
  "⌥": "alt",
  ctrl: "ctrl",
  control: "ctrl",
  "⌃": "ctrl",
};

export interface ResolvedKeybind extends Keybind {
  command: Command;
}

export interface ResolvedKeybinds {
  /** Every bound command, including those in `conflicts`. */
  keybinds: ResolvedKeybind[];
  /** Groups of keybinds that share a key. */
  conflicts: ResolvedKeybind[][];
  /**
   * On the native backend, keybinds left out because they're macOS's "Switch
   * to Desktop N" shortcuts. Switching presses those, so binding one would
   * run the command instead, or switch again and again.
   */
  reserved: ResolvedKeybind[];
}

/**
 * The default keybinds with the config's changes, for the commands that
 * `backend` has.
 */
export function resolveKeybinds(
  config: TwmConfig,
  backend: BackendKind,
): ResolvedKeybinds {
  const commands = COMMANDS.filter(
    (command) => backend === "virtual" || !VIRTUAL_ONLY.has(command),
  );
  const all = commands.flatMap((command) => {
    const keybind = config.keybinds?.[command] ?? DEFAULT_KEYBINDS[command];
    return keybind ? [{ command, ...keybind }] : [];
  });

  const mods = resolveSwitchDesktopMods(config);
  const shortcuts = new Set(
    Array.from({ length: 9 }, (_, i) => hotkeyId({ mods, key: String(i + 1) })),
  );
  const isReserved = (keybind: Keybind) =>
    backend === "native" && shortcuts.has(hotkeyId(keybind));
  const keybinds = all.filter((keybind) => !isReserved(keybind));

  const byKey = Map.groupBy(keybinds, hotkeyId);
  return {
    keybinds,
    conflicts: [...byKey.values()].filter((group) => group.length > 1),
    reserved: all.filter(isReserved),
  };
}

/** The same string for two keybinds if they're the same hotkey. */
function hotkeyId({ mods, key }: Keybind): string {
  const names = mods.map((mod) => {
    const name = mod.toLowerCase();
    return MODIFIER_NAMES[name] ?? name;
  });
  return [...[...new Set(names)].sort(), key.toLowerCase()].join(" ");
}
