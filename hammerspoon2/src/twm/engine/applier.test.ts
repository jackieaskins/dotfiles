import { beforeEach, describe, expect, it } from "vitest";

import { FrameApplier } from "./applier";
import { FakeDriver } from "./fake-driver";
import type { Rect } from "./types";

const A: Rect = { x: 0, y: 0, w: 400, h: 300 };
const B: Rect = { x: 400, y: 0, w: 400, h: 300 };
const C: Rect = { x: 800, y: 0, w: 400, h: 300 };
/** What windows are laid out in. */
const BOUNDS: Rect = { x: 0, y: 0, w: 1200, h: 800 };

let driver: FakeDriver;
let applier: FrameApplier;
let time: number;
/** Calls the applier has delayed. */
let delayed: (() => void)[];

beforeEach(() => {
  time = 0;
  delayed = [];
  driver = new FakeDriver();
  applier = new FrameApplier(driver, () => time, delay);
  for (const id of [1, 2, 3]) driver.add(id);
});

function delay(_: number, callback: () => void): void {
  delayed.push(callback);
}

/** Runs the calls delayed so far, but not any that those delay in turn. */
function wait(): void {
  for (const callback of delayed.splice(0)) callback();
}

function place(frames: Record<number, Rect>): void {
  applier.apply([
    {
      frames: new Map(
        Object.entries(frames).map(([id, frame]) => [Number(id), frame]),
      ),
      raiseOrders: [],
      bounds: BOUNDS,
      isShowing: true,
    },
  ]);
}

/** Starts a pass, which raises the first window and queues the rest. */
function startRaising(...order: number[]): void {
  applier.apply([
    {
      frames: new Map(),
      raiseOrders: [order],
      bounds: BOUNDS,
      isShowing: true,
    },
  ]);
}

function raise(...order: number[]): void {
  startRaising(...order);
  finishRaising();
}

function finishRaising(): void {
  while (delayed.length > 0) wait();
}

/** The IDs passed to `method` since the last time this was called. */
function takeCalls(method: "setFrame" | "raise"): number[] {
  const ids = driver.calls
    .filter((call) => call.method === method)
    .map(({ id }) => id);
  driver.calls = [];
  return ids;
}

