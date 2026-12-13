// The manager on the virtual backend. manager.test.ts covers it on the fake
// native one.

import { beforeEach, describe, expect, it } from "vitest";

import { virtualScreens } from "../config/backend";
import { defineConfig, grid, mainStack, space, stack } from "../config/helpers";
import { resolveDesktops } from "../config/profiles";
import { FrameApplier } from "./applier";
import { FakeBackend } from "./fake-backend";
import { FakeDriver, type FakeWindow } from "./fake-driver";
import { Manager } from "./manager";
import { isParked } from "./parking";
import type { Rect } from "./types";
import { type RealScreen, VirtualSpaces } from "./virtual-spaces";

const config = defineConfig({
  gaps: { inner: 0 },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  floatByDefault: [{ app: "floaty" }],
  displays: { laptop: { uuid: "LAPTOP" }, wide: { uuid: "WIDE" } },
  profiles: [
    {
      name: "laptop-only",
      screens: {
        laptop: {
          spaces: [
            space(stack()),
            space(grid(), [{ app: "claimed" }]),
            space(mainStack()),
          ],
        },
      },
    },
    {
      name: "both",
      screens: {
        laptop: { spaces: [space(grid()), space(grid())] },
        wide: { spaces: [space(grid()), space(grid())] },
      },
    },
  ],
});

const LAPTOP: RealScreen = {
  uuid: "LAPTOP",
  name: "Laptop",
  frame: { x: 0, y: 0, w: 1200, h: 800 },
  fullFrame: { x: 0, y: 0, w: 1200, h: 800 },
};
const WIDE: RealScreen = {
  uuid: "WIDE",
  name: "Wide",
  frame: { x: 1200, y: 0, w: 2000, h: 800 },
  fullFrame: { x: 1200, y: 0, w: 2000, h: 800 },
};

const ON_LAPTOP: Rect = { x: 100, y: 100, w: 400, h: 300 };
const ON_WIDE: Rect = { x: 1300, y: 100, w: 400, h: 300 };

let driver: FakeDriver;
let backend: VirtualSpaces;
let manager: Manager;
let connected: RealScreen[];
let passes: (() => void)[];
let delayed: (() => void)[];
let time: number;

function start(screens: RealScreen[]): void {
  driver = new FakeDriver();
  connected = screens;
  passes = [];
  delayed = [];
  time = 0;
  backend = new VirtualSpaces({
    driver,
    screens: () => connected,
    counts: (uuids) => virtualScreens(config, uuids),
    onSwitch: (ref) => {
      manager.switched(ref);
    },
  });
  manager = new Manager({
    driver,
    applier: new FrameApplier(
      driver,
      () => time,
      (_, callback) => {
        callback();
      },
    ),
    backend,
    parking: backend,
    config,
    resolve: (all) => resolveDesktops(config, all),
    layoutCycle: ["main-stack", "grid", "stack"],
    windows: () => driver.ids(),
    focusOrder: () => [],
    createDesktops: () => Promise.resolve(),
    schedule: (pass) => passes.push(pass),
    delay: (_, callback) => delayed.push(callback),
    now: () => time,
    log: () => undefined,
    alert: () => undefined,
    changed: () => undefined,
  });
  manager.start();
  runPasses();
}

function runPasses(): void {
  while (passes.length > 0) for (const pass of passes.splice(0)) pass();
}

/** Lets the manager hear about moves that have finished. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  runPasses();
}

/** Opens a window where `window` says, and reports it. */
function open(id: number, window: Partial<FakeWindow> = {}): void {
  driver.add(id, { frame: ON_LAPTOP, ...window });
  manager.addWindow(id);
  runPasses();
}

/** Focuses a window, as the user would. */
function focus(id: number): void {
  driver.focusedId = id;
  manager.focusWindow(id);
  runPasses();
}

/** Runs a command, as its hotkey would. */
async function run(command: Parameters<Manager["run"]>[0]): Promise<void> {
  manager.run(command);
  runPasses();
  await settle();
}

function listed(ref: string): number[] {
  return manager.state.spaces[ref].windows.map(({ windowId }) => windowId);
}

