import { describe, expect, it } from "vitest";

import type { Orientation, Rect } from "../types";
import type { Arrangement, LayoutContext } from "./layout";
import { frontIndex, stack } from "./stack";

const rect: Rect = { x: 10, y: 30, w: 600, h: 400 };

/** A context with one window per focus rank, and a peek of 32. */
function context(
  focusRank: number[],
  orientation: Orientation = "horizontal",
): LayoutContext<{ orientation: Orientation }> {
  return {
    ids: focusRank.map((_, i) => 101 + i),
    rect,
    params: { orientation },
    focusRank,
    settings: { gap: 10, peek: 32, minSize: 48 },
  };
}

/** Arranges `n` windows with window `front` focused. */
function arrange(
  n: number,
  front: number,
  orientation?: Orientation,
): Arrangement {
  const focusRank = Array.from({ length: n }, (_, i) =>
    i === front ? 0 : Infinity,
  );
  return stack.arrange(context(focusRank, orientation));
}

describe("frontIndex", () => {
  it("picks the lowest focus rank", () => {
    expect(frontIndex([2, 0, 1])).toBe(1);
    expect(frontIndex([Infinity, Infinity, 4])).toBe(2);
  });

  it("picks the first of a tie", () => {
    expect(frontIndex([3, 1, 1])).toBe(1);
  });

  it("picks the first window when none has been focused", () => {
    expect(frontIndex([Infinity, Infinity])).toBe(0);
  });
});

describe("stack.arrange", () => {
  it("returns nothing for no windows", () => {
    expect(arrange(0, 0)).toEqual({ frames: [], raiseOrders: [] });
  });

  it("gives a single window the whole rect", () => {
    expect(arrange(1, 0)).toEqual({ frames: [rect], raiseOrders: [] });
    expect(arrange(1, 0, "vertical").frames).toEqual([rect]);
  });

  it("puts each window a strip further along than the one before", () => {
    expect(arrange(3, 0).frames).toEqual([
      { x: 10, y: 30, w: 536, h: 400 },
      { x: 42, y: 30, w: 536, h: 400 },
      { x: 74, y: 30, w: 536, h: 400 },
    ]);
  });

  it("puts the strips at the top and bottom when vertical", () => {
    expect(arrange(3, 0, "vertical").frames).toEqual([
      { x: 10, y: 30, w: 600, h: 336 },
      { x: 10, y: 62, w: 600, h: 336 },
      { x: 10, y: 94, w: 600, h: 336 },
    ]);
  });

  it("puts windows in the same place whichever is in front", () => {
    const { frames } = arrange(4, 0);
    for (const front of [1, 2, 3]) {
      expect(arrange(4, front).frames).toEqual(frames);
    }
  });

  it("narrows the strips when the rect is too small for them", () => {
    const ctx = context([1, 0, 2]);
    const small = (w: number): Rect[] =>
      stack.arrange({ ...ctx, rect: { ...rect, w } }).frames;
    expect(small(88).map(({ x, w }) => [x, w])).toEqual([
      [10, 48],
      [30, 48],
      [50, 48],
    ]);
    expect(small(40).map(({ x, w }) => [x, w])).toEqual([
      [10, 40],
      [10, 40],
      [10, 40],
    ]);
  });

  it("raises each side's windows nearest the front one last", () => {
    expect(arrange(5, 0).raiseOrders).toEqual([[4, 3, 2, 1, 0]]);
    expect(arrange(5, 4).raiseOrders).toEqual([[0, 1, 2, 3, 4]]);
    expect(arrange(5, 2).raiseOrders).toEqual([
      [0, 1, 2],
      [4, 3, 2],
    ]);
  });
});

describe("stack.neighbor", () => {
  it("goes to the previous or next window along the axis", () => {
    const ctx = context([0, 1, 2]);
    expect(stack.neighbor(ctx, 1, "left")).toBe(0);
    expect(stack.neighbor(ctx, 1, "right")).toBe(2);
    const vertical = context([0, 1, 2], "vertical");
    expect(stack.neighbor(vertical, 1, "up")).toBe(0);
    expect(stack.neighbor(vertical, 1, "down")).toBe(2);
  });

  it("finds nothing past either end or across the axis", () => {
    const ctx = context([0, 1, 2]);
    expect(stack.neighbor(ctx, 0, "left")).toBeNull();
    expect(stack.neighbor(ctx, 2, "right")).toBeNull();
    expect(stack.neighbor(ctx, 1, "up")).toBeNull();
    expect(stack.neighbor(ctx, 1, "down")).toBeNull();
  });
});

describe("stack", () => {
  it("swaps its orientation when flipped", () => {
    expect(stack.flipOrientation?.({ orientation: "horizontal" })).toEqual({
      orientation: "vertical",
    });
    expect(stack.flipOrientation?.({ orientation: "vertical" })).toEqual({
      orientation: "horizontal",
    });
  });

  it("can't be resized or grown", () => {
    expect(stack).not.toHaveProperty("resize");
    expect(stack).not.toHaveProperty("grow");
  });
});