describe("placing windows", () => {
  it("moves each window to its frame", () => {
    place({ 1: A, 2: B });
    expect(driver.getFrame(1)).toEqual(A);
    expect(driver.getFrame(2)).toEqual(B);
  });

  it("keeps each space's windows inside its own bounds", () => {
    const right: Rect = { x: 1200, y: 0, w: 1200, h: 800 };
    for (const id of [1, 2]) driver.update(id, { minSize: { w: 600, h: 0 } });
    applier.apply([
      {
        frames: new Map([[1, C]]),
        raiseOrders: [],
        bounds: BOUNDS,
        isShowing: true,
      },
      {
        frames: new Map([[2, { ...C, x: 2000 }]]),
        raiseOrders: [],
        bounds: right,
        isShowing: true,
      },
    ]);
    expect(driver.getFrame(1)?.x).toBe(600);
    expect(driver.getFrame(2)?.x).toBe(1800);
  });

  it("leaves a window that's already in place", () => {
    driver.update(1, { frame: A });
    place({ 1: A });
    expect(takeCalls("setFrame")).toEqual([]);
  });

  it("only moves windows whose frames changed", () => {
    place({ 1: A, 2: B });
    takeCalls("setFrame");
    place({ 1: A, 2: C });
    expect(takeCalls("setFrame")).toEqual([2]);
  });

  it("ignores changes of up to a point, but not their sum", () => {
    place({ 1: A });
    takeCalls("setFrame");
    place({ 1: { ...A, x: 0.8 } });
    expect(takeCalls("setFrame")).toEqual([]);
    place({ 1: { ...A, x: 1.6 } });
    expect(takeCalls("setFrame")).toEqual([1]);
  });

  it("doesn't ask again for a frame that was refused", () => {
    driver.update(1, { minSize: { w: 500, h: 0 } });
    place({ 1: A });
    expect(takeCalls("setFrame")).toEqual([1]);
    place({ 1: A });
    expect(takeCalls("setFrame")).toEqual([]);
    place({ 1: B });
    expect(takeCalls("setFrame")).toEqual([1]);
  });

  it("keeps a window that's too big for its frame inside the bounds", () => {
    driver.update(1, { minSize: { w: 600, h: 0 } });
    driver.update(2, { minSize: { w: 0, h: 700 } });
    place({ 1: C, 2: { x: 0, y: 500, w: 400, h: 300 } });
    expect(driver.getFrame(1)).toEqual({ ...C, x: 600, w: 600 });
    expect(driver.getFrame(2)).toEqual({ x: 0, y: 100, w: 400, h: 700 });
    expect(takeCalls("setFrame")).toEqual([1, 1, 2, 2]);

    // Nor does it move it out again.
    place({ 1: C });
    expect(takeCalls("setFrame")).toEqual([]);
    expect(applier.isEcho(1, { ...C, x: 600, w: 600 })).toBe(true);
  });

  describe("with a window that would end up mostly outside the bounds", () => {
    const narrow = { ...C, x: 1100, w: 100 };
    const inside = { ...C, x: 600, w: 600 };

    /** Where the window has been put, in order. */
    const positions = () =>
      driver.calls.map((call) => call.method === "setFrame" && call.frame.x);

    beforeEach(() => {
      driver.update(1, { frame: inside, minSize: { w: 600, h: 0 } });
    });

    it("never puts it there, even if its minimum size isn't known", () => {
      place({ 1: narrow });
      expect(positions()).toEqual([600]);
      expect(driver.getFrame(1)).toEqual(inside);
    });

    it("never puts it there once its minimum size is known", () => {
      place({ 1: { ...C, x: 700, w: 500 } });
      expect(positions()).toEqual([700, 600]);

      driver.calls = [];
      place({ 1: { ...C, x: 800 } });
      place({ 1: narrow });
      applier.noteMoved(1, { ...A, w: 700 });
      place({ 1: narrow });
      expect(positions()).toEqual([600, 600, 600]);
    });

    it("puts it there once it gets small enough", () => {
      driver.update(1, { minSize: undefined });
      place({ 1: narrow });
      expect(positions()).toEqual([600, 1100]);
      expect(driver.getFrame(1)).toEqual(narrow);
    });

    it("doesn't go by a minimum size that turned out to be wrong", () => {
      place({ 1: narrow });
      driver.update(1, { minSize: undefined });
      place({ 1: C });
      driver.calls = [];
      place({ 1: { ...C, x: 900, w: 300 } });
      expect(positions()).toEqual([900]);
    });
  });

  it("leaves a window that's too big but inside the bounds", () => {
    driver.update(1, { minSize: { w: 600, h: 0 } });
    place({ 1: B });
    expect(driver.getFrame(1)).toEqual({ ...B, w: 600 });
    expect(takeCalls("setFrame")).toEqual([1]);
  });

  it("puts a window that's too big for the bounds at their start", () => {
    driver.update(1, { minSize: { w: 1500, h: 0 } });
    place({ 1: C });
    expect(driver.getFrame(1)).toEqual({ ...C, x: 0, w: 1500 });
  });

  it("doesn't move a window that was only slow to get smaller", () => {
    driver.update(1, { minSize: { w: 600, h: 0 } });
    const getFrame = driver.getFrame.bind(driver);
    driver.getFrame = (id) => {
      const frame = getFrame(id);
      if (driver.calls.length > 0) driver.update(id, { minSize: undefined });
      return frame;
    };
    place({ 1: C });
    expect(getFrame(1)).toEqual(C);
  });

  describe("settling minimum sizes", () => {
    let found: number;

    beforeEach(() => {
      found = 0;
      applier.onMinSize = () => found++;
      driver.update(1, { minSize: { w: 500, h: 0 } });
      place({ 1: A, 2: B });
    });

    it("waits to see that a window stays too big", () => {
      expect(applier.settledMinSizes.get(1)?.w).toBeUndefined();
      wait();
      expect(applier.settledMinSizes.get(1)).toEqual({ w: 500 });
      expect(applier.settledMinSizes.get(2) ?? {}).toEqual({});
      expect(found).toBe(1);

      place({ 1: B });
      expect(delayed).toEqual([]);
    });

    it("ignores a window that was only slow to get smaller", () => {
      driver.update(1, { frame: A });
      wait();
      expect(applier.settledMinSizes.get(1) ?? {}).toEqual({});
      expect(found).toBe(0);
    });

    it("ignores a window that has closed", () => {
      driver.remove(1);
      wait();
      expect(found).toBe(0);
    });

    it("drops the size of a window that gets smaller after all", () => {
      wait();
      applier.noteMoved(1, A);
      expect(applier.settledMinSizes.get(1)).toEqual({});
    });

    it("drops the size of a window that's forgotten", () => {
      wait();
      applier.forget(1);
      expect(applier.settledMinSizes.get(1)).toBeUndefined();
    });
  });

  it("moves a window back after something else moved it", () => {
    place({ 1: A });
    driver.update(1, { frame: C });
    applier.noteMoved(1, C);
    takeCalls("setFrame");
    place({ 1: A });
    expect(takeCalls("setFrame")).toEqual([1]);
    expect(driver.getFrame(1)).toEqual(A);
  });

  it("asks again for a refused frame after something else moved it", () => {
    driver.update(1, { minSize: { w: 500, h: 0 } });
    place({ 1: A });
    applier.noteMoved(1, C);
    takeCalls("setFrame");
    place({ 1: A });
    place({ 1: A });
    expect(takeCalls("setFrame")).toEqual([1]);
  });

  it("leaves an accepted window until it's to go somewhere else", () => {
    place({ 1: A });
    driver.update(1, { frame: C });
    applier.accept(1, C);
    place({ 1: A });
    expect(driver.getFrame(1)).toEqual(C);
    expect(applier.isAccepted(1)).toBe(true);

    place({ 1: B });
    expect(driver.getFrame(1)).toEqual(B);
    expect(applier.isAccepted(1)).toBe(false);
  });

  it("carries on past a window that has gone", () => {
    driver.remove(1);
    place({ 1: A, 2: B });
    expect(driver.getFrame(2)).toEqual(B);

    driver.remove(2);
    place({ 1: A, 2: C, 3: A });
    expect(driver.getFrame(3)).toEqual(A);
  });

  it("starts afresh with a forgotten window", () => {
    place({ 1: A });
    applier.forget(1);
    driver.update(1, { frame: C });
    place({ 1: A });
    expect(driver.getFrame(1)).toEqual(A);
  });
});

