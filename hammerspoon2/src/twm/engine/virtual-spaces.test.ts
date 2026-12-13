import { beforeEach, describe, expect, it } from "vitest";

import type { VirtualScreen } from "../config/backend";
import { stack } from "../config/helpers";
import { FakeDriver } from "./fake-driver";
import { isParked } from "./parking";
import { appendWindow, createSpace } from "./space";
import type { Rect } from "./types";
import {
  parseVirtualRef,
  type RealScreen,
  virtualRef,
  VirtualSpaces,
  type VirtualState,
} from "./virtual-spaces";

const rect = (x: number, y: number, w: number, h: number): Rect => ({
  x,
  y,
  w,
  h,
});

const LEFT: RealScreen = {
  uuid: "LEFT",
  name: "Left",
  frame: rect(0, 25, 1000, 775),
  fullFrame: rect(0, 0, 1000, 800),
};
const RIGHT: RealScreen = {
  uuid: "RIGHT",
  name: "Right",
  frame: rect(1000, 25, 1000, 775),
  fullFrame: rect(1000, 0, 1000, 800),
};

const ON_LEFT = rect(100, 100, 300, 200);
const ON_RIGHT = rect(1100, 100, 300, 200);

let driver: FakeDriver;
let connected: RealScreen[];
let counts: VirtualScreen[];
let switches: string[];
let logs: string[];
let backend: VirtualSpaces;

beforeEach(() => {
  driver = new FakeDriver();
  connected = [LEFT, RIGHT];
  counts = [
    { uuid: "LEFT", spaces: 2 },
    { uuid: "RIGHT", spaces: 2 },
  ];
  switches = [];
  logs = [];
  backend = new VirtualSpaces({
    driver,
    screens: () => connected,
    counts: (uuids) => counts.filter(({ uuid }) => uuids.includes(uuid)),
    onSwitch: (ref) => switches.push(ref),
    log: (message) => logs.push(message),
  });
});

/** Opens a window at `frame`, and has the backend place it. */
function open(id: number, frame: Rect, window = {}): void {
  driver.add(id, { frame, ...window });
  backend.desktopsOfWindow(id);
}

const frameOf = (id: number) => driver.getFrame(id);
const parked = (id: number) =>
  isParked(frameOf(id) ?? rect(0, 0, 0, 0), [LEFT.fullFrame, RIGHT.fullFrame]);
const showing = () => backend.screens().map((screen) => screen.showing);
const called = (method: string) =>
  driver.calls.filter((call) => call.method === method).map(({ id }) => id);

describe("refs", () => {
  it("are the display's UUID and the space's position", () => {
    expect(virtualRef("A-B", 2)).toBe("A-B:2");
    expect(parseVirtualRef("A-B:2")).toEqual({ uuid: "A-B", index: 2 });
  });

  it.each(["A", "A:", ":1", "A:0", "A:x", "A:1.5"])("rejects %j", (ref) => {
    expect(parseVirtualRef(ref)).toBeNull();
  });
});

describe("screens", () => {
  it("numbers spaces across displays in the config's order", () => {
    counts = [
      { uuid: "RIGHT", spaces: 3 },
      { uuid: "LEFT", spaces: 1 },
    ];
    expect(backend.screens()).toEqual([
      {
        ...RIGHT,
        desktops: [
          { ref: "RIGHT:1", number: 1 },
          { ref: "RIGHT:2", number: 2 },
          { ref: "RIGHT:3", number: 3 },
        ],
        showing: "RIGHT:1",
      },
      {
        ...LEFT,
        desktops: [{ ref: "LEFT:1", number: 4 }],
        showing: "LEFT:1",
      },
    ]);
  });

  it("gives a display the config leaves out one space, after the others", () => {
    counts = [{ uuid: "RIGHT", spaces: 2 }];
    expect(
      backend.screens().map(({ uuid, desktops }) => [uuid, desktops.length]),
    ).toEqual([
      ["RIGHT", 2],
      ["LEFT", 1],
    ]);
  });

  it("only lists connected displays", () => {
    connected = [RIGHT];
    expect(backend.screens().map(({ uuid }) => uuid)).toEqual(["RIGHT"]);
  });
});

