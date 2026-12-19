import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineConfig, grid, mainStack, space, stack } from "../config/helpers";
import { resolveDesktops } from "../config/profiles";
import { FrameApplier } from "./applier";
import { FakeBackend } from "./fake-backend";
import { FakeDriver, type FakeWindow } from "./fake-driver";
import { Manager, type ManagerOptions } from "./manager";
import type { SpaceState } from "./space";
import { checkStateInvariants, type TwmState } from "./state";
import type { Command, Rect } from "./types";

const config = defineConfig({
  // Expected frames are worked out with these, so they don't follow the defaults
  gaps: { inner: 0 },
  padding: { top: 0, right: 0, bottom: 0, left: 0 },
  stack: { peek: 32 },
  floatByDefault: [
    { app: "floaty" },
    { app: "elsewhere", title: "Floating" },
    { app: "wide", title: "Floating" },
  ],
  displays: { laptop: { uuid: "LAPTOP" }, wide: { uuid: "WIDE" } },
  profiles: [
    {
      name: "laptop-only",
      screens: {
        laptop: {
          spaces: [
            space(stack(), [{ app: "elsewhere" }]),
            space(grid({ columns: 3 }), [{ app: "first" }, { app: "second" }]),
            space(stack()),
            space(mainStack()),
          ],
        },
      },
    },
    {
      name: "wide",
      screens: {
        laptop: { spaces: [space(grid())] },
        wide: {
          spaces: [
            space(grid(), [{ app: "wide" }]),
            space(grid(), [{ app: "hidden" }]),
          ],
        },
      },
    },
  ],
});

const DESKTOPS = ["d0", "d1", "d2", "d3"];

let driver: FakeDriver;
let manager: Manager;
/** Passes scheduled but not run yet. */
let passes: (() => void)[];
let backend: FakeBackend;
/** The desktop that's showing and focused, where windows open. */
let home: string;
let time: number;
/** Calls the manager has delayed. */
let delayed: (() => void)[];
let logs: string[];
let alerts: string[];
/** The state as of each time it was reported to have changed. */
let reported: string[];
/** Every window, least recently focused first. */
let focusOrder: number[];
let fitDesktops: () => Promise<void>;
/** Open windows that the window filter has lost. */
let lost: Set<number>;

/** Shows the desktop at `desktopIndex`. 1 has its windows side by side. */
function start(desktopIndex: number): void {
  driver = new FakeDriver();
  backend = new FakeBackend();
  home = DESKTOPS[desktopIndex];
  backend.addScreen("LAPTOP", [...DESKTOPS], {
    frame: { x: 0, y: 0, w: 1200, h: 800 },
    showing: home,
  });
  backend.focusedRef = home;
  time = 0;
  logs = [];
  alerts = [];
  reported = [];
  focusOrder = [];
  fitDesktops = () => Promise.resolve();
  lost = new Set();
  createManager();
}

function createManager(options: Partial<ManagerOptions> = {}): void {
  passes = [];
  delayed = [];
  manager = new Manager({
    driver,
    applier: new FrameApplier(
      driver,
      () => time,
      (_, callback) => {
        callback();
      },
    ),
    config,
    backend,
    resolve: (screens) => resolveDesktops(config, screens),
    layoutCycle: ["main-stack", "grid", "stack"],
    windows: () => driver.ids().filter((id) => !lost.has(id)),
    focusOrder: () => focusOrder,
    fitDesktops: () => fitDesktops(),
    schedule: (pass) => passes.push(pass),
    delay: (_, callback) => delayed.push(callback),
    now: () => time,
    log: (message) => logs.push(message),
    alert: (message) => alerts.push(message),
    changed: () => reported.push(JSON.stringify(manager.state)),
    ...options,
  });
}

/** Opens a window on a desktop, without reporting it. */
function open(id: number, win: Partial<FakeWindow> = {}, ref = home): void {
  driver.add(id, win);
  backend.putWindow(id, ref);
}

/** Switches a screen to a desktop, or to a fullscreen app. */
function show(ref: string | null, uuid = "LAPTOP"): void {
  const screen = backend.connected.find((other) => other.uuid === uuid);
  if (!screen) throw new Error(`No screen ${uuid}`);
  screen.showing = ref;
}

function runPasses(): void {
  for (const pass of passes.splice(0)) pass();
}

/** Runs the calls delayed so far, but not any that those delay in turn. */
function wait(): void {
  for (const callback of delayed.splice(0)) callback();
}

/** Lets the manager hear about promises that have settled. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** Reports that displays have changed, waits until they settle, and any pass. */
async function changeDisplays(): Promise<void> {
  manager.updateDisplays();
  wait();
  await flush();
  runPasses();
}

function spaceAt(ref: string): SpaceState {
  return manager.state.spaces[ref];
}

function listed(ref = home): number[] {
  return spaceAt(ref).windows.map(({ windowId }) => windowId);
}

function floating(ref = home): number[] {
  return spaceAt(ref).floating.map(({ windowId }) => windowId);
}

beforeEach(() => {
  start(1);
});

describe("addWindow", () => {
  it("appends unclaimed windows if none has been focused", () => {
    open(1);
    open(2);
    manager.addWindow(1);
    manager.addWindow(2);
    expect(listed()).toEqual([1, 2]);
  });

  it("puts unclaimed windows after the most recently focused one", () => {
    for (const id of [1, 2, 3]) {
      open(id);
      manager.addWindow(id);
    }
    manager.focusWindow(1);
    open(4);
    manager.addWindow(4);
    expect(listed()).toEqual([1, 4, 2, 3]);
  });

  it("puts a window that's focused before it's added after the one before", () => {
    for (const id of [1, 2, 3]) {
      open(id);
      manager.addWindow(id);
    }
    manager.focusWindow(2);
    open(4);
    manager.focusWindow(4);
    manager.addWindow(4);
    expect(listed()).toEqual([1, 2, 4, 3]);
  });

  it("places claimed windows by rank", () => {
    open(1);
    open(2, { bundleID: "second" });
    open(3, { bundleID: "first" });
    for (const id of [1, 2, 3]) manager.addWindow(id);
    expect(listed()).toEqual([3, 2, 1]);
  });

  it("floats windows matching floatByDefault, and ones that aren't standard or resizable", () => {
    open(1, { bundleID: "floaty" });
    open(2, { isStandard: false });
    open(3, { bundleID: "first", isStandard: false });
    open(4, { isResizable: false });
    open(5, { bundleID: "first", isResizable: false });
    for (const id of [1, 2, 3, 4, 5]) manager.addWindow(id);
    runPasses();
    expect(listed()).toEqual([]);
    expect(floating()).toEqual([1, 2, 3, 4, 5]);
    expect(driver.calls).toEqual([]);
  });

  it("waits until a hidden window is shown", () => {
    open(1, { hidden: "minimized" });
    manager.addWindow(1);
    runPasses();
    expect(listed()).toEqual([]);

    driver.update(1, { hidden: undefined });
    manager.updateHidden(1);
    runPasses();
    expect(listed()).toEqual([1]);
  });

  it("ignores windows it can't find or already has", () => {
    open(1);
    open(2, { isStandard: false });
    for (const id of [1, 1, 2, 2, 9]) manager.addWindow(id);
    expect(listed()).toEqual([1]);
    expect(floating()).toEqual([2]);
    expect(checkStateInvariants(manager.state)).toEqual([]);
  });
});

describe("addWindow off the showing space", () => {
  it("adds a window to the space it's on", () => {
    open(1, {}, "d0");
    manager.addWindow(1);
    expect(listed("d0")).toEqual([1]);
    expect(listed()).toEqual([]);
  });

  it.each([
    ["no desktop", []],
    ["several desktops", ["d0", home]],
    ["a desktop that isn't known yet", ["d9"]],
  ])("does nothing on %s", (_, refs) => {
    driver.add(1);
    backend.putWindow(1, ...refs);
    manager.addWindow(1);
    expect(checkStateInvariants(manager.state)).toEqual([]);
    expect(DESKTOPS.flatMap((ref) => listed(ref))).toEqual([]);
  });
});