describe("isEcho", () => {
  it("is true at the window's frame, for a second", () => {
    place({ 1: A });
    expect(applier.isEcho(1, { ...A, x: 1 })).toBe(true);
    time = 999;
    expect(applier.isEcho(1, A)).toBe(true);
    time = 1000;
    expect(applier.isEcho(1, A)).toBe(false);
  });

  it("counts from the end of the pass", () => {
    // Each call takes 600 ms.
    const slow = new FakeDriver();
    slow.add(1);
    slow.add(2);
    const setFrame = slow.setFrame.bind(slow);
    slow.setFrame = (id, frame) => {
      time += 600;
      return setFrame(id, frame);
    };
    applier = new FrameApplier(slow, () => time, delay);

    place({ 1: A, 2: B });
    time += 900;
    expect(applier.isEcho(1, A)).toBe(true);
  });

  it("is false at any other frame", () => {
    place({ 1: A });
    expect(applier.isEcho(1, B)).toBe(false);
  });

  it("expects the frame the window got, not the one it refused", () => {
    driver.update(1, { minSize: { w: 500, h: 0 } });
    place({ 1: A });
    expect(applier.isEcho(1, { ...A, w: 500 })).toBe(true);
    expect(applier.isEcho(1, A)).toBe(false);
  });

  it("is false for an unknown or forgotten window", () => {
    place({ 1: A });
    applier.forget(1);
    expect(applier.isEcho(1, A)).toBe(false);
    expect(applier.isEcho(2, A)).toBe(false);
  });
});