describe("ensureSpaces", () => {
  it("adds spaces to a display, and never removes them", async () => {
    await backend.ensureSpaces("LEFT", 4);
    await backend.ensureSpaces("LEFT", 3);
    expect(backend.screens()[0].desktops.map(({ ref }) => ref)).toEqual([
      "LEFT:1",
      "LEFT:2",
      "LEFT:3",
      "LEFT:4",
    ]);
    expect(backend.screens()[1].desktops).toHaveLength(2);
  });

  it("keeps the config's count if that's more", async () => {
    await backend.ensureSpaces("LEFT", 1);
    expect(backend.screens()[0].desktops).toHaveLength(2);
  });

  it("rejects an unknown display", async () => {
    await expect(backend.ensureSpaces("GONE", 2)).rejects.toThrow("GONE");
  });
});

describe("desktopsOfWindow", () => {
  it("puts a new window on the space showing on the display with most of it", () => {
    open(1, ON_LEFT);
    open(2, rect(900, 100, 300, 200));
    backend.activate("RIGHT:2");
    open(3, ON_RIGHT);
    expect([1, 2, 3].map((id) => backend.desktopsOfWindow(id))).toEqual([
      ["LEFT:1"],
      ["RIGHT:1"],
      ["RIGHT:2"],
    ]);
  });

  it("leaves a new window that's parked on no space", () => {
    open(1, rect(1999, 799, 300, 200));
    expect(backend.desktopsOfWindow(1)).toEqual([]);
  });

  it("places a new hidden window by its frame", () => {
    open(1, ON_RIGHT, { hidden: "minimized" });
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:1"]);
  });

  it("moves a window dragged to another display to the space showing there", () => {
    open(1, ON_LEFT);
    backend.activate("RIGHT:2");
    driver.update(1, { frame: ON_RIGHT });
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:2"]);
  });

  it("leaves a fullscreen or hidden window where it is", () => {
    open(1, ON_LEFT);
    open(2, ON_LEFT);
    driver.update(1, { frame: ON_RIGHT, hidden: "fullscreen" });
    driver.update(2, { frame: ON_RIGHT, hidden: "app-hidden" });
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
    expect(backend.desktopsOfWindow(2)).toEqual(["LEFT:1"]);
  });

  it("leaves a window on a hidden space there, wherever it is", () => {
    open(1, ON_LEFT);
    backend.activate("LEFT:2");
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
  });

  it("ignores a window on another native desktop, but not a hidden one", () => {
    const elsewhere = new Set([1, 2]);
    backend = new VirtualSpaces({
      driver,
      screens: () => connected,
      counts: (uuids) => counts.filter(({ uuid }) => uuids.includes(uuid)),
      isOnOtherDesktop: (id) => elsewhere.has(id),
    });
    open(1, ON_LEFT);
    open(2, ON_LEFT, { hidden: "minimized" });
    expect(backend.desktopsOfWindow(1)).toEqual([]);
    expect(backend.desktopsOfWindow(2)).toEqual(["LEFT:1"]);
    elsewhere.delete(1);
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
  });

  it("never parks a window on another native desktop", () => {
    const elsewhere = new Set<number>();
    backend = new VirtualSpaces({
      driver,
      screens: () => connected,
      counts: (uuids) => counts.filter(({ uuid }) => uuids.includes(uuid)),
      isOnOtherDesktop: (id) => elsewhere.has(id),
    });
    open(1, ON_LEFT);
    elsewhere.add(1);
    backend.activate("LEFT:2");
    expect(frameOf(1)).toEqual(ON_LEFT);
  });

  it("forgets a closed window", () => {
    open(1, ON_LEFT);
    backend.activate("LEFT:2");
    driver.remove(1);
    expect(backend.desktopsOfWindow(1)).toEqual([]);
    // If the ID came back, it would be a new window.
    driver.add(1, { frame: ON_RIGHT });
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:1"]);
  });

  it("places a window again if its space's display has gone", () => {
    open(1, ON_RIGHT);
    connected = [LEFT];
    driver.update(1, { frame: ON_LEFT });
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
  });
});

