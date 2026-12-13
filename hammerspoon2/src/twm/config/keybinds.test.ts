import { describe, expect, it } from "vitest";

import { HYPER, MEH } from "../../constants";
import type { BackendKind } from "../engine/types";
import { defineConfig } from "./helpers";
import { resolveKeybinds } from "./keybinds";
import type { KeybindsConfig } from "./schema";

const resolve = (
  keybinds?: KeybindsConfig,
  backend: BackendKind = "native",
  switchDesktopMods?: string[],
) =>
  resolveKeybinds(
    { displays: {}, profiles: [], keybinds, switchDesktopMods },
    backend,
  );

const find = (
  keybinds: KeybindsConfig,
  command: string,
  backend: BackendKind = "native",
) =>
  resolve(keybinds, backend).keybinds.find(
    (keybind) => keybind.command === command,
  );

const conflicts = (keybinds: KeybindsConfig, backend: BackendKind = "native") =>
  resolve(keybinds, backend).conflicts.map((group) =>
    group.map(({ command }) => command),
  );

const CTRL = ["ctrl"];

describe("resolveKeybinds", () => {
  it("uses the defaults, which don't conflict", () => {
    expect(resolve()).toEqual({
      keybinds: [
        { command: "layout-next", mods: MEH, key: "." },
        { command: "layout-previous", mods: MEH, key: "," },
        { command: "stack-toggle", mods: MEH, key: "s" },
        { command: "flip-orientation", mods: MEH, key: "/" },
        { command: "flip-main", mods: MEH, key: "m" },
        { command: "main-count-down", mods: MEH, key: "[" },
        { command: "main-count-up", mods: MEH, key: "]" },
        { command: "promote", mods: MEH, key: "return" },
        { command: "grow", mods: MEH, key: "=" },
        { command: "shrink", mods: MEH, key: "-" },
        { command: "reset-sizes", mods: MEH, key: "0" },
        { command: "focus-left", mods: MEH, key: "h" },
        { command: "focus-down", mods: MEH, key: "j" },
        { command: "focus-up", mods: MEH, key: "k" },
        { command: "focus-right", mods: MEH, key: "l" },
        { command: "swap-left", mods: HYPER, key: "h" },
        { command: "swap-down", mods: HYPER, key: "j" },
        { command: "swap-up", mods: HYPER, key: "k" },
        { command: "swap-right", mods: HYPER, key: "l" },
        { command: "float-toggle", mods: MEH, key: "f" },
        { command: "move-to-space-1", mods: MEH, key: "1" },
        { command: "move-to-space-2", mods: MEH, key: "2" },
        { command: "move-to-space-3", mods: MEH, key: "3" },
        { command: "move-to-space-4", mods: MEH, key: "4" },
        { command: "move-to-space-5", mods: MEH, key: "5" },
        { command: "move-to-space-6", mods: MEH, key: "6" },
        { command: "move-to-space-7", mods: MEH, key: "7" },
        { command: "move-to-space-8", mods: MEH, key: "8" },
        { command: "move-to-space-9", mods: MEH, key: "9" },
        { command: "reset-space", mods: MEH, key: "t" },
        { command: "reset-profile", mods: HYPER, key: "t" },
        { command: "go-to-space-1", mods: CTRL, key: "1" },
        { command: "go-to-space-2", mods: CTRL, key: "2" },
        { command: "go-to-space-3", mods: CTRL, key: "3" },
        { command: "go-to-space-4", mods: CTRL, key: "4" },
        { command: "go-to-space-5", mods: CTRL, key: "5" },
        { command: "go-to-space-6", mods: CTRL, key: "6" },
        { command: "go-to-space-7", mods: CTRL, key: "7" },
        { command: "go-to-space-8", mods: CTRL, key: "8" },
        { command: "go-to-space-9", mods: CTRL, key: "9" },
      ],
      conflicts: [],
      reserved: [],
    });
  });

  it("leaves Meh R to the reload hotkey", () => {
    expect(resolve(undefined, "virtual").keybinds).not.toContainEqual(
      expect.objectContaining({ mods: MEH, key: "r" }),
    );
  });

  it("adds restoring windows on the virtual backend", () => {
    const { keybinds, conflicts } = resolve(undefined, "virtual");
    expect(keybinds).toEqual([
      ...resolve().keybinds,
      { command: "restore-all", mods: HYPER, key: "r" },
    ]);
    expect(conflicts).toEqual([]);
  });

  it("leaves out restoring windows on the native backend", () => {
    const keybinds = { "restore-all": { mods: HYPER, key: "1" } };
    expect(find(keybinds, "restore-all")).toBeUndefined();
  });

  it("rebinds and unbinds going to spaces and restoring windows", () => {
    const keybinds = {
      "go-to-space-1": { mods: HYPER, key: "1" },
      "restore-all": false as const,
    };
    expect(find(keybinds, "go-to-space-1", "virtual")).toEqual({
      command: "go-to-space-1",
      mods: HYPER,
      key: "1",
    });
    expect(find(keybinds, "restore-all", "virtual")).toBeUndefined();
  });

  it("reports a conflict with a virtual-only command on the virtual backend only", () => {
    const keybinds = { grow: { mods: HYPER, key: "r" } };
    expect(conflicts(keybinds, "virtual")).toEqual([["grow", "restore-all"]]);
    expect(conflicts(keybinds)).toEqual([]);
  });

  describe("with macOS's Switch to Desktop shortcuts", () => {
    const reserved = (
      keybinds: KeybindsConfig,
      backend: BackendKind = "native",
      mods?: string[],
    ) =>
      resolve(keybinds, backend, mods).reserved.map(({ command }) => command);

    it("leaves out and reports keybinds that are those shortcuts, on the native backend", () => {
      const keybinds = { grow: { mods: ["cmd", "ctrl", "option"], key: "3" } };
      expect(find(keybinds, "grow")).toBeUndefined();
      expect(reserved(keybinds)).toEqual(["grow"]);
    });

    it("keeps them on the virtual backend, which doesn't press them", () => {
      const keybinds = { grow: { mods: ["ctrl", "alt", "cmd"], key: "3" } };
      expect(find(keybinds, "grow", "virtual")).toBeDefined();
      expect(reserved(keybinds, "virtual")).toEqual([]);
    });

    it("goes by switchDesktopMods", () => {
      expect(reserved({}, "native", ["ctrl"])).toEqual([
        "go-to-space-1",
        "go-to-space-2",
        "go-to-space-3",
        "go-to-space-4",
        "go-to-space-5",
        "go-to-space-6",
        "go-to-space-7",
        "go-to-space-8",
        "go-to-space-9",
      ]);
      expect(reserved({}, "native", MEH)).toContain("move-to-space-1");
    });

    it("only reserves digits", () => {
      const keybinds = { grow: { mods: ["ctrl", "alt", "cmd"], key: "0" } };
      expect(reserved(keybinds)).toEqual([]);
    });
  });

  it("rebinds a command, and keeps the others' defaults", () => {
    const keybinds = { promote: { mods: HYPER, key: "return" } };
    expect(find(keybinds, "promote")).toEqual({
      command: "promote",
      mods: HYPER,
      key: "return",
    });
    expect(find(keybinds, "grow")).toEqual(find({}, "grow"));
  });

  it("leaves out an unbound command", () => {
    const { keybinds } = resolve({ "stack-toggle": false });
    expect(keybinds).toHaveLength(resolve().keybinds.length - 1);
    expect(find({ "stack-toggle": false }, "stack-toggle")).toBeUndefined();
  });

  it("reports commands that share a key, and still returns them", () => {
    const keybinds = { grow: { mods: MEH, key: "s" } };
    expect(conflicts(keybinds)).toEqual([["stack-toggle", "grow"]]);
    expect(resolve(keybinds).keybinds).toEqual(
      expect.arrayContaining(resolve(keybinds).conflicts.flat()),
    );
  });

  it("doesn't report a key whose default command is unbound", () => {
    expect(
      conflicts({ grow: { mods: MEH, key: "s" }, "stack-toggle": false }),
    ).toEqual([]);
  });

  it("ignores the order and names of modifiers, and case", () => {
    for (const mods of [
      ["ctrl", "shift", "option"],
      ["control", "alt", "shift"],
      ["⌥", "⌃", "⇧"],
    ]) {
      expect(conflicts({ grow: { mods, key: "S" } })).toEqual([
        ["stack-toggle", "grow"],
      ]);
    }
  });

  it("tells apart keys with different modifiers", () => {
    expect(conflicts({ grow: { mods: HYPER, key: "s" } })).toEqual([]);
  });
});

describe("keybinds in the config", () => {
  it("rejects a misspelled command", () => {
    defineConfig({
      displays: {},
      profiles: [],
      // @ts-expect-error -- the command is "promote"
      keybinds: { promot: false },
    });
  });
});
