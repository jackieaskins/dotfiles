import { describe, expect, it } from "vitest";

import { grid, mainStack, stack } from "../config/helpers";
import type { ScreenInfo } from "./backend";
import type { WindowInfo } from "./match";
import { addFloating, appendWindow, createSpace, setHidden } from "./space";
import {
  MAX_WINDOW_LABEL,
  menuEntries,
  menuTitle,
  titleGroups,
  titleIcon,
} from "./space-menu";

function screen(
  name: string,
  numbers: number[],
  showing: number | null,
): ScreenInfo {
  return {
    uuid: name.toUpperCase(),
    name,
    frame: { x: 0, y: 0, w: 1000, h: 800 },
    fullFrame: { x: 0, y: 0, w: 1000, h: 800 },
    desktops: numbers.map((number) => ({ ref: `d${String(number)}`, number })),
    showing: showing === null ? null : `d${String(showing)}`,
  };
}

describe("menuTitle", () => {
  it("brackets each display's showing desktop and separates displays", () => {
    const screens = [screen("Laptop", [1, 2, 3], 2), screen("iPad", [4, 5], 4)];
    expect(menuTitle(screens)).toBe("1 [2] 3 │ [4] 5");
  });

  it("marks a display that's showing a fullscreen app", () => {
    expect(menuTitle([screen("Laptop", [1, 2], null)])).toBe("1 2 [F]");
  });

  it("marks the space with keyboard focus", () => {
    const screens = [screen("Laptop", [1, 2], 2), screen("iPad", [3, 4], 3)];
    expect(menuTitle(screens, "d3")).toBe("1 [2] │ [3*] 4");
  });

  it("marks the space even when there's only one display", () => {
    expect(menuTitle([screen("Laptop", [1, 2], 2)], "d2")).toBe("1 [2*]");
  });

  it("shows a dash when there are no desktops", () => {
    expect(menuTitle([])).toBe("-");
  });
});

describe("titleGroups", () => {
  it("gives each display's desktops and which is showing or focused", () => {
    const screens = [screen("Laptop", [1, 2], 2), screen("iPad", [3], null)];
    expect(titleGroups(screens, "d2")).toEqual([
      [
        { label: "1", state: "hidden" },
        { label: "2", state: "focused" },
      ],
      [
        { label: "3", state: "hidden" },
        { label: "F", state: "showing" },
      ],
    ]);
  });
});

describe("titleIcon", () => {
  it("is a faint numbered square for a desktop that isn't showing", () => {
    expect(titleIcon({ label: "3", state: "hidden" })).toEqual({
      symbol: "3.square",
      filled: false,
      faint: true,
    });
  });

  it("is an outlined numbered square for a showing desktop", () => {
    expect(titleIcon({ label: "3", state: "showing" })).toEqual({
      symbol: "3.square",
      filled: false,
      faint: false,
    });
  });

  it("is a filled numbered square for the focused space", () => {
    expect(titleIcon({ label: "3", state: "focused" })).toEqual({
      symbol: "3.square",
      filled: true,
      faint: false,
    });
  });

  it("is a lettered square for a fullscreen app", () => {
    expect(titleIcon({ label: "F", state: "showing" })).toEqual({
      symbol: "f.square",
      filled: false,
      faint: false,
    });
  });

  it("is null past the numbers SF Symbols has", () => {
    expect(titleIcon({ label: "50", state: "hidden" })).not.toBeNull();
    expect(titleIcon({ label: "51", state: "hidden" })).toBeNull();
  });
});