describe("activate", () => {
  beforeEach(() => {
    open(1, ON_LEFT);
    open(2, rect(500, 400, 200, 100));
    open(3, ON_LEFT, { hidden: "minimized" });
    open(4, ON_LEFT, { hidden: "app-hidden" });
    open(5, ON_RIGHT);
    driver.calls = [];
  });

  it("parks the windows of the space it hides, past a corner away from the other display", () => {
    backend.activate("LEFT:2");
    expect(showing()).toEqual(["LEFT:2", "RIGHT:1"]);
    expect(frameOf(1)).toEqual(rect(-299, 799, 300, 200));
    expect(frameOf(2)).toEqual(rect(-199, 799, 200, 100));
    expect(frameOf(5)).toEqual(ON_RIGHT);
    expect(switches).toEqual(["LEFT:2"]);
  });

  it("leaves minimized and hidden windows on the space it hides", () => {
    backend.activate("LEFT:2");
    expect(called("setFrame")).toEqual([1, 2]);
    expect(backend.desktopsOfWindow(3)).toEqual(["LEFT:1"]);
    expect(backend.desktopsOfWindow(4)).toEqual(["LEFT:1"]);
  });

  it("puts back the frames of the space it shows", () => {
    backend.activate("LEFT:2");
    backend.activate("LEFT:1");
    expect(frameOf(1)).toEqual(ON_LEFT);
    expect(frameOf(2)).toEqual(rect(500, 400, 200, 100));
    expect(switches).toEqual(["LEFT:2", "LEFT:1"]);
  });

  it("parks before it shows", () => {
    void backend.moveWindow(5, "LEFT:2");
    driver.calls = [];
    backend.activate("LEFT:2");
    expect(called("setFrame")).toEqual([1, 2, 5]);
  });

  it("leaves a minimized window minimized when its space is shown", () => {
    backend.activate("LEFT:2");
    backend.activate("LEFT:1");
    expect(called("unminimize")).toEqual([]);
    expect(called("setFrame")).toEqual([1, 2, 1, 2]);
  });

  it("parks on the right display's own corner", () => {
    backend.activate("RIGHT:2");
    expect(frameOf(5)).toEqual(rect(1999, 799, 300, 200));
    expect(frameOf(1)).toEqual(ON_LEFT);
  });

  it("does nothing for a space that's already showing", () => {
    backend.activate("LEFT:1");
    expect(driver.calls).toEqual([]);
    expect(switches).toEqual([]);
  });

  it("does nothing for an unknown space", () => {
    backend.activate("LEFT:3");
    backend.activate("GONE:1");
    expect(showing()).toEqual(["LEFT:1", "RIGHT:1"]);
    expect(driver.calls).toEqual([]);
  });

  it("leaves windows it hasn't been asked about alone", () => {
    driver.add(9, { frame: ON_LEFT });
    backend.activate("LEFT:2");
    expect(frameOf(9)).toEqual(ON_LEFT);
  });
});

describe("moveWindow", () => {
  beforeEach(() => {
    open(1, ON_LEFT);
    driver.calls = [];
  });

  it("parks a window moved to a hidden space on its display", async () => {
    await backend.moveWindow(1, "LEFT:2");
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:2"]);
    expect(parked(1)).toBe(true);
    backend.activate("LEFT:2");
    expect(frameOf(1)).toEqual(ON_LEFT);
  });

  it("parks a window moved to a hidden space on another display", async () => {
    await backend.moveWindow(1, "RIGHT:2");
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:2"]);
    expect(frameOf(1)).toEqual(rect(1999, 799, 300, 200));
    backend.activate("RIGHT:2");
    expect(frameOf(1)).toEqual(rect(1100, 100, 300, 200));
  });

  it("moves a window to a showing space on another display", async () => {
    await backend.moveWindow(1, "RIGHT:1");
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:1"]);
    expect(frameOf(1)).toEqual(rect(1100, 100, 300, 200));
  });

  it("shows a parked window moved to a showing space", async () => {
    backend.activate("LEFT:2");
    await backend.moveWindow(1, "LEFT:2");
    expect(frameOf(1)).toEqual(ON_LEFT);
  });

  it("shows a parked window moved to a showing space on another display", async () => {
    backend.activate("LEFT:2");
    await backend.moveWindow(1, "RIGHT:1");
    expect(frameOf(1)).toEqual(rect(1100, 100, 300, 200));
  });

  it("leaves a parked window moved to another hidden space parked", async () => {
    await backend.moveWindow(1, "LEFT:2");
    driver.calls = [];
    await backend.moveWindow(1, "RIGHT:2");
    expect(driver.calls).toEqual([]);
    backend.activate("RIGHT:2");
    expect(frameOf(1)).toEqual(rect(1100, 100, 300, 200));
  });

  it("only reassigns a minimized window", async () => {
    driver.update(1, { hidden: "minimized" });
    await backend.moveWindow(1, "LEFT:2");
    expect(driver.calls).toEqual([]);
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:2"]);
  });

  it("does nothing for a window moved to the space it's on", async () => {
    await backend.moveWindow(1, "LEFT:1");
    expect(driver.calls).toEqual([]);
  });

  it("rejects an unknown space or window", async () => {
    await expect(backend.moveWindow(1, "LEFT:3")).rejects.toThrow("LEFT:3");
    await expect(backend.moveWindow(9, "LEFT:1")).rejects.toThrow("9");
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
  });

  it("puts a remembered frame from a display that's gone inside the space's own", async () => {
    await backend.moveWindow(1, "RIGHT:2");
    connected = [RIGHT];
    backend.activate("RIGHT:2");
    expect(frameOf(1)).toEqual(rect(1000, 100, 300, 200));
  });
});