function parked(id: number): boolean {
  const frame = driver.getFrame(id);
  if (!frame) throw new Error(`No window ${String(id)}`);
  return isParked(
    frame,
    connected.map(({ fullFrame }) => fullFrame),
  );
}

const showing = () => backend.screens().map((screen) => screen.showing);
const focusCalls = () =>
  driver.calls.filter(({ method }) => method === "focus").map(({ id }) => id);

describe("on one display", () => {
  beforeEach(() => {
    start([LAPTOP]);
    open(1);
    open(2);
    open(3, { appName: "floaty", bundleID: "floaty" });
    open(4);
    driver.update(4, { hidden: "minimized" });
    manager.updateHidden(4);
    runPasses();
  });

  describe("switching", () => {
    it("parks the windows of the space it hides, and leaves their places in it", async () => {
      await run("go-to-space-2");
      expect(showing()).toEqual(["LAPTOP:2"]);
      expect([1, 2, 3].map(parked)).toEqual([true, true, true]);
      expect(listed("LAPTOP:1")).toEqual([1, 2, 4]);
      expect(manager.state.spaces["LAPTOP:1"].floating).toEqual([
        { windowId: 3 },
      ]);
    });

    it("leaves a minimized window minimized, and on its space", async () => {
      await run("go-to-space-2");
      expect(driver.snapshot(4)?.hidden).toBe("minimized");
      expect(backend.desktopsOfWindow(4)).toEqual(["LAPTOP:1"]);
    });

    it("doesn't lay out a hidden space", async () => {
      await run("go-to-space-2");
      driver.calls = [];
      manager.relayout();
      runPasses();
      expect(driver.calls).toEqual([]);
    });

    it("ignores the moves that parking makes", async () => {
      await run("go-to-space-2");
      driver.calls = [];
      for (const id of [1, 2, 3]) manager.handleMoved(id);
      runPasses();
      expect(driver.calls).toEqual([]);
    });

    it("lays the windows out again when their space comes back", async () => {
      const before = [1, 2, 3].map((id) => driver.getFrame(id));
      await run("go-to-space-2");
      await run("go-to-space-1");
      expect([1, 2, 3].map((id) => driver.getFrame(id))).toEqual(before);
      expect([1, 2, 3].map(parked)).toEqual([false, false, false]);
    });

    it("goes to a space by number, and ignores one that doesn't exist", async () => {
      await run("go-to-space-3");
      expect(showing()).toEqual(["LAPTOP:3"]);
      await run("go-to-space-4");
      expect(showing()).toEqual(["LAPTOP:3"]);
    });

    it("forgets the closed windows of a hidden space", async () => {
      await run("go-to-space-2");
      driver.remove(2);
      manager.relayout();
      runPasses();
      expect(listed("LAPTOP:1")).toEqual([1, 4]);
    });
  });

  describe("focus after switching", () => {
    it("goes to the space's most recently focused window", async () => {
      focus(2);
      await run("go-to-space-2");
      driver.calls = [];
      await run("go-to-space-1");
      expect(focusCalls()).toEqual([2]);
    });

    it("can go to a floating window", async () => {
      focus(3);
      await run("go-to-space-2");
      driver.calls = [];
      await run("go-to-space-1");
      expect(focusCalls()).toEqual([3]);
    });

    it("stays put on an empty space, where commands act", async () => {
      focus(1);
      driver.calls = [];
      await run("go-to-space-3");
      expect(focusCalls()).toEqual([]);
      expect(driver.calls).toContainEqual({ method: "focusDesktop", id: 0 });
      expect(manager.focusedSpace()).toBe("LAPTOP:3");
      await run("layout-next");
      expect(manager.state.spaces["LAPTOP:3"].layout).not.toBe("main-stack");
      expect(manager.state.spaces["LAPTOP:1"].layout).toBe("stack");
    });

    it("doesn't move a window that's out of sight to another space", async () => {
      focus(1);
      await run("go-to-space-3");
      await run("move-to-space-2");
      expect(listed("LAPTOP:1")).toContain(1);
      expect(listed("LAPTOP:2")).toEqual([]);
    });
  });

  describe("focusing a parked window", () => {
    it("shows its space, and focuses it there, as ⌘-Tab or the Dock would", async () => {
      focus(2);
      await run("go-to-space-2");
      time += 1000;
      driver.calls = [];
      focus(1);
      expect(showing()).toEqual(["LAPTOP:1"]);
      expect(parked(1)).toBe(false);
      expect(focusCalls()).toEqual([1]);
    });

    it("doesn't switch back for a focus that comes just after a switch", async () => {
      await run("go-to-space-2");
      focus(1);
      expect(showing()).toEqual(["LAPTOP:2"]);
    });
  });

  describe("showWindow", () => {
    it("switches to the window's space and focuses it", async () => {
      await run("go-to-space-2");
      driver.calls = [];
      manager.showWindow(2);
      runPasses();
      for (const callback of delayed.splice(0)) callback();
      expect(showing()).toEqual(["LAPTOP:1"]);
      expect(focusCalls().at(-1)).toBe(2);
    });
  });

  describe("moving windows", () => {
    it("parks a window moved to a hidden space, and focuses another", async () => {
      focus(1);
      await run("move-to-space-2");
      expect(listed("LAPTOP:2")).toEqual([1]);
      expect(parked(1)).toBe(true);
      expect(focusCalls().at(-1)).toBe(2);
      await run("go-to-space-2");
      expect(parked(1)).toBe(false);
    });

    it("parks a new window that a hidden space claims", async () => {
      open(5, { appName: "claimed", bundleID: "claimed" });
      await settle();
      expect(listed("LAPTOP:2")).toEqual([5]);
      expect(parked(5)).toBe(true);
    });
  });

  describe("a window shown while its space is hidden", () => {
    beforeEach(async () => {
      await run("go-to-space-2");
      time += 1000;
      // Unminimized from the Dock, say, where it was minimized.
      driver.update(4, { hidden: undefined });
    });

    it("is parked again, if it isn't focused", async () => {
      manager.updateHidden(4);
      runPasses();
      await settle();
      expect(parked(4)).toBe(true);
      expect(listed("LAPTOP:1")).toEqual([1, 2, 4]);
      expect(showing()).toEqual(["LAPTOP:2"]);
    });

    it("shows its space, if it's focused", () => {
      driver.focusedId = 4;
      manager.updateHidden(4);
      runPasses();
      expect(showing()).toEqual(["LAPTOP:1"]);
      expect(parked(4)).toBe(false);
    });
  });

  describe("restore-all", () => {
    it("shows every window on the showing space", async () => {
      focus(1);
      await run("move-to-space-2");
      await run("go-to-space-3");
      await run("restore-all");
      expect([1, 2, 3].map(parked)).toEqual([false, false, false]);
      expect(listed("LAPTOP:3")).toEqual(expect.arrayContaining([1, 2, 4]));
      expect(manager.state.spaces["LAPTOP:3"].floating).toEqual([
        { windowId: 3 },
      ]);
      expect(listed("LAPTOP:1")).toEqual([]);
      expect(listed("LAPTOP:2")).toEqual([]);
    });
  });
});

