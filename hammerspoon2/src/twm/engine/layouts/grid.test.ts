import { describe, expect, it } from "vitest";

import type { Direction, GridParams } from "../types";
import { grid } from "./grid";
import type { LayoutContext } from "./layout";

/** A context with `n` windows in a 620 × 410 rect, gap 10. */
function context(n: number, columns?: number): LayoutContext<GridParams> {
  const ids = Array.from({ length: n }, (_, i) => 101 + i);
  return {
    ids,
    rect: { x: 10, y: 30, w: 620, h: 410 },
    params: columns === undefined ? {} : { columns },
    focusRank: ids.map(() => Infinity),
    settings: { gap: 10, peek: 32, minSize: 48 },
  };
}

/** The frames as [x, y, w, h]. */
const frames = (n: number, columns?: number): number[][] =>
  grid
    .arrange(context(n, columns))
    .frames.map(({ x, y, w, h }) => [x, y, w, h]);

/** The number of windows in each row, read back from the frames. */
function rows(n: number, columns?: number): number[] {
  const counts = new Map<number, number>();
  for (const { y } of grid.arrange(context(n, columns)).frames) {
    counts.set(y, (counts.get(y) ?? 0) + 1);
  }
  return [...counts.values()];
}

/** Each window's neighbor in one direction. */
const neighbors = (
  n: number,
  dir: Direction,
  columns?: number,
): (number | null)[] => {
  const ctx = context(n, columns);
  return ctx.ids.map((_, i) => grid.neighbor(ctx, i, dir));
};

describe("grid.arrange", () => {
  it("returns nothing for no windows", () => {
    expect(grid.arrange(context(0))).toEqual({ frames: [], raiseOrders: [] });
  });

  it("gives a single window the whole rect", () => {
    expect(frames(1)).toEqual([[10, 30, 620, 410]]);
  });

  it("puts two windows side by side", () => {
    expect(frames(2)).toEqual([
      [10, 30, 305, 410],
      [325, 30, 305, 410],
    ]);
  });

  it("widens the windows of a short last row", () => {
    expect(frames(3)).toEqual([
      [10, 30, 305, 200],
      [325, 30, 305, 200],
      [10, 240, 620, 200],
    ]);
    expect(frames(5)).toEqual([
      [10, 30, 200, 200],
      [220, 30, 200, 200],
      [430, 30, 200, 200],
      [10, 240, 305, 200],
      [325, 240, 305, 200],
    ]);
  });

  it("makes full rows even", () => {
    expect(frames(4)).toEqual([
      [10, 30, 305, 200],
      [325, 30, 305, 200],
      [10, 240, 305, 200],
      [325, 240, 305, 200],
    ]);
  });

  it("uses ⌈√n⌉ columns by default", () => {
    expect([1, 2, 3, 4, 5, 7].map((n) => rows(n))).toEqual([
      [1],
      [2],
      [2, 1],
      [2, 2],
      [3, 2],
      [3, 3, 1],
    ]);
  });

  it("uses the number of columns it's given", () => {
    expect(rows(5, 2)).toEqual([2, 2, 1]);
    expect(rows(3, 1)).toEqual([1, 1, 1]);
  });

  it("makes one full row when there are more columns than windows", () => {
    expect(frames(2, 5)).toEqual(frames(2, 2));
  });

  it("treats fewer than one column as one", () => {
    expect(rows(2, 0)).toEqual([1, 1]);
  });

  it("doesn't need its windows raised", () => {
    expect(grid.arrange(context(3)).raiseOrders).toEqual([]);
  });
});

describe("grid.neighbor", () => {
  it("stays within the row going left and right", () => {
    // 0 1 2
    // 3  4
    expect(neighbors(5, "left")).toEqual([null, 0, 1, null, 3]);
    expect(neighbors(5, "right")).toEqual([1, 2, null, 4, null]);
  });

  it("goes straight up and down between full rows", () => {
    expect(neighbors(4, "up")).toEqual([null, null, 0, 1]);
    expect(neighbors(4, "down")).toEqual([2, 3, null, null]);
  });

  it("goes to the closest center into and out of a short last row", () => {
    // 0 1 2 3
    // 4  5  6
    expect(neighbors(7, "down", 4)).toEqual([4, 5, 5, 6, null, null, null]);
    expect(neighbors(7, "up", 4)).toEqual([null, null, null, null, 0, 1, 3]);
  });

  it("breaks ties towards the lower index", () => {
    // 1 is halfway between 3 and 4.
    expect(neighbors(5, "down")).toEqual([3, 3, 4, null, null]);
    // 2 is halfway between 0 and 1.
    expect(neighbors(3, "up")).toEqual([null, null, 0]);
  });

  it("goes to and from a single wide window", () => {
    // 0 1 2
    // 3 4 5
    //   6
    expect(neighbors(7, "down")).toEqual([3, 4, 5, 6, 6, 6, null]);
    expect(neighbors(7, "up")).toEqual([null, null, null, 0, 1, 2, 4]);
  });

  it("finds nothing for a single window", () => {
    for (const dir of ["left", "right", "up", "down"] as const) {
      expect(neighbors(1, dir)).toEqual([null]);
    }
  });
});

describe("grid", () => {
  it("can't be resized, grown or flipped", () => {
    expect(grid).not.toHaveProperty("resize");
    expect(grid).not.toHaveProperty("grow");
    expect(grid).not.toHaveProperty("flipOrientation");
  });
});