describe("with three windows", () => {
  const full = { x: 0, y: 0, w: 1200, h: 800 };

  beforeEach(() => {
    for (const id of [1, 2, 3]) {
      open(id);
      manager.addWindow(id);
    }
    runPasses();
  });

  describe("removeWindow", () => {
    it("removes a closed window and lays out the rest", () => {
      manager.focusWindow(1);
      driver.remove(1);
      driver.remove(2);
      manager.removeWindow(1);
      manager.removeWindow(2);
      // `windowRejected` follows `windowDestroyed`.
      manager.removeWindow(2);
      runPasses();
      expect(listed()).toEqual([3]);
      expect(driver.getFrame(3)).toEqual(full);
      expect(checkStateInvariants(manager.state)).toEqual([]);
    });

    it("forgets where the window was put", () => {
      manager.removeWindow(3);
      driver.update(3, { frame: full });
      manager.addWindow(3);
      runPasses();
      expect(driver.getFrame(3)).toEqual({ ...full, x: 800, w: 400 });
    });
  });

  describe("updateHidden", () => {
    it.each(["minimized", "fullscreen", "app-hidden"] as const)(
      "keeps a window's place while it's %s",
      (hidden) => {
        driver.update(2, { hidden });
        manager.updateHidden(2);
        runPasses();
        expect(listed()).toEqual([1, 2, 3]);
        expect(driver.getFrame(1)).toEqual({ ...full, w: 600 });

        driver.update(2, { hidden: undefined });
        manager.updateHidden(2);
        runPasses();
        expect(driver.getFrame(2)).toEqual({ ...full, x: 400, w: 400 });
      },
    );

    it("keeps a window's place through native fullscreen", () => {
      // It gets a space of its own, before and after it reads as fullscreen.
      backend.putWindow(2);
      manager.relayout();
      runPasses();
      driver.update(2, { hidden: "fullscreen" });
      manager.updateHidden(2);
      runPasses();
      expect(listed()).toEqual([1, 2, 3]);

      driver.update(2, { hidden: undefined });
      manager.updateHidden(2);
      runPasses();
      backend.putWindow(2, home);
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([1, 2, 3]);
      expect(spaceAt(home).windows[1].hidden).toBeUndefined();
    });

    it("adds a window that's shown on the space", () => {
      open(4);
      manager.updateHidden(4);
      runPasses();
      expect(listed()).toEqual([1, 2, 3, 4]);
    });

    it("ignores a window that has closed", () => {
      driver.remove(2);
      manager.updateHidden(2);
      manager.updateHidden(9);
      expect(listed()).toEqual([1, 2, 3]);
    });
  });

  describe("a pass", () => {
    it("transfers a window that went to another desktop, and back", () => {
      backend.putWindow(1, "d0");
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([2, 3]);
      expect(driver.getFrame(2)).toEqual({ ...full, w: 600 });

      backend.putWindow(1, home);
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([2, 3, 1]);
      expect(driver.getFrame(1)).toEqual({ ...full, x: 800, w: 400 });
      expect(passes).toEqual([]);
    });

    it("updates the list while the space isn't showing", () => {
      show("d0");
      backend.putWindow(1, "d0");
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([2, 3]);
    });

    it("adds a window that had no space when it opened", () => {
      open(4);
      backend.putWindow(4);
      manager.addWindow(4);
      expect(listed()).toEqual([1, 2, 3]);

      backend.putWindow(4, home);
      runPasses();
      expect(listed()).toEqual([1, 2, 3, 4]);
    });

    it("leaves windows on other desktops alone", () => {
      open(4);
      backend.putWindow(4, "d0");
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([1, 2, 3]);
    });

    it("neither adds nor removes hidden windows", () => {
      driver.update(1, { hidden: "minimized" });
      backend.putWindow(1, "d0");
      open(4, { hidden: "app-hidden" });
      manager.relayout();
      runPasses();
      expect(listed()).toEqual([1, 2, 3]);
    });
  });

  describe("handleMoved", () => {
    const tiled = { ...full, w: 400 };
    const moved = { x: 50, y: 60, w: 300, h: 200 };

    /** Moves a window from outside, then reports it and runs any pass. */
    function move(id: number, frame = moved): void {
      driver.update(id, { frame });
      manager.handleMoved(id);
      runPasses();
    }

    it("ignores our own moves", () => {
      manager.handleMoved(1);
      expect(passes).toEqual([]);
    });

    it("snaps a moved window back", () => {
      move(1);
      expect(driver.getFrame(1)).toEqual(tiled);
    });

    it("snaps back just after a pass, too", () => {
      time = 100;
      manager.relayout();
      runPasses();
      move(1);
      expect(driver.getFrame(1)).toEqual(tiled);
    });

    describe("during a drag", () => {
      const from = { x: 200, y: 100 };
      const to = { x: 250, y: 160 };

      /** Waits for the mouse's release to be handled, and runs any pass. */
      function settle(): void {
        wait();
        runPasses();
      }

      it("waits for the end if the mouse pauses on the way", () => {
        manager.mouseDown(from);
        move(1);
        settle();
        expect(driver.getFrame(1)).toEqual(moved);

        // Not reported again, since the window hasn't moved since.
        manager.mouseUp(to);
        runPasses();
        expect(driver.getFrame(1)).toEqual(moved);
        settle();
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("handles a drag without a pause once it's reported", () => {
        manager.mouseDown(from);
        manager.mouseUp(to);
        settle();
        move(1);
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("waits a moment if a move is reported just after the release", () => {
        manager.mouseDown(from);
        manager.mouseUp(to);
        move(1);
        expect(driver.getFrame(1)).toEqual(moved);
        settle();
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("snaps back once, however many pauses there were", () => {
        manager.mouseDown(from);
        move(1);
        move(1, { ...moved, x: 70 });
        move(1, { ...moved, x: 90 });
        driver.calls = [];
        manager.mouseUp(to);
        settle();
        expect(driver.calls).toEqual([
          { method: "setFrame", id: 1, frame: tiled },
        ]);
      });

      it("handles every window that moved", () => {
        manager.mouseDown(from);
        move(1);
        move(2);
        manager.mouseUp(to);
        settle();
        expect(driver.getFrame(1)).toEqual(tiled);
        expect(driver.getFrame(2)).toEqual({ ...tiled, x: 400 });
      });

      it("keeps waiting if the mouse is pressed again straight away", () => {
        manager.mouseDown(from);
        move(1);
        manager.mouseUp(to);
        manager.mouseDown(to);
        settle();
        expect(driver.getFrame(1)).toEqual(moved);

        manager.mouseUp(from);
        settle();
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("waits for the last of several quick clicks", () => {
        manager.mouseDown(from);
        move(1);
        manager.mouseUp(to);
        manager.mouseDown(to);
        manager.mouseUp(to);
        const [first, last] = delayed;
        first();
        runPasses();
        expect(driver.getFrame(1)).toEqual(moved);
        last();
        runPasses();
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("forgets a window that closes", () => {
        manager.mouseDown(from);
        move(1);
        driver.remove(1);
        manager.removeWindow(1);
        runPasses();
        manager.mouseUp(to);
        wait();
        expect(passes).toEqual([]);
      });

      it("ignores a release without a press", () => {
        manager.mouseUp(to);
        move(1);
        expect(driver.getFrame(1)).toEqual(tiled);
      });
    });

    it("snaps back while the space is hidden, too", () => {
      show("d0");
      move(1);
      expect(driver.getFrame(1)).toEqual(tiled);
    });

    it("leaves floating windows", () => {
      open(4, { isStandard: false });
      manager.addWindow(4);
      runPasses();
      move(4);
      expect(driver.getFrame(4)).toEqual(moved);
    });

    it("hides a window that went fullscreen from the layout", () => {
      driver.update(1, { hidden: "fullscreen" });
      move(1);
      expect(driver.getFrame(1)).toEqual(moved);
      expect(driver.getFrame(2)).toEqual({ ...full, w: 600 });
    });

    it("transfers a window moved to another desktop, and back", () => {
      backend.putWindow(1, "d0");
      move(1);
      expect(listed()).toEqual([2, 3]);
      expect(driver.getFrame(1)).toEqual(full);

      backend.putWindow(1, home);
      move(1);
      expect(listed()).toEqual([2, 3, 1]);
    });

    it("leaves a window on its way to or from fullscreen", () => {
      backend.putWindow(1);
      move(1);
      expect(driver.getFrame(1)).toEqual(moved);
    });

    it("settles with a window that refuses its frame", () => {
      driver.update(1, { minSize: { w: 500, h: 0 } });
      move(1);
      runPasses(); // The one after its minimum size is found.
      expect(driver.getFrame(1)).toEqual({ ...tiled, w: 500 });
      manager.handleMoved(1);
      expect(passes).toEqual([]);
    });

    describe("with an app that keeps moving its window", () => {
      beforeEach(() => {
        for (time of [0, 1000, 2000]) move(1);
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("gives up after 3 times in 5 seconds", () => {
        time = 3000;
        move(1);
        expect(driver.getFrame(1)).toEqual(moved);
        expect(logs).toHaveLength(1);

        // For good, and without logging it again.
        time = 60_000;
        move(1, { ...moved, x: 70 });
        expect(driver.getFrame(1)).toEqual({ ...moved, x: 70 });
        expect(logs).toHaveLength(1);
      });

      it("tries again when the layout changes", () => {
        time = 3000;
        move(1);
        manager.removeWindow(3);
        driver.remove(3);
        runPasses();
        expect(driver.getFrame(1)).toEqual({ ...full, w: 600 });

        move(1);
        expect(driver.getFrame(1)).toEqual({ ...full, w: 600 });
      });

      it("only counts the last 5 seconds", () => {
        time = 5000;
        move(1);
        expect(driver.getFrame(1)).toEqual(tiled);
      });

      it("counts each window separately", () => {
        time = 3000;
        move(2);
        expect(driver.getFrame(2)).toEqual({ ...tiled, x: 400 });
      });
    });

    describe("after the user drags a window", () => {
      /**
       * Drags with the mouse, leaving a window at `frame`. The move is reported
       * after the release, and then any pass runs.
       */
      function drag(
        id: number,
        from: [x: number, y: number],
        to: [x: number, y: number],
        frame: Rect,
      ): void {
        manager.mouseDown({ x: from[0], y: from[1] });
        manager.mouseUp({ x: to[0], y: to[1] });
        wait();
        move(id, frame);
      }

      // In main-stack, with the side's windows 800 - 32 high.
      const main = { ...full, w: 600 };
      const side = { x: 600, y: 0, w: 600, h: 768 };

      beforeEach(() => {
        restart(3);
      });

      const frames = () => [1, 2, 3].map((id) => driver.getFrame(id));

      /** Manages another desktop, with three windows. */
      function restart(desktopIndex: number): void {
        start(desktopIndex);
        for (const id of [1, 2, 3]) {
          open(id);
          manager.addWindow(id);
        }
        runPasses();
      }

      it.each([
        ["main", 1, { ...full, w: 700 }],
        ["side", 2, { ...side, x: 700, w: 500 }],
      ])("changes main-stack's ratio from the %s area", (_, id, frame) => {
        drag(id, [600, 200], [700, 200], frame);
        expect(frames()).toEqual([
          { ...full, w: 700 },
          { ...side, x: 700, w: 500 },
          { ...side, x: 700, w: 500, y: 32 },
        ]);
      });

      it("resizes after a drag with a pause", () => {
        manager.mouseDown({ x: 600, y: 300 });
        move(1, { ...full, w: 650 });
        driver.update(1, { frame: { ...full, w: 700 } });
        manager.mouseUp({ x: 700, y: 300 });
        wait();
        runPasses();
        expect(driver.getFrame(2)).toEqual({ ...side, x: 700, w: 500 });
      });

      it("leaves a window that's too big for its slot where it's dropped", () => {
        // There isn't room for both, so they overlap.
        for (const id of [1, 2])
          driver.update(id, { minSize: { w: 700, h: 0 } });
        move(1);
        while (passes.length > 0) runPasses();
        expect(driver.getFrame(1)).toEqual({ ...full, w: 700 });
        expect(driver.getFrame(3)?.x).toBe(600);

        drag(1, [700, 300], [750, 300], { ...full, w: 750 });
        while (passes.length > 0) runPasses();
        expect(driver.getFrame(1)).toEqual({ ...full, w: 750 });
        expect(driver.getFrame(3)?.x).toBe(750);
      });

      it("only resizes in the way it can from a corner", () => {
        drag(2, [600, 768], [500, 700], { x: 500, y: 0, w: 700, h: 700 });
        expect(frames()).toEqual([
          { ...full, w: 500 },
          { ...side, x: 500, w: 700 },
          { ...side, x: 500, w: 700, y: 32 },
        ]);
      });

      it("resizes up and down after a flip", () => {
        manager.run("flip-orientation");
        runPasses();
        drag(1, [200, 400], [200, 500], { ...full, h: 500 });
        expect(driver.getFrame(1)).toEqual({ ...full, h: 500 });
        expect(driver.getFrame(2)).toEqual({ x: 0, y: 500, w: 1168, h: 300 });
      });

      it("keeps main-stack's side wide enough for all its windows", () => {
        driver.update(2, { minSize: { w: 300, h: 0 } });
        driver.update(3, { minSize: { w: 400, h: 0 } });
        const widths = () => frames().map((frame) => frame?.w);

        // The first time, it takes another pass to find out.
        drag(1, [600, 200], [1100, 200], { ...full, w: 1100 });
        runPasses();
        expect(widths()).toEqual([800, 400, 400]);
        expect(driver.getFrame(2)?.x).toBe(800);

        driver.calls = [];
        drag(1, [800, 200], [1000, 200], { ...full, w: 1000 });
        expect(widths()).toEqual([800, 400, 400]);
        expect(driver.calls.map(({ id }) => id)).toEqual([1]);

        // It isn't stuck there.
        drag(1, [800, 200], [700, 200], { ...full, w: 700 });
        expect(widths()).toEqual([700, 500, 500]);
      });

      it("snaps back in grid", () => {
        restart(1);
        const before = frames();
        drag(1, [400, 200], [500, 200], { ...full, w: 500 });
        expect(frames()).toEqual(before);
      });

      it("snaps back in stack", () => {
        restart(2);
        const before = frames();
        const frame = before[2];
        if (!frame) throw new Error("No window 3");
        const right = frame.x + frame.w;
        const smaller = { ...frame, w: frame.w - 100 };
        drag(3, [right, 300], [right - 100, 300], smaller);
        expect(frames()).toEqual(before);
      });

      it("snaps back from an edge of the screen", () => {
        const before = frames();
        drag(1, [200, 800], [200, 700], { ...main, h: 700 });
        drag(1, [0, 300], [50, 300], { ...main, x: 50, w: 550 });
        expect(frames()).toEqual(before);
      });

      it("snaps back from a resize without a drag", () => {
        const before = frames();
        move(1, { ...full, w: 700 });
        drag(1, [600, 300], [600, 300], { ...full, w: 700 }); // A click.
        expect(frames()).toEqual(before);
      });

      it("snaps back from a resize too long after a drag", () => {
        const before = frames();
        manager.mouseDown({ x: 600, y: 300 });
        manager.mouseUp({ x: 700, y: 300 });
        wait();
        time = 1000;
        move(1, { ...full, w: 700 });
        expect(frames()).toEqual(before);
      });

      it("forgets a drag when the mouse is pressed again", () => {
        const before = frames();
        manager.mouseDown({ x: 600, y: 300 });
        manager.mouseUp({ x: 700, y: 300 });
        wait();
        drag(1, [200, 300], [200, 300], { ...full, w: 700 });
        expect(frames()).toEqual(before);
      });

      it("resizes however many times in a row", () => {
        for (const w of [650, 700, 750, 800, 850]) {
          drag(1, [w - 50, 300], [w, 300], { ...full, w });
          expect(driver.getFrame(1)).toEqual({ ...full, w });
          expect(driver.getFrame(2)).toEqual({ ...side, x: w, w: 1200 - w });
        }
        expect(logs).toEqual([]);
      });

      it("snaps a moved window back however many times in a row", () => {
        for (let i = 0; i < 5; i++) {
          drag(1, [200, 300], [300, 350], { ...main, x: 100, y: 50 });
          expect(driver.getFrame(1)).toEqual(main);
        }
        expect(logs).toEqual([]);
      });

      it("works on a window that was being left alone", () => {
        for (let i = 0; i < 4; i++) move(1);
        expect(logs).toHaveLength(1);
        // Wherever its app has put it since.
        const left = { x: 700, y: 60, w: 300, h: 200 };
        move(1, left);
        expect(driver.getFrame(1)).toEqual(left);

        drag(1, [800, 100], [810, 110], { ...left, x: 710, y: 70 });
        expect(driver.getFrame(1)).toEqual(main);
        drag(1, [600, 300], [700, 300], { ...full, w: 700 });
        expect(driver.getFrame(2)).toEqual({ ...side, x: 700, w: 500 });
      });

      it("leaves floating windows", () => {
        const before = frames();
        const frame = { x: 100, y: 100, w: 300, h: 200 };
        open(4, { isStandard: false, frame });
        manager.addWindow(4);
        runPasses();
        drag(4, [400, 200], [450, 200], { ...frame, w: 350 });
        expect(driver.getFrame(4)).toEqual({ ...frame, w: 350 });
        expect(frames()).toEqual(before);
      });

      it("doesn't take another window's move just after for a drag", () => {
        drag(1, [600, 300], [700, 300], { ...full, w: 700 });
        const before = frames();
        // Its left edge was near the mouse too.
        move(2, { ...side, x: 650, w: 550 });
        expect(frames()).toEqual(before);
        // It counts towards the limit, so it wasn't taken for one.
        for (let i = 0; i < 3; i++) move(2);
        expect(logs).toHaveLength(1);
      });

      it("still sees a drag after a window it didn't change moves", () => {
        manager.mouseDown({ x: 598, y: 300 });
        manager.mouseUp({ x: 700, y: 300 });
        wait();
        move(3, { ...side, y: 132 });
        move(1, { ...full, w: 700 });
        expect(driver.getFrame(2)).toEqual({ ...side, x: 700, w: 500 });
      });
    });
  });

  it("lays the rest out after one closes while the space is hidden", () => {
    show("d0");
    driver.remove(1);
    manager.removeWindow(1);
    runPasses();
    expect(driver.getFrame(2)).toEqual({ ...full, w: 600 });
  });
});

describe("relayout", () => {
  it("makes one pass, however many times it's called", () => {
    open(1);
    open(2);
    manager.addWindow(1);
    manager.addWindow(2);
    manager.relayout();
    expect(passes).toHaveLength(1);
    expect(driver.calls).toEqual([]);

    runPasses();
    expect(driver.getFrame(1)).toEqual({ x: 0, y: 0, w: 600, h: 800 });
    expect(driver.getFrame(2)).toEqual({ x: 600, y: 0, w: 600, h: 800 });
  });

  it("makes another pass after the last one has run", () => {
    manager.relayout();
    runPasses();
    manager.relayout();
    expect(passes).toHaveLength(1);
  });
});

describe("changed", () => {
  it("is called after each pass, with everything up to date", () => {
    open(1, { bundleID: "elsewhere" });
    manager.addWindow(1);
    expect(reported).toEqual([]);
    runPasses();
    expect(reported).toEqual([JSON.stringify(manager.state)]);
    expect(listed("d0")).toEqual([1]);

    manager.run("layout-next");
    runPasses();
    expect(reported).toHaveLength(2);
    expect(reported[1]).toBe(JSON.stringify(manager.state));
  });

  it("isn't called while displays are changing, but is once they've settled", async () => {
    backend.addScreen("WIDE", ["e0"]);
    manager.relayout();
    runPasses();
    expect(reported).toEqual([]);
    await changeDisplays();
    expect(reported).toEqual([JSON.stringify(manager.state)]);
  });
});

describe("displays", () => {
  it("are the screens as of the last pass", () => {
    show("d2");
    expect(manager.displays()[0]?.showing).toBe(home);
    manager.relayout();
    runPasses();
    expect(manager.displays()[0]?.showing).toBe("d2");
  });
});

describe("focusedSpace", () => {
  it("is the space with keyboard focus", () => {
    expect(manager.focusedSpace()).toBe(home);
  });

  it("is null for a fullscreen app's space", () => {
    backend.focusedRef = null;
    expect(manager.focusedSpace()).toBeNull();
  });
});

describe("activate", () => {
  it("switches to a desktop and lays it out", () => {
    manager.activate("d2");
    expect(backend.activations).toEqual(["d2"]);
    runPasses();
    expect(manager.displays()[0]?.showing).toBe("d2");
  });

  it("does nothing for the showing desktop, or one that's gone", () => {
    manager.activate(home);
    manager.activate("gone");
    expect(backend.activations).toEqual([]);
  });

  it("does nothing while displays are changing", () => {
    manager.freeze();
    manager.activate("d2");
    expect(backend.activations).toEqual([]);
  });
});

describe("showWindow", () => {
  const focusCalls = () =>
    driver.calls.filter(({ method }) => method === "focus").map(({ id }) => id);

  it("focuses a window on the showing desktop", () => {
    open(1);
    manager.addWindow(1);
    runPasses();
    manager.showWindow(1);
    expect(backend.activations).toEqual([]);
    expect(focusCalls()).toEqual([1]);
  });

  it("switches to a window's desktop, then focuses it once it's showing", () => {
    open(1, {}, "d2");
    manager.addWindow(1);
    runPasses();
    manager.showWindow(1);
    expect(backend.activations).toEqual(["d2"]);
    wait();
    expect(focusCalls()).toEqual([]);
    runPasses();
    wait();
    expect(focusCalls()).toEqual([1]);
  });

  it("gives up if the switch never lands", () => {
    open(1, {}, "d2");
    manager.addWindow(1);
    runPasses();
    backend.activate = () => undefined;
    manager.showWindow(1);
    time += 2000;
    runPasses();
    wait();
    expect(focusCalls()).toEqual([]);
    expect(delayed).toEqual([]);
  });

  it("does nothing for a window it doesn't manage", () => {
    manager.showWindow(1);
    expect(backend.activations).toEqual([]);
    expect(focusCalls()).toEqual([]);
  });
});

describe("focusWindow", () => {
  it("brings the window to the front of a stack", () => {
    start(2);
    open(1);
    open(2);
    manager.addWindow(1);
    manager.addWindow(2);
    manager.focusWindow(2);
    runPasses();
    expect(driver.calls.at(-1)).toEqual({ method: "raise", id: 2 });
  });

  it("ignores windows it doesn't manage", () => {
    manager.focusWindow(9);
    expect(spaceAt(home).focusHistory).toEqual([]);
  });
});

describe("run", () => {
  const widths = () => [1, 2, 3].map((id) => driver.getFrame(id)?.w);

  function run(command: Command): void {
    manager.run(command);
    runPasses();
  }

  /** The windows that commands have focused. */
  const focusCalls = () =>
    driver.calls.filter(({ method }) => method === "focus").map(({ id }) => id);

  /** The spaces as they are now, to compare with later. */
  const state = () => JSON.stringify(manager.state);

  beforeEach(() => {
    for (const id of [1, 2, 3]) {
      open(id);
      manager.addWindow(id);
    }
    driver.focusedId = 2;
    runPasses();
  });

  it("cycles layouts both ways", () => {
    run("layout-next");
    expect(spaceAt(home).layout).toBe("stack");
    run("layout-previous");
    run("layout-previous");
    expect(spaceAt(home).layout).toBe("main-stack");
  });

  it("toggles the stack", () => {
    run("stack-toggle");
    expect(spaceAt(home).layout).toBe("stack");
    run("stack-toggle");
    expect(spaceAt(home).layout).toBe("grid");
  });

  it("flips the orientation, and lays the space out", () => {
    run("layout-previous");
    expect(widths()).toEqual([600, 600, 600]);
    run("flip-orientation");
    expect(widths()).toEqual([1200, 1168, 1168]);
  });

  it("shows the new layout or orientation", () => {
    run("stack-toggle");
    run("flip-orientation");
    run("stack-toggle");
    run("layout-previous");
    expect(alerts).toEqual([
      "Stack, horizontal",
      "Stack, vertical",
      "Grid",
      "Main stack, main on the left",
    ]);
  });

  it("flips the main area, and shows where it went", () => {
    run("layout-previous");
    alerts = [];
    run("flip-main");
    expect(spaceAt(home).params["main-stack"]?.mainPosition).toBe("end");
    expect(alerts).toEqual(["Main stack, main on the right"]);
  });

  it("shows nothing if neither changes", () => {
    run("flip-orientation"); // A grid has none.
    run("flip-main");
    run("promote");
    run("main-count-up");
    expect(alerts).toEqual([]);
  });

  it("changes the main count", () => {
    run("layout-previous");
    run("main-count-up");
    expect(spaceAt(home).params["main-stack"]?.mainCount).toBe(2);
    run("main-count-down");
    expect(spaceAt(home).params["main-stack"]?.mainCount).toBe(1);
  });

  it("promotes the focused window", () => {
    run("promote");
    expect(listed()).toEqual([2, 1, 3]);
    expect(driver.getFrame(2)?.x).toBe(0);
  });

  it("grows and shrinks the focused window by 50 points", () => {
    run("layout-previous");
    run("grow");
    expect(driver.getFrame(2)?.w).toBe(650);
    run("shrink");
    run("shrink");
    expect(driver.getFrame(2)?.w).toBe(550);
  });

  it("resets sizes, whichever window is focused", () => {
    run("layout-previous");
    run("grow");
    driver.focusedId = null;
    run("reset-sizes");
    expect(widths()).toEqual([600, 600, 600]);
  });

  it.each([
    "layout-next",
    "layout-previous",
    "stack-toggle",
    "flip-orientation",
    "main-count-down",
    "main-count-up",
    "promote",
    "grow",
    "shrink",
    "reset-sizes",
    "focus-left",
    "swap-left",
    "float-toggle",
    "reset-space",
    "reset-profile",
  ] as const)("does nothing if a fullscreen app is focused (%s)", (command) => {
    // The main count only changes in this layout, which the others allow too.
    run("layout-previous");
    run("main-count-up");
    run("grow"); // So that there are sizes to reset.
    const before = state();
    backend.focusedRef = null;
    manager.run(command);
    expect(state()).toBe(before);
    expect(passes).toEqual([]);
    expect(focusCalls()).toEqual([]);
  });

  describe.each(["promote", "grow", "shrink"] as const)("%s", (command) => {
    beforeEach(() => {
      run("layout-previous"); // To one that can resize.
    });

    it.each([
      ["unmanaged", 9],
      ["missing", null],
    ])("does nothing if the focused window is %s", (_, id) => {
      driver.focusedId = id;
      const before = state();
      run(command);
      expect(state()).toBe(before);
    });

    it("does nothing if the focused window is floating", () => {
      open(4, { bundleID: "floaty" });
      manager.addWindow(4);
      driver.focusedId = 4;
      const before = state();
      run(command);
      expect(state()).toBe(before);
    });
  });

  describe("directional focus", () => {
    it("focuses the neighbor and records it", () => {
      run("focus-right");
      expect(focusCalls()).toEqual([3]);
      expect(spaceAt(home).focusHistory[0]).toBe(3);
    });

    it("does nothing without a neighbor", () => {
      run("focus-up");
      driver.focusedId = 3;
      run("focus-right");
      expect(focusCalls()).toEqual([]);
    });

    it("records nothing if focusing fails", () => {
      driver.remove(3);
      run("focus-right");
      expect(focusCalls()).toEqual([3]);
      expect(spaceAt(home).focusHistory).toEqual([]);
    });

    describe.each([
      ["floating", 4],
      ["unmanaged", 9],
      ["missing", null],
    ])("if the focused window is %s", (_, id) => {
      beforeEach(() => {
        open(4, { bundleID: "floaty" });
        manager.addWindow(4);
        driver.focusedId = id;
      });

      it("focuses the last focused tiled window", () => {
        manager.focusWindow(1);
        manager.focusWindow(3);
        manager.focusWindow(4);
        run("focus-left");
        expect(focusCalls()).toEqual([3]);
      });

      it("skips hidden windows", () => {
        manager.focusWindow(1);
        manager.focusWindow(3);
        driver.update(3, { hidden: "minimized" });
        manager.updateHidden(3);
        run("focus-left");
        expect(focusCalls()).toEqual([1]);
      });

      it("focuses the first window if none has been focused", () => {
        run("focus-right");
        expect(focusCalls()).toEqual([1]);
      });
    });

    it("does nothing with no tiled windows", () => {
      for (const id of [1, 2, 3]) manager.removeWindow(id);
      run("focus-left");
      expect(focusCalls()).toEqual([]);
    });
  });

  describe("quick presses", () => {
    beforeEach(() => {
      driver.focusedId = 1;
    });

    it("go on from the window the last one focused", () => {
      run("focus-right");
      time += 299;
      run("focus-right");
      expect(focusCalls()).toEqual([2, 3]);
    });

    it("apply other commands to that window", () => {
      run("focus-right");
      run("promote");
      expect(listed()).toEqual([2, 1, 3]);
    });

    it("stop counting after 300 ms", () => {
      run("focus-right");
      time += 300;
      run("focus-right");
      expect(focusCalls()).toEqual([2, 2]);
    });

    it("stop counting when another window is focused", () => {
      run("focus-right");
      driver.focusedId = 3;
      manager.focusWindow(3);
      run("focus-left");
      expect(focusCalls()).toEqual([2, 2]);
      expect(spaceAt(home).focusHistory.slice(0, 2)).toEqual([2, 3]);
    });

    it("ignore late events for windows they passed through", () => {
      run("focus-right");
      run("focus-right");
      manager.focusWindow(2);
      expect(spaceAt(home).focusHistory[0]).toBe(3);
      run("focus-left");
      expect(focusCalls()).toEqual([2, 3, 2]);
    });

    it("keep counting after the event for their window", () => {
      run("focus-right");
      manager.focusWindow(2);
      run("focus-right");
      expect(focusCalls()).toEqual([2, 3]);
    });

    it("stop counting when their window closes", () => {
      run("focus-right");
      driver.remove(2);
      manager.removeWindow(2);
      run("focus-right");
      expect(focusCalls()).toEqual([2, 3]);
    });
  });

  describe("swap", () => {
    it("swaps with the neighbor, and leaves focus alone", () => {
      run("swap-right");
      expect(listed()).toEqual([1, 3, 2]);
      expect(driver.getFrame(2)?.x).toBe(800);
      run("swap-left");
      run("swap-left");
      expect(listed()).toEqual([2, 1, 3]);
      expect(focusCalls()).toEqual([]);
    });

    it("does nothing without a neighbor", () => {
      run("swap-up");
      driver.focusedId = 3;
      run("swap-right");
      expect(listed()).toEqual([1, 2, 3]);
    });

    it.each([9, null])("does nothing if %s is focused", (id) => {
      driver.focusedId = id;
      run("swap-right");
      expect(listed()).toEqual([1, 2, 3]);
    });

    it("does nothing if a floating window is focused", () => {
      open(4, { bundleID: "floaty" });
      manager.addWindow(4);
      driver.focusedId = 4;
      run("swap-right");
      expect(listed()).toEqual([1, 2, 3]);
      expect(floating()).toEqual([4]);
    });
  });

  describe("float-toggle", () => {
    const center = { x: 240, y: 160, w: 720, h: 480 };
    const dragged = { x: 10, y: 20, w: 300, h: 200 };

    it("floats a window in the middle, on top, and lays out the rest", () => {
      run("float-toggle");
      expect(listed()).toEqual([1, 3]);
      expect(floating()).toEqual([2]);
      expect(driver.getFrame(2)).toEqual(center);
      expect(driver.calls).toContainEqual({ method: "raise", id: 2 });
      expect(driver.getFrame(3)).toEqual({ x: 600, y: 0, w: 600, h: 800 });
    });

    it("floats a window where it last floated", () => {
      run("float-toggle");
      driver.update(2, { frame: dragged });
      run("float-toggle");
      expect(driver.getFrame(2)).not.toEqual(dragged);
      run("float-toggle");
      expect(driver.getFrame(2)).toEqual(dragged);
    });

    it("doesn't snap back a floating window", () => {
      run("float-toggle");
      time += 5000;
      driver.update(2, { frame: dragged });
      manager.handleMoved(2);
      runPasses();
      expect(driver.getFrame(2)).toEqual(dragged);
    });

    it("unfloats a window into its old place", () => {
      run("float-toggle");
      run("float-toggle");
      expect(listed()).toEqual([1, 2, 3]);
      expect(floating()).toEqual([]);
      expect(checkStateInvariants(manager.state)).toEqual([]);
    });

    it("unfloats a window at the end of a list that has shrunk", () => {
      driver.focusedId = 3;
      run("float-toggle");
      driver.remove(1);
      manager.removeWindow(1);
      run("float-toggle");
      expect(listed()).toEqual([2, 3]);
    });

    it("moves a window that's unfloated into the same slot", () => {
      const slot = driver.getFrame(2);
      // No pass runs in between, so the slot is the last frame requested.
      manager.run("float-toggle");
      manager.run("float-toggle");
      runPasses();
      expect(driver.getFrame(2)).toEqual(slot);
    });

    it("forgets that a window kept moving", () => {
      for (let i = 0; i < 4; i++) {
        driver.update(2, { frame: dragged });
        manager.handleMoved(2);
        runPasses();
      }
      expect(driver.getFrame(2)).toEqual(dragged);
      run("float-toggle");
      run("float-toggle");
      expect(driver.getFrame(2)).toEqual({ x: 400, y: 0, w: 400, h: 800 });
    });

    it("tiles a window that started out floating", () => {
      open(4, { bundleID: "floaty" });
      manager.addWindow(4);
      driver.focusedId = 4;
      run("float-toggle");
      expect(listed()).toEqual([1, 2, 3, 4]);
    });

    it("tiles a window that started out floating after the last tile focused", () => {
      manager.focusWindow(1);
      open(4, { bundleID: "floaty" });
      manager.addWindow(4);
      manager.focusWindow(4);
      driver.focusedId = 4;
      run("float-toggle");
      expect(listed()).toEqual([1, 4, 2, 3]);
    });

    it("puts a window that started out floating where a new one would go", () => {
      start(1);
      open(1, { bundleID: "floaty" });
      open(2, { bundleID: "first", isStandard: false });
      open(3);
      open(4);
      for (const id of [1, 2, 3, 4]) manager.addWindow(id);

      driver.focusedId = 1;
      run("float-toggle");
      expect(listed()).toEqual([3, 4, 1]);

      driver.update(2, { isStandard: true });
      driver.focusedId = 2;
      run("float-toggle");
      expect(listed()).toEqual([2, 3, 4, 1]);
      expect(checkStateInvariants(manager.state)).toEqual([]);

      // Now that it has been tiled, it has a place to return to.
      run("promote");
      expect(listed()).toEqual([3, 2, 4, 1]);
      run("float-toggle");
      run("float-toggle");
      expect(listed()).toEqual([3, 2, 4, 1]);
    });

    it("doesn't tile a dialog, unless it turns out not to be one", () => {
      open(4, { isStandard: false });
      manager.addWindow(4);
      driver.focusedId = 4;
      run("float-toggle");
      expect(floating()).toEqual([4]);

      driver.update(4, { isStandard: true });
      run("float-toggle");
      expect(listed()).toEqual([1, 2, 3, 4]);
    });

    it("doesn't tile a fixed-size window", () => {
      open(4, { isResizable: false });
      manager.addWindow(4);
      driver.focusedId = 4;
      run("float-toggle");
      expect(listed()).toEqual([1, 2, 3]);
      expect(floating()).toEqual([4]);
    });

    it("sets whether an unfloated window is hidden", () => {
      run("float-toggle");
      driver.update(2, { hidden: "minimized" });
      run("float-toggle");
      expect(spaceAt(home).windows[1]).toMatchObject({
        windowId: 2,
        hidden: "minimized",
      });
    });

    it.each([9, null])("does nothing if %s is focused", (id) => {
      open(9);
      backend.putWindow(9, "d0");
      manager.relayout();
      runPasses();
      driver.focusedId = id;
      const before = state();
      run("float-toggle");
      expect(state()).toBe(before);
    });
  });
});

describe("across spaces", () => {
  const RIGHT = { x: 1200, y: 100, w: 1000, h: 600 };
  const dragged = { x: 1300, y: 200, w: 300, h: 200 };

  function pass(): void {
    manager.relayout();
    runPasses();
  }

  /** Opens windows on a desktop, and reports them. */
  function openOn(ref: string, ...ids: number[]): void {
    for (const id of ids) {
      open(id, {}, ref);
      manager.addWindow(id);
    }
  }

  const layouts = () =>
    Object.fromEntries(
      Object.entries(manager.state.spaces).map(([ref, { layout }]) => [
        ref,
        layout,
      ]),
    );

  afterEach(() => {
    expect(checkStateInvariants(manager.state)).toEqual([]);
  });

  describe("on one display", () => {
    beforeEach(() => {
      openOn("d1", 1, 2);
      openOn("d3", 3, 4);
      runPasses();
    });

    it("uses each desktop's own config", () => {
      expect(layouts()).toEqual({
        d0: "stack",
        d1: "grid",
        d2: "stack",
        d3: "main-stack",
      });
      open(5, { bundleID: "elsewhere" }, "d0");
      manager.addWindow(5);
      expect(spaceAt("d0").windows[0].claimId).toBe("laptop-only/laptop/0/0");
    });

    it("lays out hidden desktops after the showing one", () => {
      const moved = () =>
        driver.calls
          .filter(({ method }) => method === "setFrame")
          .map(({ id }) => id);
      expect(moved()).toEqual([1, 2, 3, 4]);
      expect(driver.getFrame(3)).toEqual({ x: 0, y: 0, w: 600, h: 800 });

      openOn("d1", 5);
      openOn("d3", 6);
      driver.calls = [];
      show("d3");
      pass();
      expect(moved().slice(-3)).toEqual([1, 2, 5]);
      driver.calls = [];
      show("d1");
      pass();
      expect(moved()).toEqual([]);
    });

    it("only raises a hidden desktop's windows once it's showing", () => {
      const raised = () =>
        driver.calls
          .filter(({ method }) => method === "raise")
          .map(({ id }) => id);
      openOn("d2", 5, 6);
      runPasses();
      expect(raised()).toEqual([]);
      show("d2");
      pass();
      expect(new Set(raised())).toEqual(new Set([5, 6]));

      driver.calls = [];
      show("d1");
      pass();
      show("d2");
      pass();
      expect(raised()).toEqual([]);
    });

    it("lays out a window it couldn't reach once its desktop is shown", () => {
      driver.remove(4);
      driver.remove(3);
      manager.removeWindow(3);
      runPasses();
      driver.add(4);
      show("d3");
      pass();
      expect(driver.getFrame(4)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    });

    it("runs commands on the desktop that's focused", () => {
      show("d3");
      backend.focusedRef = "d3";
      pass();
      driver.focusedId = 4;
      manager.run("promote");
      manager.run("main-count-up");
      expect(listed("d3")).toEqual([4, 3]);
      expect(listed("d1")).toEqual([1, 2]);
      expect(spaceAt("d3").params["main-stack"]?.mainCount).toBe(2);
    });

    it("keeps each desktop's focus history", () => {
      manager.focusWindow(1);
      manager.focusWindow(3);
      manager.focusWindow(2);
      expect(spaceAt("d1").focusHistory).toEqual([2, 1]);
      expect(spaceAt("d3").focusHistory).toEqual([3]);
    });

    it("creates a space for a new desktop", () => {
      backend.connected[0].desktops.push("new");
      open(5, {}, "new");
      pass();
      expect(layouts().new).toBe("main-stack"); // The default.
      expect(listed("new")).toEqual([5]);
    });

    it("drops a removed desktop's space, and transfers its windows", () => {
      driver.focusedId = 3;
      show("d3");
      backend.focusedRef = "d3";
      pass();
      manager.run("float-toggle");

      backend.connected[0].desktops.pop();
      for (const id of [3, 4]) backend.putWindow(id, "d1");
      show("d1");
      pass();
      expect(Object.keys(manager.state.spaces)).toEqual(["d0", "d1", "d2"]);
      expect(listed("d1")).toEqual([1, 2, 4]);
      expect(floating("d1")).toEqual([3]);
    });

    it("adds a removed desktop's hidden windows again once they're shown", () => {
      driver.update(4, { hidden: "minimized" });
      manager.updateHidden(4);
      backend.connected[0].desktops.pop();
      backend.putWindow(3, "d1");
      backend.putWindow(4, "d0", "d1", "d2");
      pass();
      expect(listed("d1")).toEqual([1, 2, 3]);

      backend.putWindow(4, "d1");
      driver.update(4, { hidden: undefined });
      manager.updateHidden(4);
      runPasses();
      expect(listed("d1")).toEqual([1, 2, 3, 4]);
    });

    it("keeps a removed desktop's space until the mouse is up", () => {
      manager.mouseDown({ x: 0, y: 0 });
      backend.connected[0].desktops.pop();
      for (const id of [3, 4]) backend.putWindow(id, "d1");
      pass();
      expect(listed("d3")).toEqual([3, 4]);

      manager.mouseUp({ x: 0, y: 0 });
      wait();
      runPasses();
      expect(manager.state.spaces).not.toHaveProperty("d3");
      expect(listed("d1")).toEqual([1, 2, 3, 4]);
    });

    it("keeps lists and layouts when desktops are reordered", () => {
      backend.connected[0].desktops = ["d3", "d0", "d1", "d2"];
      pass();
      expect(layouts()).toMatchObject({ d1: "grid", d3: "main-stack" });
      expect(listed("d1")).toEqual([1, 2]);
      expect(listed("d3")).toEqual([3, 4]);

      // New windows follow the claims of its new position, not the old one.
      for (const [id, bundleID] of [
        [5, "elsewhere"],
        [6, "first"],
      ] as const) {
        open(id, { bundleID }, "d3");
        manager.addWindow(id);
      }
      expect(listed("d3")).toEqual([5, 3, 4, 6]);
    });

    describe("a window that goes to another desktop", () => {
      it("goes to the end of its list", () => {
        backend.putWindow(1, "d3");
        pass();
        expect(listed("d1")).toEqual([2]);
        expect(listed("d3")).toEqual([3, 4, 1]);
      });

      it("goes where a claim there says", () => {
        open(5, { bundleID: "first" }, "d3");
        manager.addWindow(5);
        backend.putWindow(5, "d1");
        pass();
        expect(listed("d1")).toEqual([5, 1, 2]);
      });

      it("keeps floating", () => {
        driver.focusedId = 1;
        manager.run("float-toggle");
        runPasses();
        backend.putWindow(1, "d3");
        pass();
        expect(floating("d1")).toEqual([]);
        expect(floating("d3")).toEqual([1]);
      });

      it("is the most recently focused there if it has focus", () => {
        manager.focusWindow(3);
        driver.focusedId = 1;
        backend.putWindow(1, "d3");
        pass();
        expect(spaceAt("d3").focusHistory).toEqual([1, 3]);
      });

      it("is put in place again if it comes straight back", () => {
        backend.putWindow(1, "d3");
        pass();
        backend.putWindow(1, "d1");
        driver.update(1, { frame: dragged });
        pass();
        expect(driver.getFrame(1)).toEqual({ x: 600, y: 0, w: 600, h: 800 });
      });

      it.each([
        ["every desktop", DESKTOPS],
        ["another desktop", ["d3"]],
        ["none", []],
      ])("stays listed if it's hidden, and on %s", (_, refs) => {
        driver.update(1, { hidden: "app-hidden" });
        manager.updateHidden(1);
        backend.putWindow(1, ...refs);
        pass();
        expect(listed("d1")).toEqual([1, 2]);
      });

      it("is transferred when it's shown there", () => {
        driver.update(1, { hidden: "minimized" });
        manager.updateHidden(1);
        backend.putWindow(1, ...DESKTOPS);
        pass();
        backend.putWindow(1, "d3");
        driver.update(1, { hidden: undefined });
        manager.updateHidden(1);
        runPasses();
        expect(listed("d1")).toEqual([2]);
        expect(listed("d3")).toEqual([3, 4, 1]);
        expect(spaceAt("d3").windows[2].hidden).toBeUndefined();
      });
    });

    it("stops managing a window that's assigned to all desktops", () => {
      backend.putWindow(1, ...DESKTOPS);
      pass();
      expect(DESKTOPS.flatMap((ref) => listed(ref))).toEqual([2, 3, 4]);
    });
  });

  describe("on two displays", () => {
    beforeEach(async () => {
      // No profile has both, so they use the default layout, main-stack.
      backend.addScreen("DESK", ["e0", "e1"], { frame: RIGHT });
      await changeDisplays();
      openOn("d1", 1, 2);
      openOn("e0", 3, 4);
      runPasses();
    });

    it("lays out each display's showing desktop in its own rect", () => {
      expect(driver.getFrame(1)).toEqual({ x: 0, y: 0, w: 600, h: 800 });
      expect(driver.getFrame(3)).toEqual({ ...RIGHT, w: 500 });
      expect(driver.getFrame(4)).toEqual({ ...RIGHT, x: 1700, w: 500 });
    });

    it("switches one display's desktop without touching the other", () => {
      openOn("e1", 5);
      runPasses();
      expect(driver.getFrame(5)).toEqual(RIGHT);
      driver.calls = [];
      show("e1", "DESK");
      pass();
      expect(driver.calls.filter(({ id }) => id <= 2)).toEqual([]);
    });

    it("still lays out one display while the other is fullscreen", () => {
      show(null);
      driver.remove(3);
      manager.removeWindow(3);
      runPasses();
      expect(driver.getFrame(4)).toEqual(RIGHT);
    });

    it("runs commands on the focused display", () => {
      backend.focusedRef = "e0";
      driver.focusedId = 3;
      manager.run("grow");
      runPasses();
      expect(driver.getFrame(3)?.w).toBe(550);
      expect(driver.getFrame(1)?.w).toBe(600);

      manager.run("focus-right");
      expect(driver.calls.at(-1)).toEqual({ method: "focus", id: 4 });
      manager.run("float-toggle");
      expect(floating("e0")).toEqual([4]);
      expect(driver.getFrame(4)).toEqual({ x: 1400, y: 220, w: 600, h: 360 });

      time += 300; // So that 4 no longer counts as focused.
      backend.focusedRef = "d1";
      driver.focusedId = 2;
      manager.run("swap-left");
      expect(listed("d1")).toEqual([2, 1]);
    });

    it("follows a display that moves or changes size", () => {
      backend.connected[1].frame = { ...RIGHT, x: -1000 };
      pass();
      expect(driver.getFrame(3)).toEqual({ ...RIGHT, x: -1000, w: 500 });
    });

    it("resizes windows dragged on the second display", () => {
      manager.mouseDown({ x: 1700, y: 300 });
      manager.mouseUp({ x: 1800, y: 300 });
      wait();
      driver.update(3, { frame: { ...RIGHT, w: 600 } });
      manager.handleMoved(3);
      runPasses();
      expect(driver.getFrame(4)).toEqual({ ...RIGHT, x: 1800, w: 400 });
    });

    describe("dragging a window to the other display", () => {
      beforeEach(() => {
        manager.mouseDown({ x: 100, y: 10 });
        driver.update(1, { frame: dragged });
        backend.putWindow(1, "e0");
        manager.handleMoved(1);
        pass();
      });

      it("leaves it under the mouse until it's dropped", () => {
        expect(driver.getFrame(1)).toEqual(dragged);
        expect(listed("d1")).toEqual([1, 2]);

        manager.mouseUp({ x: 1400, y: 210 });
        wait();
        runPasses();
        expect(listed("d1")).toEqual([2]);
        expect(listed("e0")).toEqual([3, 4, 1]);
        expect(driver.getFrame(2)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
        expect(driver.getFrame(1)?.x).toBeGreaterThanOrEqual(RIGHT.x);
        expect(logs).toEqual([]);
      });

      it("snaps it back if it's dragged home again", () => {
        backend.putWindow(1, "d1");
        manager.mouseUp({ x: 150, y: 20 });
        wait();
        runPasses();
        expect(listed("d1")).toEqual([1, 2]);
        expect(driver.getFrame(1)).toEqual({ x: 0, y: 0, w: 600, h: 800 });
      });
    });

    it("transfers a window whose move is never reported", () => {
      manager.mouseDown({ x: 100, y: 10 });
      backend.putWindow(1, "e0");
      pass();
      expect(listed("d1")).toEqual([1, 2]);
      manager.mouseUp({ x: 1400, y: 210 });
      wait();
      runPasses();
      expect(listed("e0")).toEqual([3, 4, 1]);
    });

    it("runs no pass after a click that held nothing up", () => {
      manager.mouseDown({ x: 100, y: 10 });
      pass();
      manager.mouseUp({ x: 100, y: 10 });
      wait();
      expect(passes).toEqual([]);
    });

    it("leaves a floating window where it's dragged, and floating", () => {
      driver.focusedId = 1;
      manager.run("float-toggle");
      runPasses();
      driver.update(1, { frame: dragged });
      backend.putWindow(1, "e0");
      manager.handleMoved(1);
      runPasses();
      expect(floating("e0")).toEqual([1]);
      expect(driver.getFrame(1)).toEqual(dragged);
    });

    describe("past the edge of a display", () => {
      beforeEach(() => {
        driver.focusedId = 2;
        driver.calls = [];
      });

      function run(command: Command): void {
        manager.run(command);
        runPasses();
      }

      async function finish(...ids: number[]): Promise<void> {
        for (const id of ids) backend.finishMove(id);
        await flush();
        runPasses();
      }

      const focusCalls = () =>
        driver.calls
          .filter(({ method }) => method === "focus")
          .map(({ id }) => id);

      it("focuses the nearest window on the next display", () => {
        run("focus-right");
        expect(focusCalls()).toEqual([3]);
        expect(spaceAt("e0").focusHistory[0]).toBe(3);

        backend.focusedRef = "e0";
        driver.focusedId = 4;
        time += 300;
        run("focus-left"); // Its neighbor, 3, comes first.
        driver.focusedId = 3;
        time += 300;
        run("focus-left");
        expect(focusCalls()).toEqual([3, 3, 2]);
      });

      it.each<[string, string | null, Command]>([
        ["there's no display that way", "e0", "focus-up"],
        ["the next display's desktop is empty", "e1", "focus-right"],
        ["the next display is fullscreen", null, "focus-right"],
      ])("focuses nothing if %s", (_, showing, command) => {
        show(showing, "DESK");
        pass();
        run(command);
        expect(focusCalls()).toEqual([]);
      });

      it("swaps with the nearest window there, and keeps focus", async () => {
        run("swap-right");
        expect(backend.moves).toEqual([
          { id: 2, to: "e0" },
          { id: 3, to: "d1" },
        ]);
        expect(listed("d1")).toEqual([1, 3]);
        expect(listed("e0")).toEqual([2, 4]);
        expect(spaceAt("e0").focusHistory[0]).toBe(2);

        // Hammerspoon passes focus to another window on the desktop it leaves.
        driver.focusedId = 1;
        await finish(2, 3);
        expect(focusCalls()).toEqual([2]);
        expect(driver.getFrame(2)).toEqual({ ...RIGHT, w: 500 });
        expect(driver.getFrame(3)).toEqual({ x: 600, y: 0, w: 600, h: 800 });
        expect(checkStateInvariants(manager.state)).toEqual([]);
      });

      it.each<[string, string | null, Command]>([
        ["there's no display that way", "e0", "swap-down"],
        ["the next display's desktop is empty", "e1", "swap-right"],
        ["the next display is fullscreen", null, "swap-right"],
      ])("swaps nothing if %s", (_, showing, command) => {
        show(showing, "DESK");
        pass();
        run(command);
        expect(backend.moves).toEqual([]);
        expect(listed("d1")).toEqual([1, 2]);
      });
    });
  });

  describe("moving the focused window to a space", () => {
    // On the laptop, d0 to d3 are 1 to 4, and on the desk, e0 and e1 are 5 and 6.
    beforeEach(async () => {
      backend.addScreen("DESK", ["e0", "e1"], { frame: RIGHT });
      await changeDisplays();
      openOn("d1", 1, 2, 3);
      openOn("d2", 4, 5);
      openOn("e0", 6);
      for (const id of [3, 2, 1]) manager.focusWindow(id);
      driver.focusedId = 1;
      runPasses();
      driver.calls = [];
    });

    /** Runs a command, and any pass. */
    function run(command: Command): void {
      manager.run(command);
      runPasses();
    }

    /** Lets the manager hear that moves have finished or failed, and any pass. */
    async function settle(): Promise<void> {
      await flush();
      runPasses();
    }

    async function finish(id: number): Promise<void> {
      backend.finishMove(id);
      await settle();
    }

    const focusCalls = () =>
      driver.calls
        .filter(({ method }) => method === "focus")
        .map(({ id }) => id);

    const placed = () =>
      driver.calls
        .filter(({ method }) => method === "setFrame")
        .map(({ id }) => id);

    it("goes to the desktop with that number", async () => {
      run("move-to-space-3");
      expect(backend.moves).toEqual([{ id: 1, to: "d2" }]);
      await finish(1);
      expect(listed("d1")).toEqual([2, 3]);
      expect(listed("d2")).toEqual([4, 5, 1]);
      expect(driver.getFrame(2)).toEqual({ x: 0, y: 0, w: 600, h: 800 });
    });

    it("goes after the most recently focused window there", async () => {
      manager.focusWindow(4);
      run("move-to-space-3");
      await finish(1);
      expect(listed("d2")).toEqual([4, 1, 5]);
    });

    it("keeps several windows in the order they're moved", async () => {
      manager.focusWindow(4);
      run("move-to-space-3");
      await finish(1);
      run("move-to-space-3");
      await finish(2);
      expect(listed("d2")).toEqual([4, 1, 2, 5]);
      expect(spaceAt("d2").focusHistory).toEqual([2, 1, 4]);
    });

    it("ignores claims", async () => {
      open(7, { bundleID: "first" }, "d2");
      manager.addWindow(7);
      show("d2");
      backend.focusedRef = "d2";
      driver.focusedId = 7;
      pass();
      run("move-to-space-2");
      await finish(7);
      expect(listed("d1")).toEqual([1, 7, 2, 3]);
    });

    it("goes by the numbers after a reorder, even before a pass", () => {
      backend.connected[0].desktops = ["d2", "d0", "d1", "d3"];
      run("move-to-space-1");
      expect(backend.moves).toEqual([{ id: 1, to: "d2" }]);
    });

    it.each([
      ["there's no such space", "move-to-space-9"],
      ["it's already there", "move-to-space-2"],
    ] as const)("does nothing if %s", (_, command) => {
      const before = JSON.stringify(manager.state);
      run(command);
      expect(backend.moves).toEqual([]);
      expect(JSON.stringify(manager.state)).toBe(before);
    });

    it.each([9, null, 4])("does nothing if %s is focused", (id) => {
      // 4 is on a hidden desktop.
      driver.focusedId = id;
      run("move-to-space-1");
      expect(backend.moves).toEqual([]);
    });

    it("does nothing with a fullscreen app focused", () => {
      backend.focusedRef = null;
      run("move-to-space-1");
      expect(backend.moves).toEqual([]);
    });

    describe("if that's hidden", () => {
      it("focuses the last focused window on the space it left", async () => {
        run("move-to-space-3");
        expect(focusCalls()).toEqual([2]);
        await finish(1);
        expect(focusCalls()).toEqual([2]);
        expect(spaceAt("d1").focusHistory).toEqual([2, 3]);
      });

      it("focuses nothing if no tiled windows are left", async () => {
        for (const id of [2, 3]) manager.removeWindow(id);
        driver.remove(2);
        driver.remove(3);
        run("move-to-space-6");
        await finish(1);
        expect(focusCalls()).toEqual([]);
        run("promote");
        expect(listed("e1")).toEqual([1]);
      });

      it("moves the next window on a quick second press", async () => {
        run("move-to-space-3");
        run("move-to-space-3");
        await finish(1);
        await finish(2);
        expect(listed("d1")).toEqual([3]);
        expect(listed("d2")).toEqual([4, 5, 1, 2]);
      });
    });

    describe("if that's showing on another display", () => {
      it("keeps focus, and is put in place there", async () => {
        run("move-to-space-5");
        expect(focusCalls()).toEqual([]);
        // Hammerspoon passes focus to another window on the desktop it leaves.
        driver.focusedId = 2;
        manager.focusWindow(2);
        await finish(1);
        expect(focusCalls()).toEqual([1]);
        expect(listed("e0")).toEqual([6, 1]);
        expect(spaceAt("e0").focusHistory).toEqual([1]);
        expect(driver.getFrame(1)).toEqual({ ...RIGHT, x: 1700, w: 500 });
      });

      it("gets focus back if nothing else could take it", async () => {
        run("move-to-space-5");
        driver.focusedId = null;
        await finish(1);
        expect(focusCalls()).toEqual([1]);
      });

      it("gets focus back from Finder's desktop", async () => {
        run("move-to-space-5");
        // Finder's desktop is a window on no desktop.
        driver.focusedId = 0;
        await finish(1);
        expect(focusCalls()).toEqual([1]);
      });

      it("doesn't take focus from a window on another desktop", async () => {
        run("move-to-space-5");
        driver.focusedId = 6;
        await finish(1);
        expect(focusCalls()).toEqual([]);
      });

      it("doesn't take focus from one that a command focused", async () => {
        run("move-to-space-5");
        driver.focusedId = 2;
        run("focus-right");
        expect(focusCalls()).toEqual([3]);
        await finish(1);
        expect(focusCalls()).toEqual([3]);
      });

      it("isn't focused if that has been hidden since", async () => {
        run("move-to-space-5");
        show("e1", "DESK");
        await finish(1);
        expect(focusCalls()).toEqual([]);
      });
    });

    describe("floating", () => {
      const frame = { x: 700, y: 600, w: 400, h: 150 };

      beforeEach(() => {
        run("float-toggle");
        driver.update(1, { frame });
        driver.calls = [];
      });

      it("keeps its place on the same display", async () => {
        run("move-to-space-3");
        await finish(1);
        expect(floating("d1")).toEqual([]);
        expect(floating("d2")).toEqual([1]);
        expect(driver.getFrame(1)).toEqual(frame);
        expect(focusCalls()).toEqual([2]);
      });

      it("keeps its place on another display, but inside it", async () => {
        run("move-to-space-5");
        expect(driver.getFrame(1)).toEqual(frame);
        await finish(1);
        expect(floating("e0")).toEqual([1]);
        // 100 + 600 would put its bottom past the end.
        expect(driver.getFrame(1)).toEqual({ ...frame, x: 1800, y: 550 });
      });
    });

    describe("before it gets there", () => {
      it("stays listed there, but isn't placed", async () => {
        run("move-to-space-5");
        pass();
        expect(listed("e0")).toEqual([6, 1]);
        expect(placed()).not.toContain(1);
        // The others make room for it already.
        expect(driver.getFrame(6)).toEqual({ ...RIGHT, w: 500 });

        await finish(1);
        expect(placed()).toContain(1);
      });

      it("isn't snapped back when macOS moves it", () => {
        run("move-to-space-5");
        driver.update(1, { frame: dragged });
        driver.calls = [];
        manager.handleMoved(1);
        runPasses();
        expect(driver.calls).toEqual([]);
      });

      it("goes back where it is if it can't be moved", async () => {
        run("move-to-space-3");
        backend.failMove(1);
        await settle();
        expect(listed("d1")).toEqual([2, 3, 1]);
        expect(listed("d2")).toEqual([4, 5]);
        expect(logs).toEqual([
          'couldn\'t move "Window" (App) to desktop 3: Error: Move failed',
        ]);
      });

      it("goes back where it is after a second", () => {
        run("move-to-space-3");
        wait();
        runPasses();
        expect(listed("d1")).toEqual([2, 3, 1]);
      });

      it("can be sent somewhere else instead", async () => {
        run("move-to-space-5");
        run("move-to-space-6");
        await finish(1);
        pass();
        expect(listed("e1")).toEqual([1]);

        await finish(1);
        expect(listed("e0")).toEqual([6]);
        expect(listed("e1")).toEqual([1]);
        expect(driver.getFrame(1)).toEqual(RIGHT);
      });

      it("can be sent somewhere else while it's floating", async () => {
        run("float-toggle");
        driver.update(1, { frame: { x: 100, y: 100, w: 300, h: 200 } });
        run("move-to-space-5");
        run("move-to-space-6");
        await finish(1);
        await finish(1);
        expect(floating("e1")).toEqual([1]);
        expect(driver.getFrame(1)).toEqual({ x: 1300, y: 200, w: 300, h: 200 });
      });

      it("can close", async () => {
        run("move-to-space-3");
        driver.remove(1);
        backend.removeWindow(1);
        manager.removeWindow(1);
        runPasses();
        await finish(1);
        wait();
        expect(listed("d2")).toEqual([4, 5]);
        expect(passes).toEqual([]);
        expect(logs).toEqual([]);
      });
    });

    describe("on native Spaces", () => {
      beforeEach(() => {
        backend.onlyToShowing = true;
      });

      it("carries it to a hidden desktop, which shows, and keeps focus", async () => {
        run("move-to-space-3");
        expect(backend.carries).toEqual([{ id: 1, to: "d2" }]);
        expect(backend.moves).toEqual([]);
        // Not handed to another window: the user is going with it.
        expect(focusCalls()).toEqual([]);
        driver.focusedId = 4;
        await finish(1);
        expect(backend.connected[0].showing).toBe("d2");
        expect(listed("d1")).toEqual([2, 3]);
        expect(listed("d2")).toEqual([4, 5, 1]);
        expect(focusCalls()).toEqual([1]);
      });

      it("moves it to a desktop showing on another display", () => {
        run("move-to-space-5");
        expect(backend.moves).toEqual([{ id: 1, to: "e0" }]);
        expect(backend.carries).toEqual([]);
      });

      it("carries it to a hidden desktop on another display", () => {
        run("move-to-space-6");
        expect(backend.carries).toEqual([{ id: 1, to: "e1" }]);
      });

      it("carries one window at a time", async () => {
        run("move-to-space-3");
        driver.focusedId = 2;
        run("move-to-space-4");
        expect(backend.carries).toEqual([{ id: 1, to: "d2" }]);

        await finish(1);
        backend.focusedRef = "d2";
        driver.focusedId = 1;
        run("move-to-space-4");
        expect(backend.carries).toEqual([
          { id: 1, to: "d2" },
          { id: 1, to: "d3" },
        ]);
      });

      it("goes back where it is if it can't be carried", async () => {
        run("move-to-space-3");
        backend.failMove(1);
        await settle();
        expect(listed("d1")).toEqual([2, 3, 1]);
        expect(listed("d2")).toEqual([4, 5]);
        expect(logs).toHaveLength(1);
      });
    });
  });

  describe("new windows with claims", () => {
    beforeEach(() => {
      openOn("d1", 1, 2);
      manager.focusWindow(2);
      manager.focusWindow(1);
      driver.focusedId = 1;
      runPasses();
      driver.calls = [];
    });

    function openClaimed(id: number, bundleID: string, ref = home): void {
      open(id, { bundleID }, ref);
      manager.addWindow(id);
    }

    /** Finishes a move, and runs the pass that follows. */
    async function finish(...ids: number[]): Promise<void> {
      for (const id of ids) backend.finishMove(id);
      await flush();
      runPasses();
    }

    const focusCalls = () =>
      driver.calls
        .filter(({ method }) => method === "focus")
        .map(({ id }) => id);

    it("stay if they're on the space that claims them", () => {
      openClaimed(3, "first");
      runPasses();
      expect(listed("d1")).toEqual([3, 1, 2]);
      expect(backend.moves).toEqual([]);
    });

    it("are sent to the space that claims them", async () => {
      openClaimed(3, "elsewhere");
      runPasses();
      expect(backend.moves).toEqual([{ id: 3, to: "d0" }]);
      expect(listed("d1")).toEqual([1, 2]);
      expect(listed("d0")).toEqual([3]);
      expect(spaceAt("d0").windows[0].claimId).toBe("laptop-only/laptop/0/0");

      await finish(3);
      pass();
      expect(listed("d0")).toEqual([3]);
      expect(backend.moves).toHaveLength(1);
    });

    it("are sent even if they open on a hidden desktop", () => {
      openClaimed(3, "elsewhere", "d3");
      runPasses();
      expect(backend.moves).toEqual([{ id: 3, to: "d0" }]);
    });

    it("are put in order of rank, wherever they come from", async () => {
      openOn("d1", 6);
      openClaimed(3, "second", "d0");
      openClaimed(4, "first", "d3");
      openClaimed(5, "second", "d2");
      runPasses();
      await finish(3, 4, 5);
      expect(listed("d1")).toEqual([4, 3, 5, 1, 6, 2]);
    });

    it("wait until they're on a desktop", () => {
      driver.add(3, { bundleID: "elsewhere" });
      manager.addWindow(3);
      runPasses();
      expect(backend.moves).toEqual([]);

      backend.putWindow(3, "d1");
      pass();
      expect(backend.moves).toEqual([{ id: 3, to: "d0" }]);
    });

    it("wait until they're shown", () => {
      driver.add(3, { bundleID: "elsewhere", hidden: "minimized" });
      backend.putWindow(3, ...DESKTOPS);
      manager.addWindow(3);
      runPasses();
      expect(backend.moves).toEqual([]);

      backend.putWindow(3, "d1");
      driver.update(3, { hidden: undefined });
      manager.updateHidden(3);
      runPasses();
      expect(backend.moves).toEqual([{ id: 3, to: "d0" }]);
    });

    it("wait until the mouse is up", () => {
      manager.mouseDown({ x: 0, y: 0 });
      openClaimed(3, "elsewhere");
      runPasses();
      expect(backend.moves).toEqual([]);
      manager.mouseUp({ x: 0, y: 0 });
      wait();
      runPasses();
      expect(backend.moves).toEqual([{ id: 3, to: "d0" }]);
    });

    it("stay if the desktop doesn't exist", () => {
      // Claimed by the second space of a display that has one desktop.
      backend.connected[0].desktops = ["d1"];
      pass();
      openClaimed(3, "second");
      runPasses();
      expect(backend.moves).toEqual([]);
      expect(listed("d1")).toEqual([1, 3, 2]);
      expect(spaceAt("d1").windows[1].claimId).toBeUndefined();
    });

    it("are sent if they float by default, and keep floating", async () => {
      openClaimed(3, "elsewhere");
      driver.update(3, { title: "Floating" });
      open(4, { bundleID: "elsewhere", title: "Floating" });
      manager.addWindow(4);
      runPasses();
      expect(backend.moves).toEqual([
        { id: 3, to: "d0" },
        { id: 4, to: "d0" },
      ]);
      expect(floating("d1")).toEqual([]);
      expect(floating("d0")).toEqual([4]);

      await finish(3, 4);
      pass();
      expect(floating("d0")).toEqual([4]);
      expect(listed("d0")).toEqual([3]);
    });

    it("aren't sent if they aren't standard windows", () => {
      open(3, { bundleID: "elsewhere", isStandard: false });
      manager.addWindow(3);
      runPasses();
      expect(backend.moves).toEqual([]);
      expect(floating("d1")).toEqual([3]);
    });

    it("aren't sent if they're fixed-size", () => {
      open(3, { bundleID: "elsewhere", isResizable: false });
      manager.addWindow(3);
      runPasses();
      expect(backend.moves).toEqual([]);
      expect(floating("d1")).toEqual([3]);
    });

    it("stay where they are when they're unfloated", () => {
      open(3, { bundleID: "elsewhere", isStandard: false });
      manager.addWindow(3);
      driver.update(3, { isStandard: true });
      driver.focusedId = 3;
      manager.run("float-toggle");
      runPasses();
      expect(backend.moves).toEqual([]);
      expect(listed("d1")).toEqual([1, 3, 2]);
    });

    it("stay where they are if they can't be sent", async () => {
      openClaimed(3, "elsewhere");
      runPasses();
      backend.failMove(3);
      await flush();
      runPasses();
      pass();
      expect(listed("d1")).toEqual([1, 2, 3]);
      expect(backend.moves).toHaveLength(1);
      expect(logs).toHaveLength(1);
    });

    it("aren't sent back after they're moved away", async () => {
      openClaimed(3, "first");
      runPasses();
      // As if in Mission Control.
      backend.putWindow(3, "d3");
      pass();
      expect(listed("d3")).toEqual([3]);
      backend.putWindow(3, "d1");
      pass();

      driver.focusedId = 3;
      manager.run("move-to-space-4");
      runPasses();
      await finish(3);
      pass();
      expect(listed("d3")).toEqual([3]);
      expect(backend.moves).toEqual([{ id: 3, to: "d3" }]);
    });

    it("are sent again if they're closed and reopened", () => {
      openClaimed(3, "first");
      runPasses();
      driver.remove(3);
      manager.removeWindow(3);
      runPasses();
      openClaimed(4, "first", "d3");
      runPasses();
      expect(backend.moves).toEqual([{ id: 4, to: "d1" }]);
    });

    it("can close before they're sent", () => {
      openClaimed(3, "elsewhere");
      driver.remove(3);
      manager.removeWindow(3);
      runPasses();
      expect(backend.moves).toEqual([]);
    });

    describe("on native Spaces, to a hidden desktop", () => {
      const showing = () => backend.connected[0].showing;

      beforeEach(() => {
        backend.onlyToShowing = true;
      });

      /** Lets the window that the queue focused become focused, and carries on. */
      function focusLands(id: number): void {
        expect(focusCalls().at(-1)).toBe(id);
        driver.focusedId = id;
        wait();
      }

      it("are carried there, and the desktop that was showing comes back", async () => {
        openClaimed(3, "elsewhere");
        runPasses();
        expect(backend.carries).toEqual([]);
        expect(listed("d0")).toEqual([3]);
        expect(listed("d1")).toEqual([1, 2]);

        // It's focused first, so that it's in front to be grabbed.
        wait();
        expect(backend.carries).toEqual([]);
        focusLands(3);
        expect(backend.carries).toEqual([{ id: 3, to: "d0" }]);
        expect(backend.moves).toEqual([]);
        await finish(3);
        expect(showing()).toBe("d0");

        wait();
        expect(showing()).toBe("d1");
        runPasses();
        wait();
        expect(focusCalls().at(-1)).toBe(1);
        expect(listed("d0")).toEqual([3]);
        expect(logs).toEqual([]);
      });

      it("are followed if they're focused", async () => {
        openClaimed(3, "elsewhere");
        driver.focusedId = 3;
        manager.focusWindow(3);
        runPasses();
        wait();
        await finish(3);
        expect(focusCalls()).toEqual([3]);

        wait();
        runPasses();
        wait();
        expect(showing()).toBe("d0");
        expect(backend.activations).toEqual([]);
        expect(focusCalls()).toEqual([3]);
      });

      it("are carried one at a time, showing their own desktop first if it's hidden", async () => {
        openClaimed(3, "elsewhere");
        openClaimed(4, "first", "d2");
        runPasses();
        expect(listed("d1")).toEqual([4, 1, 2]);

        wait();
        focusLands(3);
        expect(backend.carries).toEqual([{ id: 3, to: "d0" }]);
        await finish(3);

        wait();
        expect(backend.activations).toEqual(["d2"]);
        expect(backend.carries).toHaveLength(1);
        wait();
        focusLands(4);
        expect(backend.carries).toEqual([
          { id: 3, to: "d0" },
          { id: 4, to: "d1" },
        ]);
        await finish(4);

        wait();
        expect(showing()).toBe("d1");
        expect(backend.activations).toEqual(["d2"]);
        expect(listed("d0")).toEqual([3]);
        expect(listed("d1")).toEqual([4, 1, 2]);
      });

      it("wait until the mouse button is up", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        manager.mouseDown({ x: 10, y: 10 });
        wait();
        expect(backend.carries).toEqual([]);

        manager.mouseUp({ x: 10, y: 10 });
        wait();
        wait();
        focusLands(3);
        expect(backend.carries).toEqual([{ id: 3, to: "d0" }]);
      });

      it("are carried anyway if they won't be focused", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        wait();
        expect(focusCalls()).toEqual([3]);
        time += 1001;
        wait();
        expect(backend.carries).toEqual([{ id: 3, to: "d0" }]);
      });

      it("stay where they are if they can't be carried, and say so", async () => {
        openClaimed(3, "elsewhere");
        runPasses();
        wait();
        focusLands(3);
        backend.failMove(3);
        await flush();
        runPasses();
        expect(listed("d0")).toEqual([]);
        expect(listed("d1")).toContain(3);
        expect(logs).toHaveLength(1);

        wait();
        runPasses();
        wait();
        expect(focusCalls().at(-1)).toBe(1);
      });

      it("hold off moving the focused window to a space until they're done", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        backend.focusedRef = "d1";
        manager.run("move-to-space-3");
        runPasses();
        expect(backend.carries).toEqual([]);
        expect(backend.moves).toEqual([]);
      });

      it("aren't carried if they close first", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        driver.remove(3);
        backend.removeWindow(3);
        manager.removeWindow(3);
        runPasses();
        wait();
        expect(backend.carries).toEqual([]);
      });
    });

    describe("focus", () => {
      it("goes back to the last focused window if theirs is sent away", () => {
        openClaimed(3, "elsewhere");
        driver.focusedId = 3;
        manager.focusWindow(3);
        runPasses();
        expect(focusCalls()).toEqual([1]);
      });

      it("stays where it is if they didn't have it", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        expect(focusCalls()).toEqual([]);
      });

      it("goes by what was focused before startup", () => {
        start(1);
        for (const [id, bundleID] of [
          [1, "elsewhere"],
          [2, "other"],
          [3, "other"],
        ] as const) {
          openClaimed(id, bundleID);
        }
        for (const id of [2, 3, 1]) manager.focusWindow(id);
        driver.focusedId = 1;
        runPasses();
        expect(backend.moves).toEqual([{ id: 1, to: "d0" }]);
        expect(focusCalls()).toEqual([3]);
      });
    });

    describe("on two displays", () => {
      beforeEach(async () => {
        backend.addScreen("WIDE", ["e0", "e1"], { frame: RIGHT });
        await changeDisplays();
      });

      it("are sent to a showing desktop, and keep focus", async () => {
        openClaimed(3, "wide");
        driver.focusedId = 3;
        manager.focusWindow(3);
        runPasses();
        expect(backend.moves).toEqual([{ id: 3, to: "e0" }]);
        await finish(3);
        expect(driver.getFrame(3)).toEqual(RIGHT);
        expect(focusCalls()).toEqual([3]);
        expect(spaceAt("e0").focusHistory).toEqual([3]);
      });

      it("are sent to a hidden desktop", async () => {
        openClaimed(3, "hidden");
        driver.focusedId = 3;
        runPasses();
        await finish(3);
        expect(listed("e1")).toEqual([3]);
        expect(focusCalls()).toEqual([1]);
      });

      it("are sent on native Spaces to a showing desktop", () => {
        backend.onlyToShowing = true;
        openClaimed(3, "wide");
        runPasses();
        expect(backend.moves).toEqual([{ id: 3, to: "e0" }]);
      });

      it("only go by this profile's claims", () => {
        openClaimed(3, "elsewhere");
        runPasses();
        expect(backend.moves).toEqual([]);
      });
    });
  });

  describe("when displays change", () => {
    /** The laptop's, with the desk's second desktop, as macOS does. */
    const ALONE = [...DESKTOPS, "e1"];
    const HALF = { x: 600, y: 0, w: 600, h: 800 };

    beforeEach(async () => {
      backend.addScreen("DESK", ["e0", "e1"], { frame: RIGHT });
      await changeDisplays();
      openOn("d1", 1, 2);
      openOn("e0", 3, 4);
      openOn("e1", 5);
      runPasses();
      driver.calls = [];
    });

    /** Unplugs the desk, without reporting it. */
    function unplug(): void {
      backend.connected.pop();
      backend.connected[0].desktops = [...ALONE];
      for (const id of [3, 4]) {
        if (backend.desktopsOfWindow(id).length > 0)
          backend.putWindow(id, "d0");
      }
    }

    /** Plugs it back in, without reporting it, or moving windows back. */
    function plugIn(): void {
      backend.connected[0].desktops = [...DESKTOPS];
      backend.addScreen("DESK", ["e0", "e1"], { frame: RIGHT });
    }

    /** Finishes moves, and runs the pass that follows. */
    async function finish(...ids: number[]): Promise<void> {
      for (const id of ids) backend.finishMove(id);
      await flush();
      runPasses();
    }

    it("uses new spaces for displays it hasn't seen", async () => {
      unplug();
      await changeDisplays();
      expect(Object.keys(manager.state.spaces)).toEqual(ALONE);
      expect(listed("d1")).toEqual([1, 2]);
      expect(listed("d0")).toEqual([3, 4]);
      expect(listed("e1")).toEqual([5]);
      expect(spaceAt("d1").layout).toBe("grid"); // From the profile.
      expect(driver.getFrame(5)).toEqual({ x: 0, y: 0, w: 1200, h: 800 });
    });

    it("sends windows where the new profile claims them", async () => {
      open(6, { bundleID: "elsewhere" }, "d1");
      manager.addWindow(6);
      runPasses();
      expect(backend.moves).toEqual([]);
      unplug();
      await changeDisplays();
      expect(backend.moves).toEqual([{ id: 6, to: "d0" }]);
    });

    it("goes by what's been focused on new spaces", async () => {
      focusOrder = [2, 1];
      unplug();
      await changeDisplays();
      expect(spaceAt("d1").focusHistory).toEqual([1, 2]);
    });

    it("brings back the spaces of displays it has seen", async () => {
      backend.focusedRef = "e0";
      driver.focusedId = 4;
      manager.run("swap-left");
      manager.run("stack-toggle");
      runPasses();
      const before = JSON.stringify(manager.state.spaces);

      unplug();
      await changeDisplays();
      backend.focusedRef = "d1";
      driver.focusedId = 2;
      manager.run("swap-left");
      runPasses();
      expect(listed("d1")).toEqual([2, 1]);

      plugIn();
      await changeDisplays();
      expect(backend.moves).toEqual([
        { id: 4, to: "e0" },
        { id: 3, to: "e0" },
      ]);
      await finish(3, 4);
      expect(JSON.stringify(manager.state.spaces)).toBe(before);
      expect(driver.getFrame(1)).toEqual({ ...HALF, x: 0 });

      unplug();
      await changeDisplays();
      expect(listed("d1")).toEqual([2, 1]);
    });

    it("carries windows back on native Spaces if their desktop is hidden", async () => {
      backend.onlyToShowing = true;
      unplug();
      await changeDisplays();
      plugIn();
      show("e1", "DESK");
      await changeDisplays();
      expect(backend.moves).toEqual([]);
      expect(listed("e0")).toEqual([3, 4]);

      // They're on the laptop's hidden first desktop, so that shows first.
      wait();
      expect(backend.activations).toEqual(["d0"]);
      wait();
      // Focused first, so that it's in front to be grabbed.
      driver.focusedId = 3;
      wait();
      expect(backend.carries).toEqual([{ id: 3, to: "e0" }]);
      await finish(3);
      // It's showing now, so the other can be moved without a switch.
      wait();
      expect(backend.moves).toEqual([{ id: 4, to: "e0" }]);
      await finish(4);

      wait();
      expect(backend.activations).toEqual(["d0", "d1", "e1"]);
      expect(backend.connected.map(({ showing }) => showing)).toEqual([
        "d1",
        "e1",
      ]);
      expect(listed("e0")).toEqual([3, 4]);
      expect(logs).toEqual([]);
    });

    it("doesn't move windows that macOS has already moved back", async () => {
      unplug();
      await changeDisplays();
      plugIn();
      for (const id of [3, 4]) backend.putWindow(id, "e0");
      await changeDisplays();
      expect(backend.moves).toEqual([]);
      expect(driver.getFrame(3)).toEqual({ ...RIGHT, w: 500 });
    });

    it("places windows again, wherever macOS has put them", async () => {
      unplug();
      await changeDisplays();
      driver.update(1, { frame: dragged });
      plugIn();
      for (const id of [3, 4]) backend.putWindow(id, "e0");
      await changeDisplays();
      expect(driver.getFrame(1)).toEqual({ ...HALF, x: 0 });
    });

    it("keeps windows floating", async () => {
      backend.focusedRef = "e0";
      driver.focusedId = 3;
      manager.run("float-toggle");
      unplug();
      await changeDisplays();
      plugIn();
      await changeDisplays();
      await finish(3, 4);
      expect(floating("e0")).toEqual([3]);
      expect(listed("e0")).toEqual([4]);
    });

    describe("between the same displays coming and going", () => {
      beforeEach(async () => {
        unplug();
        await changeDisplays();
      });

      async function comeBack(): Promise<void> {
        plugIn();
        for (const id of driver.ids()) {
          if (id === 3 || id === 4) backend.putWindow(id, "e0");
        }
        await changeDisplays();
      }

      it("adds windows that opened", async () => {
        openOn("d1", 6);
        runPasses();
        await comeBack();
        expect(listed("d1")).toEqual([1, 2, 6]);
      });

      it("removes windows that closed", async () => {
        driver.remove(3);
        backend.removeWindow(3);
        manager.removeWindow(3);
        runPasses();
        await comeBack();
        expect(listed("e0")).toEqual([4]);
        expect(driver.getFrame(4)).toEqual(RIGHT);
      });

      it("removes windows that closed without a report", async () => {
        driver.remove(3);
        backend.removeWindow(3);
        await comeBack();
        expect(listed("e0")).toEqual([4]);
        expect(driver.forgotten).toEqual(new Set([3]));
      });

      it("keeps a window that's fullscreen", async () => {
        driver.update(1, { hidden: "fullscreen" });
        backend.putWindow(1);
        manager.updateHidden(1);
        await comeBack();
        expect(listed("d1")).toEqual([1, 2]);
        expect(spaceAt("d1").windows[0].hidden).toBe("fullscreen");
      });

      it("notices windows that were hidden or shown", async () => {
        driver.update(2, { hidden: "minimized" });
        manager.updateHidden(2);
        await comeBack();
        expect(spaceAt("d1").windows[1].hidden).toBe("minimized");

        driver.update(2, { hidden: undefined });
        manager.updateHidden(2);
        unplug();
        await changeDisplays();
        expect(spaceAt("d1").windows[1].hidden).toBeUndefined();
      });

      it("leaves windows where they are if their desktop is gone", async () => {
        backend.connected[0].desktops = [...DESKTOPS];
        backend.addScreen("DESK", ["e1"], { frame: RIGHT });
        await changeDisplays();
        expect(backend.moves).toEqual([]);
        expect(listed("d0")).toEqual([3, 4]);
        expect(manager.state.spaces).not.toHaveProperty("e0");
      });

      it("leaves hidden windows where they are", async () => {
        driver.update(3, { hidden: "minimized" });
        manager.updateHidden(3);
        plugIn();
        await changeDisplays();
        expect(backend.moves).toEqual([{ id: 4, to: "e0" }]);
        expect(listed("e0")).toEqual([3, 4]);
      });
    });

    describe("until they've settled", () => {
      /** The spaces, which shouldn't change. */
      const before = () => JSON.stringify(manager.state.spaces);

      it("does nothing", () => {
        const spaces = before();
        unplug();
        manager.updateDisplays();
        driver.focusedId = 1;
        open(6);
        manager.addWindow(6);
        manager.focusWindow(2);
        driver.update(1, { frame: dragged });
        manager.handleMoved(1);
        manager.run("promote");
        manager.relayout();
        expect(passes).toEqual([]);
        expect(driver.calls).toEqual([]);
        expect(before()).toBe(spaces);
      });

      it("removes windows that close", () => {
        unplug();
        manager.updateDisplays();
        driver.remove(3);
        manager.removeWindow(3);
        expect(listed("e0")).toEqual([4]);
      });

      it.each([
        [
          "its windows move",
          () => {
            manager.handleMoved(3);
          },
        ],
        ["a pass is already due", () => undefined],
      ])("does nothing even if %s before the change", (_, act) => {
        const spaces = before();
        manager.relayout();
        unplug();
        driver.update(3, { frame: dragged });
        act();
        runPasses();
        expect(before()).toBe(spaces);
        expect(driver.calls).toEqual([]);

        // It was enough to notice.
        pass();
        expect(before()).toBe(spaces);
      });

      it("does nothing while a display has no desktops", async () => {
        const spaces = before();
        backend.connected[1].desktops = [];
        pass();
        await changeDisplays();
        expect(before()).toBe(spaces);

        backend.connected[1].desktops = ["e0", "e1"];
        wait();
        await flush();
        runPasses();
        expect(before()).toBe(spaces);
        manager.run("layout-next");
        expect(before()).not.toBe(spaces);
      });

      it("keeps a desktop's space that leaves just before a display comes", async () => {
        unplug();
        await changeDisplays();
        backend.focusedRef = "e1";
        manager.run("flip-orientation");
        runPasses();
        const spaces = before();

        // At first, there's only an event about a screen that isn't there.
        backend.connected[0].desktops = [...DESKTOPS];
        manager.freeze();
        pass();
        expect(before()).toBe(spaces);
        plugIn();
        await changeDisplays();
        unplug();
        await changeDisplays();
        expect(JSON.parse(before())).toMatchObject({
          e1: { params: { "main-stack": { orientation: "vertical" } } },
        });
      });

      it("starts waiting again at each change", async () => {
        unplug();
        manager.updateDisplays();
        const [first] = delayed.splice(0);
        manager.updateDisplays();
        first();
        await flush();
        expect(manager.state.displays).toBe("DESK,LAPTOP");
        wait();
        await flush();
        expect(manager.state.displays).toBe("LAPTOP");
      });

      it("carries on as before if they change straight back", async () => {
        const spaces = before();
        unplug();
        manager.updateDisplays();
        plugIn();
        for (const id of [3, 4]) backend.putWindow(id, "e0");
        await changeDisplays();
        expect(before()).toBe(spaces);
      });

      it("starts over if they change while desktops are fitted", async () => {
        let created: () => void = () => undefined;
        fitDesktops = () =>
          new Promise((resolve) => {
            created = resolve;
          });
        unplug();
        await changeDisplays();
        manager.updateDisplays();
        created();
        await flush();
        expect(manager.state.displays).toBe("DESK,LAPTOP");

        wait();
        created();
        await flush();
        expect(manager.state.displays).toBe("LAPTOP");
      });

      it("carries on if desktops can't be fitted", async () => {
        fitDesktops = () => Promise.reject(new Error("Nope"));
        unplug();
        await changeDisplays();
        expect(logs).toEqual(["couldn't fit desktops: Error: Nope"]);
        expect(listed("d1")).toEqual([1, 2]);
      });

      it("starts over if they change while windows are moved back", async () => {
        unplug();
        await changeDisplays();
        plugIn();
        await changeDisplays();
        expect(backend.moves).toHaveLength(2);

        unplug();
        await changeDisplays();
        for (const id of [3, 4]) backend.failMove(id);
        await flush();
        runPasses();
        expect(listed("d0")).toEqual([3, 4]);
        expect(logs).toEqual([]);

        plugIn();
        await changeDisplays();
        await finish(3, 4);
        expect(listed("e0")).toEqual([3, 4]);
      });
    });

    it("only makes a pass if the displays are the same", () => {
      backend.connected[1].frame = { ...RIGHT, w: 800 };
      manager.updateDisplays();
      runPasses();
      expect(driver.getFrame(3)).toEqual({ ...RIGHT, w: 400 });
      expect(delayed).toEqual([]);
    });
  });
});

describe("locking the screen", () => {
  beforeEach(() => {
    for (const id of [1, 2, 3]) {
      open(id);
      manager.addWindow(id);
    }
    runPasses();
    driver.calls = [];
  });

  /** Locks the screen, which makes the window filter lose every window. */
  function lock(): void {
    manager.lock();
    for (const id of [1, 2, 3]) {
      lost.add(id);
      expect(manager.removeWindow(id)).toBe(false);
    }
  }

  /** Unlocks it, which makes the filter find the focused window again. */
  async function unlock(): Promise<void> {
    manager.unlock();
    lost.delete(2);
    manager.addWindow(2);
    manager.focusWindow(2);
    wait();
    await flush();
    runPasses();
  }

  it("keeps windows that seem to close", async () => {
    manager.run("promote");
    const before = listed();
    lock();
    await unlock();
    expect(listed()).toEqual(before);
    expect(driver.calls).toEqual([]);
    expect(driver.forgotten).toEqual(new Set());
  });

  it("does nothing until it's unlocked, even if displays change", async () => {
    lock();
    manager.updateDisplays();
    wait();
    await flush();
    manager.relayout();
    expect(passes).toEqual([]);
    expect(manager.removeWindow(1)).toBe(false);
    expect(listed()).toEqual([1, 2, 3]);
  });

  it("ignores reports until a moment after it's unlocked", () => {
    lock();
    manager.unlock();
    expect(manager.removeWindow(1)).toBe(false);
  });

  it("stays locked if it's locked again straight away", async () => {
    lock();
    manager.unlock();
    manager.lock();
    wait();
    await flush();
    expect(manager.removeWindow(1)).toBe(false);
    await unlock();
    expect(listed()).toEqual([1, 2, 3]);
  });

  it("removes windows that did close", async () => {
    lock();
    driver.remove(3);
    backend.removeWindow(3);
    await unlock();
    expect(listed()).toEqual([1, 2]);
  });

  it("removes windows that close later, while the filter has lost them", async () => {
    lock();
    await unlock();
    driver.remove(3);
    backend.removeWindow(3);
    manager.focusWindow(2);
    runPasses();
    expect(listed()).toEqual([1, 2]);
    expect(driver.forgotten).toEqual(new Set([3]));
  });

  it("removes windows as usual afterwards", async () => {
    lock();
    await unlock();
    expect(manager.removeWindow(1)).toBe(true);
    expect(listed()).toEqual([2, 3]);
  });

  it("keeps lost windows that are fullscreen", async () => {
    driver.update(3, { hidden: "fullscreen" });
    manager.updateHidden(3);
    backend.putWindow(3);
    lock();
    await unlock();
    expect(listed()).toEqual([1, 2, 3]);
  });

  it("transfers lost windows that change desktops", async () => {
    lock();
    await unlock();
    backend.putWindow(3, "d2");
    manager.relayout();
    runPasses();
    expect(listed()).toEqual([1, 2]);
    expect(listed("d2")).toEqual([3]);
  });

  it("leaves windows alone that are where they were, in stacks too", async () => {
    driver.update(1, { minSize: { w: 900, h: 0 } }); // It refuses its frame.
    manager.run("stack-toggle");
    manager.focusWindow(2);
    runPasses();
    manager.run("layout-next");
    manager.run("stack-toggle");
    runPasses();
    const raised = driver.calls.filter(({ method }) => method === "raise");
    expect(raised).not.toEqual([]);

    driver.calls = [];
    lock();
    await unlock();
    expect(driver.calls).toEqual([]);
  });

  it("puts back windows that moved", async () => {
    const frame = driver.getFrame(1);
    lock();
    driver.update(1, { frame: { x: 50, y: 50, w: 300, h: 300 } });
    await unlock();
    expect(driver.getFrame(1)).toEqual(frame);
    expect(driver.calls.map(({ id }) => id)).toEqual([1]);
  });

  it("only fits desktops if the displays have changed", async () => {
    let fitted = 0;
    fitDesktops = () => {
      fitted++;
      return Promise.resolve();
    };
    lock();
    await unlock();
    expect(fitted).toBe(0);

    lock();
    backend.addScreen("WIDE", ["w0"]);
    await unlock();
    expect(fitted).toBe(1);
  });
});

describe("starting from saved state", () => {
  const DESK = { x: 1200, y: 100, w: 1000, h: 600 };

  /** Opens windows on a desktop, and reports them. */
  function openOn(ref: string, ...ids: number[]): void {
    for (const id of ids) {
      open(id, {}, ref);
      manager.addWindow(id);
    }
  }

  /** Closes a window, without reporting it. */
  function close(id: number): void {
    driver.remove(id);
    backend.removeWindow(id);
  }

  const copy = (state: TwmState) =>
    JSON.parse(JSON.stringify(state)) as TwmState;

  /** The state as it's saved. Whatever the manager was waiting for is lost. */
  function quit(): TwmState {
    driver.calls = [];
    backend.moves = [];
    return copy(manager.state);
  }

  function launch(saved: TwmState, locked = false): void {
    createManager({ saved, locked });
    manager.start();
    runPasses();
  }

  /** Waits until displays have settled, and runs the pass that follows. */
  async function settle(): Promise<void> {
    wait();
    await flush();
    runPasses();
  }

  beforeEach(() => {
    openOn("d1", 1, 2, 3);
    openOn("d3", 4, 5, 6);
    for (const id of [5, 4, 6, 2, 3, 1]) manager.focusWindow(id);
    driver.focusedId = 1;
    runPasses();
    // What a filter that has just been created makes of it.
    focusOrder = [6, 5, 4, 3, 2, 1];
  });

  afterEach(() => {
    expect(checkStateInvariants(manager.state)).toEqual([]);
  });

  it("keeps everything, and moves nothing, if nothing has changed", () => {
    manager.run("swap-right");
    manager.run("layout-previous");
    manager.run("grow");
    manager.run("stack-toggle");
    driver.focusedId = 3;
    manager.run("float-toggle");
    runPasses();
    driver.focusedId = 1;
    manager.focusWindow(1);
    runPasses();

    const saved = quit();
    const before = copy(saved);
    launch(saved);
    expect(manager.state).toEqual(before);
    expect(listed()).toEqual([2, 1]);
    expect(floating()).toEqual([3]);
    expect(spaceAt("d1").layout).toBe("stack");
    expect(spaceAt("d1").previousLayout).toBe("main-stack");
    expect(driver.calls.filter(({ method }) => method !== "raise")).toEqual([]);
    expect(backend.moves).toEqual([]);

    // Commands work as before.
    manager.run("stack-toggle");
    expect(spaceAt("d1").layout).toBe("main-stack");
  });

  it("only updates the focus history with the focused window", () => {
    const saved = quit();
    driver.focusedId = 2;
    launch(saved);
    expect(spaceAt("d1").focusHistory).toEqual([2, 1, 3]);
    expect(spaceAt("d3").focusHistory).toEqual([6, 4, 5]);
  });

  it("uses the filter's focus order if no windows are listed", () => {
    launch({ ...quit(), spaces: {} });
    expect(spaceAt("d1").focusHistory).toEqual([1, 2, 3]);
    expect(spaceAt("d3").focusHistory).toEqual([4, 5, 6]);
  });

  it("builds spaces from config if they've been dropped", () => {
    manager.run("layout-next");
    open(7, { bundleID: "first" }, "d3");
    launch({ ...quit(), spaces: {} });
    expect(Object.keys(manager.state.spaces)).toEqual(DESKTOPS);
    expect(spaceAt("d1").layout).toBe("grid");
    expect(listed("d1")).toEqual([7, 1, 2, 3]);
    expect(listed("d3")).toEqual([4, 5, 6]);
    expect(backend.moves).toEqual([{ id: 7, to: "d1" }]);
  });

  it("removes windows that closed, from lists and floating", () => {
    manager.run("float-toggle");
    const saved = quit();
    close(1);
    close(5);
    launch(saved);
    expect(floating("d1")).toEqual([]);
    expect(listed("d1")).toEqual([2, 3]);
    expect(listed("d3")).toEqual([4, 6]);
  });

  it("adds windows that opened, and sends them where they're claimed", () => {
    const saved = quit();
    open(7, {}, "d3");
    open(8, { bundleID: "elsewhere" }, "d1");
    open(9, { bundleID: "floaty" }, "d1");
    launch(saved);
    expect(listed("d1")).toEqual([1, 2, 3]);
    expect(floating("d1")).toEqual([9]);
    expect(listed("d3")).toEqual([4, 5, 6, 7]);
    expect(listed("d0")).toEqual([8]);
    expect(backend.moves).toEqual([{ id: 8, to: "d0" }]);
  });

  it("notices windows that were hidden or shown", () => {
    driver.update(2, { hidden: "minimized" });
    manager.updateHidden(2);
    const saved = quit();
    driver.update(2, { hidden: undefined });
    driver.update(3, { hidden: "app-hidden" });
    backend.putWindow(3, ...DESKTOPS);
    driver.update(5, { hidden: "fullscreen" });
    backend.putWindow(5);
    launch(saved);
    expect(spaceAt("d1").windows).toEqual([
      { windowId: 1 },
      { windowId: 2 },
      { windowId: 3, hidden: "app-hidden" },
    ]);
    expect(listed("d3")).toEqual([4, 5, 6]);
    expect(spaceAt("d3").windows[1].hidden).toBe("fullscreen");
  });

  it("transfers windows that were moved, rather than moving them back", () => {
    const saved = quit();
    backend.putWindow(1, "d3");
    launch(saved);
    expect(listed("d1")).toEqual([2, 3]);
    expect(listed("d3")).toEqual([4, 5, 6, 1]);
    expect(spaceAt("d3").focusHistory).toEqual([1, 6, 4, 5]);
    expect(backend.moves).toEqual([]);
  });

  it("leaves claimed windows where they were moved to", () => {
    open(7, { bundleID: "first" }, "d1");
    manager.addWindow(7);
    open(8, { bundleID: "second" }, "d1");
    manager.addWindow(8);
    runPasses();
    backend.putWindow(7, "d3"); // Before it quit.
    manager.relayout();
    runPasses();
    const saved = quit();
    backend.putWindow(8, "d2"); // While it wasn't running.
    launch(saved);
    expect(listed("d1")).toEqual([1, 2, 3]);
    expect(listed("d3")).toEqual([4, 5, 6, 7]);
    expect(listed("d2")).toEqual([8]);
    expect(backend.moves).toEqual([]);
  });

  it("creates spaces for new desktops, and drops those that are gone", () => {
    const saved = quit();
    backend.connected[0].desktops = ["d0", "d1", "d2", "d9"];
    for (const id of [4, 5, 6]) backend.putWindow(id, "d2");
    launch(saved);
    expect(Object.keys(manager.state.spaces)).toEqual(["d0", "d1", "d2", "d9"]);
    expect(listed("d1")).toEqual([1, 2, 3]);
    expect(listed("d2").toSorted()).toEqual([4, 5, 6]);
  });

  describe("with a window on its way to another desktop", () => {
    let saved: TwmState;

    beforeEach(() => {
      manager.run("move-to-space-4");
      saved = quit();
      expect(saved.spaces.d3.windows).toContainEqual({ windowId: 1 });
    });

    it("lists it there if it arrived", () => {
      backend.putWindow(1, "d3");
      launch(saved);
      expect(listed("d1")).toEqual([2, 3]);
      expect(listed("d3")).toEqual([4, 5, 6, 1]);
    });

    it("lists it where it was if it didn't, until it does", () => {
      launch(saved);
      expect(listed("d1")).toEqual([2, 3, 1]);
      expect(listed("d3")).toEqual([4, 5, 6]);

      backend.putWindow(1, "d3");
      manager.relayout();
      runPasses();
      expect(listed("d1")).toEqual([2, 3]);
      expect(listed("d3")).toEqual([4, 5, 6, 1]);
    });
  });

  describe("with other displays", () => {
    it("switches to new spaces, and keeps the others", async () => {
      const saved = quit();
      const { spaces } = copy(saved);
      backend.addScreen("WIDE", ["e0"], { frame: DESK });
      backend.putWindow(6, "e0");
      launch(saved);
      // Nothing happens until displays have settled.
      expect(manager.state.spaces).toEqual(spaces);
      expect(driver.calls).toEqual([]);

      await settle();
      expect(manager.state.displays).toBe("LAPTOP,WIDE");
      expect(manager.state.saved).toEqual({ LAPTOP: spaces });
      expect(listed("d1")).toEqual([1, 2, 3]);
      expect(listed("e0")).toEqual([6]);
      expect(spaceAt("d1").focusHistory).toEqual([1, 2, 3]);
    });

    it("brings back spaces from before, and moves windows back", async () => {
      manager.run("swap-right");
      runPasses();
      backend.addScreen("WIDE", ["e0"], { frame: DESK });
      await changeDisplays();
      const saved = quit();

      backend.connected.pop();
      backend.putWindow(4, "d0");
      close(5);
      open(7);
      launch(saved);
      await settle();
      expect(listed("d1")).toEqual([2, 1, 7, 3]);
      expect(listed("d3")).toEqual([4, 6]);
      expect(backend.moves).toEqual([{ id: 4, to: "d3" }]);
      expect(Object.keys(manager.state.saved)).toEqual(["LAPTOP,WIDE"]);
    });

    it("waits for displays that have no desktops yet", async () => {
      const saved = quit();
      const { spaces } = copy(saved);
      backend.connected[0].desktops = [];
      launch(saved);
      await settle();
      expect(manager.state.spaces).toEqual(spaces);

      backend.connected[0].desktops = [...DESKTOPS];
      await settle();
      expect(manager.state.spaces).toEqual(spaces);
      manager.run("promote");
      expect(listed("d1")).toEqual([2, 1, 3]);
    });
  });

  describe("with the screen locked", () => {
    /** Windows can't be read, though macOS still knows their desktops. */
    function launchLocked(saved: TwmState): void {
      const windows = driver;
      driver = new FakeDriver();
      launch(saved, true);
      for (const id of windows.ids()) {
        const win = windows.snapshot(id);
        const frame = windows.getFrame(id);
        if (win && frame) driver.add(id, { ...win, frame });
      }
      driver.focusedId = windows.focusedId;
    }

    it("keeps everything until it's unlocked, and then carries on", async () => {
      manager.run("swap-right");
      runPasses();
      const saved = quit();
      const before = copy(saved);
      launchLocked(saved);
      manager.relayout();
      await settle();
      expect(manager.removeWindow(1)).toBe(false);
      expect(manager.state).toEqual(before);

      manager.unlock();
      await settle();
      expect(manager.state).toEqual(before);
      expect(driver.calls.filter(({ method }) => method !== "raise")).toEqual(
        [],
      );
      expect(backend.moves).toEqual([]);
      expect(manager.removeWindow(1)).toBe(true);
    });

    it("builds the spaces from config if there's no saved state", async () => {
      createManager({ locked: true });
      manager.start();
      await settle();
      expect(listed("d1")).toEqual([]);

      manager.unlock();
      await settle();
      expect(listed("d1")).toEqual([1, 2, 3]);
      expect(listed("d3")).toEqual([4, 5, 6]);
      expect(spaceAt("d3").focusHistory).toEqual([4, 5, 6]);
    });
  });
});

describe("resetting to config", () => {
  const RIGHT = { x: 1200, y: 100, w: 1000, h: 600 };

  function add(id: number, win: Partial<FakeWindow> = {}, ref = home): void {
    open(id, win, ref);
    manager.addWindow(id);
  }

  function run(command: Command): void {
    manager.run(command);
    runPasses();
  }

  /** Finishes moves, and runs the pass that follows. */
  async function finish(...ids: number[]): Promise<void> {
    for (const id of ids) backend.finishMove(id);
    await flush();
    runPasses();
  }

  afterEach(() => {
    expect(checkStateInvariants(manager.state)).toEqual([]);
  });

  describe("a space", () => {
    beforeEach(() => {
      for (const id of [1, 2, 3]) add(id);
      add(4, { bundleID: "second" });
      add(5, { bundleID: "first" });
      for (const id of [3, 1]) manager.focusWindow(id);
      driver.focusedId = 1;
      runPasses();
    });

    it("puts back its layout, sizes and order", () => {
      const before = JSON.stringify(spaceAt(home));
      run("layout-previous");
      run("grow");
      run("flip-orientation");
      run("promote");
      run("stack-toggle");
      expect(spaceAt(home).previousLayout).toBe("main-stack");
      alerts = [];

      run("reset-space");
      expect(JSON.stringify(spaceAt(home))).toBe(before);
      expect(listed()).toEqual([5, 4, 1, 2, 3]);
      expect(alerts).toEqual(["Grid"]);
      expect(driver.getFrame(5)).toEqual({ x: 0, y: 0, w: 400, h: 400 });
    });

    it("keeps the focus history", () => {
      run("reset-space");
      expect(spaceAt(home).focusHistory).toEqual([1, 3]);
    });

    it("claims windows that it didn't when they opened", () => {
      driver.update(2, { bundleID: "second" });
      run("reset-space");
      expect(listed()).toEqual([5, 2, 4, 1, 3]);
    });

    it("leaves windows that another space claims here", () => {
      driver.update(2, { bundleID: "elsewhere" });
      run("reset-space");
      expect(listed()).toEqual([5, 4, 1, 2, 3]);
      expect(backend.moves).toEqual([]);
    });

    it("doesn't bring back its windows from others", () => {
      backend.putWindow(5, "d3");
      manager.relayout();
      runPasses();
      run("reset-space");
      expect(listed()).toEqual([4, 1, 2, 3]);
      expect(listed("d3")).toEqual([5]);
      expect(backend.moves).toEqual([]);
    });

    it("leaves other spaces alone", () => {
      backend.focusedRef = "d3";
      run("layout-next");
      const before = JSON.stringify(spaceAt("d3"));
      backend.focusedRef = home;
      run("reset-space");
      expect(JSON.stringify(spaceAt("d3"))).toBe(before);
    });

    it("keeps hidden windows hidden", () => {
      driver.update(2, { hidden: "minimized" });
      manager.updateHidden(2);
      driver.update(5, { hidden: "app-hidden" });
      manager.updateHidden(5);
      run("reset-space");
      expect(listed()).toEqual([5, 4, 1, 2, 3]);
      expect(spaceAt(home).windows[0].hidden).toBe("app-hidden");
      expect(spaceAt(home).windows[3].hidden).toBe("minimized");
      expect(driver.getFrame(4)?.x).toBe(0);
    });

    it("tiles windows that were floated by hand", () => {
      run("float-toggle");
      run("reset-space");
      expect(floating()).toEqual([]);
      expect(spaceAt(home).windows[2]).toEqual({ windowId: 1 });
      expect(driver.getFrame(1)).toEqual({ x: 800, y: 0, w: 400, h: 400 });
    });

    it("notices that a floating window was hidden", () => {
      run("float-toggle");
      driver.update(1, { hidden: "minimized" });
      manager.updateHidden(1);
      run("reset-space");
      expect(spaceAt(home).windows[2]).toEqual({
        windowId: 1,
        hidden: "minimized",
      });
    });

    it("floats windows that start out floating, where they are", () => {
      add(6, { bundleID: "floaty" });
      add(7, { isStandard: false });
      driver.focusedId = 6;
      run("float-toggle"); // Tiles it.
      expect(listed()).toContain(6);
      const frame = driver.getFrame(6);
      driver.calls = [];

      run("reset-space");
      expect(floating()).toEqual([6, 7]);
      expect(driver.getFrame(6)).toEqual(frame);
      expect(driver.calls.filter(({ id }) => id >= 6)).toEqual([]);

      // Tiling it again puts it back, though its frame there is the same.
      driver.update(6, { frame: RIGHT });
      run("float-toggle");
      expect(driver.getFrame(6)).toEqual(frame);
    });

    it("keeps windows that can't be read", () => {
      run("float-toggle");
      const unread = [1, 2].map((id) => [id, driver.snapshot(id)] as const);
      for (const [id] of unread) driver.remove(id);
      run("reset-space");
      expect(listed()).toEqual([5, 4, 2, 3]);
      expect(floating()).toEqual([1]);
    });

    it("uses the default layout if the space isn't in the config", () => {
      backend.connected[0].desktops.push("d4");
      backend.putWindow(1, "d4");
      manager.relayout();
      runPasses();
      backend.focusedRef = "d4";
      run("layout-next");
      expect(spaceAt("d4").layout).toBe("grid");
      run("reset-space");
      expect(spaceAt("d4").layout).toBe("main-stack");
      expect(listed("d4")).toEqual([1]);
    });

    it("goes by where the desktop is now", () => {
      backend.connected[0].desktops = ["d0", "d2", "d1", "d3"];
      run("reset-space");
      expect(spaceAt(home).layout).toBe("stack");
      expect(listed()).toEqual([1, 2, 3, 4, 5]);
    });
  });

  describe("a profile", () => {
    beforeEach(async () => {
      backend.addScreen("WIDE", ["e0", "e1"], { frame: RIGHT });
      await changeDisplays();
      add(1, {}, "d1");
      add(2, { bundleID: "wide" }, "e0");
      add(3, { bundleID: "hidden" }, "e1");
      add(4, {}, "e0");
      runPasses();
    });

    /** Puts windows on other desktops, as the user could. */
    function move(...moves: [id: number, ref: string][]): void {
      for (const [id, ref] of moves) backend.putWindow(id, ref);
      manager.relayout();
      runPasses();
    }

    it("resets every space, and sends claimed windows to theirs", async () => {
      for (const ref of ["d1", "e0", "e1"]) {
        backend.focusedRef = ref;
        run("stack-toggle");
      }
      move([2, "d1"], [3, "e0"], [4, "d1"]);
      expect(backend.moves).toEqual([]);

      run("reset-profile");
      expect(backend.moves).toEqual([
        { id: 2, to: "e0" },
        { id: 3, to: "e1" },
      ]);
      await finish(2, 3);
      expect(listed("e0")).toEqual([2]);
      expect(listed("e1")).toEqual([3]);
      expect(listed("d1")).toEqual([1, 4]);
      expect(spaceAt("d1").layout).toBe("main-stack");
      expect(spaceAt("e0").layout).toBe("grid");
      expect(spaceAt("e1").layout).toBe("grid");
      expect(driver.getFrame(2)).toEqual(RIGHT);

      // It's only done once.
      move([2, "d1"]);
      expect(backend.moves).toHaveLength(2);
    });

    it("sends windows that float by default to the spaces that claim them", async () => {
      add(5, { bundleID: "wide", title: "Floating" }, "e0");
      expect(floating("e0")).toEqual([5]);
      runPasses();
      move([5, "d1"]);
      expect(floating("d1")).toEqual([5]);

      run("reset-profile");
      expect(backend.moves).toEqual([{ id: 5, to: "e0" }]);
      await finish(5);
      expect(floating("e0")).toEqual([5]);
      expect(floating("d1")).toEqual([]);
    });

    it("leaves hidden and floating windows on their spaces", () => {
      move([2, "d1"], [3, "d1"]);
      driver.update(2, { hidden: "minimized" });
      manager.updateHidden(2);
      driver.update(3, { isStandard: false });
      run("reset-profile");
      expect(backend.moves).toEqual([]);
      expect(listed("d1")).toEqual([1, 2]);
      expect(floating("d1")).toEqual([3]);

      driver.update(2, { hidden: undefined });
      manager.updateHidden(2);
      runPasses();
      expect(backend.moves).toEqual([]);
    });

    it("leaves other sets of displays alone", () => {
      const before = JSON.stringify(manager.state.saved);
      expect(Object.keys(manager.state.saved)).toEqual(["LAPTOP"]);
      run("reset-profile");
      expect(JSON.stringify(manager.state.saved)).toBe(before);
    });

    it("resets spaces without a profile too", async () => {
      backend.addScreen("OTHER", ["f0"]);
      await changeDisplays();
      run("stack-toggle");
      expect(spaceAt("d1").layout).toBe("stack");
      run("reset-profile");
      expect(spaceAt("d1").layout).toBe("main-stack");
      expect(backend.moves).toEqual([]);
    });
  });
});