describe("raising windows", () => {
  it("raises every window in order the first time", () => {
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([1, 2, 3]);
  });

  it("does nothing if the order is the same", () => {
    raise(1, 2, 3);
    takeCalls("raise");
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([]);
  });

  it("only raises windows that have to move up", () => {
    raise(1, 2, 3);
    takeCalls("raise");
    raise(1, 3, 2);
    expect(takeCalls("raise")).toEqual([2]);
    raise(2, 1, 3);
    expect(takeCalls("raise")).toEqual([1, 3]);
  });

  it("only raises a window added on top", () => {
    raise(1, 2);
    takeCalls("raise");
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([3]);
  });

  it("does nothing when a window goes away", () => {
    raise(1, 2, 3);
    takeCalls("raise");
    applier.forget(2);
    raise(1, 3);
    expect(takeCalls("raise")).toEqual([]);
  });

  it("raises a window that comes back, and those above it", () => {
    raise(1, 2, 3);
    raise(1, 3);
    takeCalls("raise");
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("raises a window in several orders above them all", () => {
    applier.apply([
      {
        frames: new Map(),
        raiseOrders: [
          [1, 2],
          [3, 2],
        ],
        bounds: BOUNDS,
        isShowing: true,
      },
    ]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([1, 3, 2]);
  });

  it("leaves one order alone when only another changes", () => {
    for (const id of [4, 5]) driver.add(id);
    /** Raises a stack's windows, with one of them in front. */
    const raiseStack = (before: number[], after: number[]) => {
      applier.apply([
        {
          frames: new Map(),
          raiseOrders: [before, after],
          bounds: BOUNDS,
          isShowing: true,
        },
      ]);
      finishRaising();
      return takeCalls("raise");
    };
    raiseStack([1, 2], [5, 4, 3, 2]);
    expect(raiseStack([1, 2, 3], [5, 4, 3])).toEqual([3]);
    expect(raiseStack([1, 2, 3, 4, 5], [5])).toEqual([4, 5]);
    expect(raiseStack([1, 2, 3], [5, 4, 3])).toEqual([4, 3]);
  });

  it("raises every space's windows", () => {
    applier.apply([
      {
        frames: new Map(),
        raiseOrders: [[1, 2]],
        bounds: BOUNDS,
        isShowing: true,
      },
      {
        frames: new Map(),
        raiseOrders: [[3]],
        bounds: BOUNDS,
        isShowing: true,
      },
    ]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([1, 2, 3]);
  });

  it("waits between raises", () => {
    startRaising(1, 2, 3);
    expect(takeCalls("raise")).toEqual([1]);
    wait();
    expect(takeCalls("raise")).toEqual([2]);
    wait();
    expect(takeCalls("raise")).toEqual([3]);
    wait();
    expect(takeCalls("raise")).toEqual([]);
    expect(delayed).toEqual([]);
  });

  it("carries on if a pass asks for the same order", () => {
    startRaising(1, 2, 3);
    startRaising(1, 2, 3);
    expect(takeCalls("raise")).toEqual([1]);
    wait();
    startRaising(1, 2, 3);
    wait();
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("drops queued raises when a pass changes the order", () => {
    startRaising(1, 2, 3);
    startRaising(3, 1, 2);
    expect(takeCalls("raise")).toEqual([1]);
    raise(3, 1, 2);
    expect(takeCalls("raise")).toEqual([3, 1, 2]);
  });

  it("waits after the last raise of one pass before the next one's", () => {
    startRaising(1);
    startRaising(1, 2);
    expect(takeCalls("raise")).toEqual([1]);
    wait();
    expect(takeCalls("raise")).toEqual([2]);
  });

  it("doesn't raise a queued window that was forgotten", () => {
    startRaising(1, 2, 3);
    applier.forget(2);
    wait();
    expect(takeCalls("raise")).toEqual([1, 3]);
  });
});

describe("raising windows that are already in some order", () => {
  it("does nothing if it's the right one", () => {
    driver.stacking = [1, 9, 2, 3];
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([]);
  });

  it("only raises those that have to move up", () => {
    driver.stacking = [2, 1, 3];
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("raises one whose place isn't known, and those above it", () => {
    driver.stacking = [1, 3];
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("goes by the order once a new window is added", () => {
    raise(1, 2);
    takeCalls("raise");
    driver.stacking = [2, 1, 3];
    raise(1, 2, 3);
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("doesn't go by it while windows are being raised", () => {
    startRaising(1, 2);
    driver.stacking = [1, 2, 3];
    startRaising(1, 2, 3);
    finishRaising();
    expect(takeCalls("raise")).toEqual([1, 2, 3]);
  });

  it("does nothing after everything was forgotten, either", () => {
    raise(1, 2);
    takeCalls("raise");
    applier.forgetPlaces();
    driver.stacking = [1, 2];
    raise(1, 2);
    expect(takeCalls("raise")).toEqual([]);
  });
});

describe("hidden spaces", () => {
  const D: Rect = { ...A, y: 400 };

  /** Applies a stack on a showing space and another on a hidden one. */
  function applyBoth(showing: number[], hidden: number[]): void {
    const arrange = (order: number[], frame: Rect, isShowing: boolean) => ({
      frames: new Map(order.map((id) => [id, frame])),
      raiseOrders: [order],
      bounds: BOUNDS,
      isShowing,
    });
    // The hidden one first, since the order they're given in doesn't matter.
    applier.apply([arrange(hidden, D, false), arrange(showing, A, true)]);
  }

  it("are placed last, and not raised", () => {
    applyBoth([1], [2, 3]);
    finishRaising();
    const calls = driver.calls.map(({ method, id }) => [method, id]);
    expect(calls).toEqual([
      ["setFrame", 1],
      ["raise", 1],
      ["setFrame", 2],
      ["setFrame", 3],
    ]);
  });

  it("are raised once they're showing", () => {
    applyBoth([1], [2, 3]);
    finishRaising();
    takeCalls("raise");
    applyBoth([2, 3], [1]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([2, 3]);
  });

  it("keep their stacking order", () => {
    applyBoth([2, 3], [1]);
    finishRaising();
    applyBoth([1], [2, 3]);
    finishRaising();
    takeCalls("raise");
    applyBoth([2, 3], [1]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([]);
    applyBoth([1], [3, 2]);
    applyBoth([3, 2], [1]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([2]);
  });

  it("stop raises that are still queued", () => {
    applyBoth([2, 3], [1]);
    takeCalls("raise");
    applyBoth([1], [2, 3]);
    finishRaising();
    expect(takeCalls("raise")).toEqual([1]);
  });

  it("have windows tried again until they can be reached", () => {
    driver.remove(2);
    applyBoth([1], [2]);
    driver.add(2);
    applyBoth([1], [2]);
    expect(driver.getFrame(2)).toEqual(D);
  });
});

describe("forgetPlaces", () => {
  it("places and raises windows again, wherever they are", () => {
    place({ 1: A });
    driver.update(1, { frame: B });
    place({ 1: A });
    expect(driver.getFrame(1)).toEqual(B);
    applier.forgetPlaces();
    place({ 1: A });
    expect(driver.getFrame(1)).toEqual(A);

    raise(1, 2);
    applier.forgetPlaces();
    takeCalls("raise");
    raise(1, 2);
    expect(takeCalls("raise")).not.toEqual([]);
  });
});