describe("menuEntries", () => {
  it("lists each display's name and then its desktops", () => {
    const screens = [screen("Laptop", [1, 2], 2), screen("iPad", [3], 3)];
    expect(menuEntries(screens)).toEqual([
      { kind: "header", title: "Laptop" },
      {
        kind: "desktop",
        ref: "d1",
        name: "Desktop 1",
        title: "Desktop 1",
        isShowing: false,
        isFocused: false,
        shortcut: "⌃1",
      },
      {
        kind: "desktop",
        ref: "d2",
        name: "Desktop 2",
        title: "Desktop 2",
        isShowing: true,
        isFocused: false,
        shortcut: "⌃2",
      },
      { kind: "separator" },
      { kind: "header", title: "iPad" },
      {
        kind: "desktop",
        ref: "d3",
        name: "Desktop 3",
        title: "Desktop 3",
        isShowing: true,
        isFocused: false,
        shortcut: "⌃3",
      },
    ]);
  });

  it("starts with the profile, if it's given", () => {
    const screens = [screen("Laptop", [1], 1)];
    expect(menuEntries(screens, { profile: "sidecar" }).slice(0, 3)).toEqual([
      { kind: "header", title: "Profile: sidecar" },
      { kind: "separator" },
      { kind: "header", title: "Laptop" },
    ]);
  });

  it("says when no profile matched", () => {
    const [first] = menuEntries([screen("Laptop", [1], 1)], { profile: null });
    expect(first).toEqual({ kind: "header", title: "Profile: none" });
  });

  it("puts a display's alias before its name", () => {
    const screens = [screen("Laptop", [1], 1), screen("iPad", [2], 2)];
    const aliases = new Map([["LAPTOP", "laptop"]]);
    const aliasOf = (uuid: string) => aliases.get(uuid);
    const headers = menuEntries(screens, { aliasOf }).filter(
      ({ kind }) => kind === "header",
    );
    expect(headers).toEqual([
      { kind: "header", title: "laptop - Laptop" },
      { kind: "header", title: "iPad" },
    ]);
  });

  it("marks the space with keyboard focus", () => {
    const screens = [screen("Laptop", [1, 2], 1), screen("iPad", [3], 3)];
    const focused = menuEntries(screens, { focusedSpace: "d3" }).flatMap(
      (entry) =>
        entry.kind === "desktop" && entry.isFocused ? [entry.ref] : [],
    );
    expect(focused).toEqual(["d3"]);
  });

  it("marks the space even when there's only one display", () => {
    const [, entry] = menuEntries([screen("Laptop", [1], 1)], {
      focusedSpace: "d1",
    });
    expect(entry).toMatchObject({ kind: "desktop", isFocused: true });
  });

  it("gives a desktop's layout and how many windows it has", () => {
    const one = createSpace(grid());
    appendWindow(one, 1);
    const three = createSpace(mainStack());
    appendWindow(three, 2);
    appendWindow(three, 3);
    addFloating(three, 4);
    const spaces = { d1: one, d2: three, d3: createSpace(stack()) };
    const titles = menuEntries([screen("Laptop", [1, 2, 3, 4], 1)], {
      spaces,
    }).flatMap((entry) => (entry.kind === "desktop" ? [entry.title] : []));
    expect(titles).toEqual([
      "Desktop 1 - grid · 1 window",
      "Desktop 2 - main-stack · 3 windows",
      "Desktop 3",
      "Desktop 4",
    ]);
  });

  it("gives desktops after 9 no shortcut", () => {
    const [, entry] = menuEntries([screen("Laptop", [10], 10)]);
    expect(entry).toEqual({
      kind: "desktop",
      ref: "d10",
      name: "Desktop 10",
      title: "Desktop 10",
      isShowing: true,
      isFocused: false,
    });
  });
});

describe("menuEntries' windows", () => {
  const apps = new Map<number, WindowInfo>([
    [1, { bundleID: "a", appName: "Firefox", title: "GitHub" }],
    [2, { bundleID: "b", appName: "kitty", title: "kitty" }],
    [3, { bundleID: "c", appName: "Notes", title: "" }],
    [4, { bundleID: "d", appName: "Mail", title: "x".repeat(60) }],
  ]);
  const describeWindow = (id: number) => apps.get(id) ?? null;

  function windowsOf(space: ReturnType<typeof createSpace>) {
    const [, entry] = menuEntries([screen("Laptop", [1], 1)], {
      spaces: { d1: space },
      describe: describeWindow,
    });
    return entry.kind === "desktop" ? entry.windows : undefined;
  }

  it("lists tiled windows in layout order, then floating ones", () => {
    const space = createSpace(grid());
    appendWindow(space, 2);
    addFloating(space, 3);
    appendWindow(space, 1);
    expect(windowsOf(space)?.map(({ id }) => id)).toEqual([2, 1, 3]);
  });

  it("labels a window with its app and title, unless the title adds nothing", () => {
    const space = createSpace(grid());
    for (const id of [1, 2, 3, 5]) appendWindow(space, id);
    expect(windowsOf(space)?.map(({ label }) => label)).toEqual([
      "Firefox - GitHub",
      "kitty",
      "Notes",
      "Unknown window",
    ]);
  });

  it("says why a window is hidden", () => {
    const space = createSpace(grid());
    appendWindow(space, 1);
    setHidden(space, 1, "minimized");
    expect(windowsOf(space)?.[0]?.label).toBe("Firefox - GitHub (minimized)");
  });

  it("cuts long labels short, with the whole label as a tooltip", () => {
    const space = createSpace(grid());
    appendWindow(space, 4);
    const [item] = windowsOf(space) ?? [];
    const whole = `Mail - ${"x".repeat(60)}`;
    expect(item.label).toHaveLength(MAX_WINDOW_LABEL);
    expect(item.label.endsWith("…")).toBe(true);
    expect(item.tooltip).toBe(whole);
  });

  it("gives an empty desktop no windows", () => {
    expect(windowsOf(createSpace(grid()))).toBeUndefined();
  });
});