describe("canPlaceWindowsOn", () => {
  it("is true only for showing spaces", () => {
    backend.activate("RIGHT:2");
    expect(
      ["LEFT:1", "LEFT:2", "RIGHT:1", "RIGHT:2", "LEFT:3"].map((ref) =>
        backend.canPlaceWindowsOn(ref),
      ),
    ).toEqual([true, false, false, true, false]);
  });
});

describe("focusedSpace", () => {
  it("is the focused window's space", () => {
    open(1, ON_RIGHT);
    driver.focusedId = 1;
    expect(backend.focusedSpace()).toBe("RIGHT:1");
  });

  it("is the space showing where a window it doesn't manage is", () => {
    backend.activate("RIGHT:2");
    driver.add(9, { frame: ON_RIGHT });
    driver.focusedId = 9;
    expect(backend.focusedSpace()).toBe("RIGHT:2");
  });

  it("is the space just shown, when focus stays with a parked window", () => {
    open(1, ON_RIGHT);
    driver.focusedId = 1;
    backend.activate("RIGHT:2");
    expect(backend.focusedSpace()).toBe("RIGHT:2");
  });

  it("is the space showing where the last switch was, after that", () => {
    backend.activate("RIGHT:2");
    backend.activate("LEFT:1");
    expect(backend.focusedSpace()).toBe("LEFT:1");
  });

  it("is the first display's showing space otherwise", () => {
    driver.focusedId = 0; // Finder's desktop
    expect(backend.focusedSpace()).toBe("LEFT:1");
  });

  it("is null with no displays", () => {
    connected = [];
    expect(backend.focusedSpace()).toBeNull();
  });
});

describe("restoreAll", () => {
  it("shows every window on the space showing on its display", async () => {
    open(1, ON_LEFT);
    open(2, ON_RIGHT);
    open(3, ON_RIGHT);
    await backend.moveWindow(1, "LEFT:2");
    backend.activate("RIGHT:2");
    backend.restoreAll();
    expect([1, 2, 3].map(frameOf)).toEqual([ON_LEFT, ON_RIGHT, ON_RIGHT]);
    expect([1, 2, 3].map((id) => backend.desktopsOfWindow(id))).toEqual([
      ["LEFT:1"],
      ["RIGHT:2"],
      ["RIGHT:2"],
    ]);
  });

  it("moves a window you minimized to the showing space, still minimized", async () => {
    open(1, ON_LEFT, { hidden: "minimized" });
    await backend.moveWindow(1, "LEFT:2");
    backend.restoreAll();
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
    expect(called("unminimize")).toEqual([]);
  });

  it("puts a window whose display has gone on the first display", async () => {
    open(1, ON_RIGHT);
    await backend.moveWindow(1, "RIGHT:2");
    connected = [LEFT];
    backend.restoreAll();
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
    expect(parked(1)).toBe(false);
  });

  it("leaves windows that are already showing alone", () => {
    open(1, ON_LEFT);
    driver.calls = [];
    backend.restoreAll();
    expect(driver.calls).toEqual([]);
  });
});