describe("a window that won't park", () => {
  beforeEach(() => {
    start([LAPTOP]);
    open(1, { immovable: true });
    open(2);
  });

  it("keeps its place, minimized, while its space is hidden", async () => {
    await run("go-to-space-2");
    expect(driver.snapshot(1)?.hidden).toBe("minimized");
    // As the window filter would report.
    manager.updateHidden(1);
    runPasses();
    expect(manager.state.spaces["LAPTOP:1"].windows).toEqual([
      { windowId: 1 },
      { windowId: 2 },
    ]);
  });

  it("is unminimized and laid out when its space is shown", async () => {
    await run("go-to-space-2");
    manager.updateHidden(1);
    await run("go-to-space-1");
    manager.updateHidden(1);
    runPasses();
    expect(driver.snapshot(1)?.hidden).toBeUndefined();
    expect(manager.state.spaces["LAPTOP:1"].windows).toEqual([
      { windowId: 1 },
      { windowId: 2 },
    ]);
  });
});

describe("on two displays", () => {
  beforeEach(() => {
    start([LAPTOP, WIDE]);
    open(1);
    open(2, { frame: ON_WIDE });
  });

  it("numbers spaces across displays", async () => {
    await run("go-to-space-4");
    expect(showing()).toEqual(["LAPTOP:1", "WIDE:2"]);
    expect(parked(2)).toBe(true);
    expect(parked(1)).toBe(false);
  });

  it("moves a window to the showing space of the other display", async () => {
    focus(1);
    await run("move-to-space-3");
    expect(listed("WIDE:1")).toEqual([2, 1]);
    const frame = driver.getFrame(1);
    expect(frame && frame.x >= WIDE.frame.x).toBe(true);
  });

  it("parks a window moved to a hidden space of the other display", async () => {
    focus(1);
    await run("move-to-space-4");
    expect(listed("WIDE:2")).toEqual([1]);
    expect(parked(1)).toBe(true);
    await run("go-to-space-4");
    expect(parked(1)).toBe(false);
    const frame = driver.getFrame(1);
    expect(frame && frame.x >= WIDE.frame.x).toBe(true);
  });

  it("leaves focus on the other display when switching to an empty space", async () => {
    focus(1);
    driver.calls = [];
    await run("go-to-space-4");
    expect(driver.calls.map(({ method }) => method)).not.toContain(
      "focusDesktop",
    );
  });

  it("acts on the space just switched to, with nothing focused", async () => {
    driver.focusedId = 0; // Finder's desktop
    await run("go-to-space-4");
    expect(manager.focusedSpace()).toBe("WIDE:2");
  });

  it("acts on the focused window's space, on whichever display", async () => {
    focus(1);
    await run("go-to-space-4");
    expect(manager.focusedSpace()).toBe("LAPTOP:1");
  });
});