describe("a window that won't park", () => {
  beforeEach(() => {
    open(1, ON_LEFT, { immovable: true, appName: "Stubborn" });
    open(2, ON_LEFT, { immovable: true, appName: "Stubborn" });
    open(3, ON_LEFT, { hidden: "minimized" });
    driver.calls = [];
  });

  it("is minimized instead, and logged once per app", () => {
    backend.activate("LEFT:2");
    expect(called("minimize")).toEqual([1, 2]);
    expect(driver.snapshot(1)?.hidden).toBe("minimized");
    expect(backend.isParkedByMinimizing(1)).toBe(true);
    expect(backend.isParkedByMinimizing(3)).toBe(false);
    expect(logs).toEqual([
      "a window of Stubborn wouldn't park, so it's minimized instead",
    ]);
  });

  it("is put back first, in case it moved somewhere else", () => {
    backend.activate("LEFT:2");
    expect(driver.calls.slice(0, 3)).toEqual([
      { method: "setFrame", id: 1, frame: rect(-299, 799, 300, 200) },
      { method: "setFrame", id: 1, frame: ON_LEFT },
      { method: "minimize", id: 1 },
    ]);
  });

  it("is unminimized when its space is shown, while one you minimized isn't", () => {
    backend.activate("LEFT:2");
    backend.activate("LEFT:1");
    expect(called("unminimize")).toEqual([1, 2]);
    expect(driver.snapshot(1)?.hidden).toBeUndefined();
    expect(driver.snapshot(3)?.hidden).toBe("minimized");
    expect(backend.isParkedByMinimizing(1)).toBe(false);
  });

  it("stays on its space, though it's hidden", () => {
    backend.activate("LEFT:2");
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:1"]);
  });

  it("is unminimized by restoreAll", () => {
    backend.activate("LEFT:2");
    backend.restoreAll();
    expect(called("unminimize")).toEqual([1, 2]);
    expect(backend.desktopsOfWindow(1)).toEqual(["LEFT:2"]);
  });

  it("is moved and unminimized when moved to a showing space", async () => {
    backend.activate("LEFT:2");
    driver.update(1, { immovable: false });
    driver.calls = [];
    await backend.moveWindow(1, "RIGHT:1");
    expect(driver.calls).toEqual([
      { method: "setFrame", id: 1, frame: rect(1100, 100, 300, 200) },
      { method: "unminimize", id: 1 },
    ]);
    expect(backend.desktopsOfWindow(1)).toEqual(["RIGHT:1"]);
  });
});

describe("saving and recovering", () => {
  /** The TWM's spaces, with these windows tiled on each. */
  function spaces(windows: Record<string, number[]>) {
    return Object.fromEntries(
      Object.entries(windows).map(([ref, ids]) => {
        const state = createSpace(stack());
        for (const id of ids) appendWindow(state, id);
        return [ref, state];
      }),
    );
  }

  /** A new backend, as after a reload, that carries on from this one. */
  function reload(): VirtualSpaces {
    const saved = JSON.parse(JSON.stringify(backend.save())) as VirtualState;
    backend = new VirtualSpaces({
      driver,
      screens: () => connected,
      counts: (uuids) => counts.filter(({ uuid }) => uuids.includes(uuid)),
      log: (message) => logs.push(message),
    });
    backend.load(saved);
    return backend;
  }

  beforeEach(async () => {
    open(1, ON_LEFT);
    open(2, ON_LEFT);
    open(3, ON_RIGHT);
    open(4, ON_LEFT, { immovable: true });
    await backend.moveWindow(2, "LEFT:2");
    await backend.moveWindow(4, "LEFT:2");
    backend.activate("RIGHT:2");
    driver.calls = [];
  });

  it("saves what's showing on each set of displays, and what it parked", () => {
    expect(backend.save()).toEqual({
      showing: { "LEFT,RIGHT": { RIGHT: 2 } },
      frames: { "2": ON_LEFT, "3": ON_RIGHT },
      minimized: [4],
    });
  });

  it("carries on after a reload, leaving windows where they are", () => {
    reload().recover(
      spaces({ "LEFT:1": [1], "LEFT:2": [2, 4], "RIGHT:1": [3] }),
      [1, 2, 3, 4],
    );
    expect(driver.calls).toEqual([]);
    expect(showing()).toEqual(["LEFT:1", "RIGHT:2"]);
    expect([1, 2, 3, 4].map((id) => backend.desktopsOfWindow(id))).toEqual([
      ["LEFT:1"],
      ["LEFT:2"],
      ["RIGHT:1"],
      ["LEFT:2"],
    ]);
    expect(backend.isParkedByMinimizing(4)).toBe(true);
    backend.activate("RIGHT:1");
    expect(frameOf(3)).toEqual(ON_RIGHT);
  });

  it("parks a window listed on a hidden space that was shown meanwhile", () => {
    reload();
    driver.update(3, { frame: ON_RIGHT });
    backend.recover(spaces({ "RIGHT:1": [3] }), [3]);
    expect(parked(3)).toBe(true);
    backend.activate("RIGHT:1");
    expect(frameOf(3)).toEqual(ON_RIGHT);
  });

  it("shows a window listed on a showing space that's still parked", () => {
    reload().recover(spaces({ "LEFT:1": [2] }), [2]);
    expect(frameOf(2)).toEqual(ON_LEFT);
    expect(backend.desktopsOfWindow(2)).toEqual(["LEFT:1"]);
  });

  it("shows a parked window that isn't listed, as after a crash", () => {
    reload().recover(spaces({}), [1, 2, 3, 4]);
    expect(frameOf(2)).toEqual(ON_LEFT);
    expect(frameOf(3)).toEqual(ON_RIGHT);
    expect(called("unminimize")).toEqual([4]);
    expect(frameOf(1)).toEqual(ON_LEFT);
    // Then it's placed as a new window would be.
    expect(backend.desktopsOfWindow(3)).toEqual(["RIGHT:2"]);
  });

  it("shows a parked window it knows nothing of, inside the display it's parked at", () => {
    const fresh = new VirtualSpaces({
      driver,
      screens: () => connected,
      counts: (uuids) => counts.filter(({ uuid }) => uuids.includes(uuid)),
    });
    fresh.recover(spaces({}), [3]);
    expect(frameOf(3)).toEqual(rect(1700, 600, 300, 200));
  });

  it("shows the windows of a space that a config change dropped", () => {
    counts = [
      { uuid: "LEFT", spaces: 1 },
      { uuid: "RIGHT", spaces: 1 },
    ];
    reload().recover(spaces({ "LEFT:2": [2], "RIGHT:2": [] }), [2, 3]);
    expect(showing()).toEqual(["LEFT:1", "RIGHT:1"]);
    expect(frameOf(2)).toEqual(ON_LEFT);
    expect(frameOf(3)).toEqual(ON_RIGHT);
  });

  it("keeps what it knows of windows parked on a display that's gone", () => {
    connected = [LEFT];
    expect(backend.desktopsOfWindow(3)).toEqual([]);
    connected = [LEFT, RIGHT];
    backend.recover(spaces({ "RIGHT:1": [3] }), [3]);
    backend.activate("RIGHT:1");
    expect(frameOf(3)).toEqual(ON_RIGHT);
  });

  it("shows windows parked on a display that's gone, and parks them again when it's back", () => {
    connected = [LEFT];
    backend.recover(spaces({ "LEFT:1": [1] }), [1, 3]);
    // At the edge nearest where it was.
    expect(frameOf(3)).toEqual(rect(700, 100, 300, 200));
    connected = [LEFT, RIGHT];
    backend.recover(spaces({ "RIGHT:1": [3] }), [3]);
    expect(parked(3)).toBe(true);
    backend.activate("RIGHT:1");
    expect(frameOf(3)).toEqual(rect(1700, 100, 300, 200));
  });

  it("remembers what's showing for each set of displays", () => {
    connected = [LEFT];
    backend.activate("LEFT:2");
    connected = [LEFT, RIGHT];
    expect(showing()).toEqual(["LEFT:1", "RIGHT:2"]);
    connected = [LEFT];
    expect(showing()).toEqual(["LEFT:2"]);
  });

  it("restores windows parked on a display that's gone", () => {
    connected = [LEFT];
    backend.desktopsOfWindow(3);
    backend.restoreAll();
    expect(parked(3)).toBe(false);
  });
});