describe("when displays change", () => {
  beforeEach(async () => {
    start([LAPTOP, WIDE]);
    open(1);
    open(2, { frame: ON_WIDE });
    focus(2);
    await run("move-to-space-4");
  });

  async function changeDisplays(screens: RealScreen[]): Promise<void> {
    connected = screens;
    manager.updateDisplays();
    for (const callback of delayed.splice(0)) callback();
    await settle();
  }

  it("shows windows parked on a display that's gone, and parks them again when it's back", async () => {
    expect(parked(2)).toBe(true);
    await changeDisplays([LAPTOP]);
    expect(parked(2)).toBe(false);
    expect(manager.state.spaces["LAPTOP:1"].windows).toContainEqual({
      windowId: 2,
    });
    await changeDisplays([LAPTOP, WIDE]);
    expect(parked(2)).toBe(true);
    expect(listed("WIDE:2")).toEqual([2]);
  });
});

describe("starting on the native backend", () => {
  it("shows windows that the virtual one left parked", () => {
    driver = new FakeDriver();
    const fake = new FakeBackend();
    fake.addScreen("LAPTOP", ["d1"], { frame: LAPTOP.frame });
    driver.add(1, { frame: { x: 1199, y: 799, w: 400, h: 300 } });
    fake.putWindow(1, "d1");
    const logs: string[] = [];
    manager = new Manager({
      driver,
      applier: new FrameApplier(
        driver,
        () => 0,
        (_, callback) => {
          callback();
        },
      ),
      backend: fake,
      config,
      resolve: (all) => resolveDesktops(config, all),
      layoutCycle: ["grid"],
      windows: () => driver.ids(),
      focusOrder: () => [],
      createDesktops: () => Promise.resolve(),
      schedule: () => undefined,
      delay: () => undefined,
      now: () => 0,
      log: (message) => logs.push(message),
      alert: () => undefined,
      changed: () => undefined,
    });
    manager.start();
    expect(driver.getFrame(1)).toEqual({ x: 800, y: 500, w: 400, h: 300 });
    expect(logs).toEqual(["showed a window that was parked"]);
  });
});
