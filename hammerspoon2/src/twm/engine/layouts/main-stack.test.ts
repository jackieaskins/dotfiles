import { describe, expect, it } from "vitest";

import type { Direction, MainStackParams } from "../types";
import type { LayoutContext } from "./layout";
import { mainStack } from "./main-stack";

type Context = LayoutContext<MainStackParams>;

/**
 * A context with window IDs 101, 102, … in a 610 × 410 rect, gap 10, so even
 * areas are 300 wide.
 */
function context(
  n: number,
  params: Partial<MainStackParams> = {},
  focusRank?: number[],
): Context {
  const ids = Array.from({ length: n }, (_, i) => 101 + i);
  return {
    ids,
    rect: { x: 10, y: 30, w: 610, h: 410 },
    params: { ...mainStack.defaults, ...params },
    focusRank: focusRank ?? ids.map(() => Infinity),
    settings: { gap: 10, peek: 32, minSize: 48 },
  };
}

/** The frames as [x, y, w, h]. */
const frames = (ctx: Context): number[][] =>
  mainStack.arrange(ctx).frames.map(({ x, y, w, h }) => [x, y, w, h]);

const resize = (
  ctx: Context,
  i: number,
  edge: Direction,
  delta: number,
): MainStackParams => mainStack.resize?.(ctx, i, edge, delta) ?? ctx.params;

const grow = (ctx: Context, i: number, step: number): MainStackParams =>
  mainStack.grow?.(ctx, i, step) ?? ctx.params;

/** The main and first side window's widths under `params`. */
function areaWidths(ctx: Context, params: MainStackParams): unknown[] {
  const result = mainStack.arrange({ ...ctx, params }).frames;
  return [result[0]?.w, result[params.mainCount]?.w];
}

const vertical = { orientation: "vertical" } as const;
const mainLast = { mainPosition: "end" } as const;

describe("mainStack.arrange", () => {
  it("returns nothing for no windows", () => {
    expect(mainStack.arrange(context(0))).toEqual({
      frames: [],
      raiseOrders: [],
    });
  });

  it("grows from one window to a main window and a stacked side", () => {
    expect(frames(context(1))).toEqual([[10, 30, 610, 410]]);
    expect(frames(context(2))).toEqual([
      [10, 30, 300, 410],
      [320, 30, 300, 410],
    ]);
    expect(frames(context(3))).toEqual([
      [10, 30, 300, 410],
      [320, 30, 300, 378],
      [320, 62, 300, 378],
    ]);
  });

  it("puts the main area on top when vertical", () => {
    expect(frames(context(3, vertical))).toEqual([
      [10, 30, 610, 200],
      [10, 240, 578, 200],
      [42, 240, 578, 200],
    ]);
  });

  it("puts the main area on the right or at the bottom if it's last", () => {
    expect(frames(context(3, { ...mainLast, ratio: 0.7 }))).toEqual([
      [200, 30, 420, 410],
      [10, 30, 180, 378],
      [10, 62, 180, 378],
    ]);
    expect(frames(context(2, { ...mainLast, ...vertical }))).toEqual([
      [10, 240, 610, 200],
      [10, 30, 610, 200],
    ]);
    expect(frames(context(1, mainLast))).toEqual([[10, 30, 610, 410]]);
  });

  it("splits the whole rect evenly until the main area is full", () => {
    const two = [
      [10, 30, 610, 200],
      [10, 240, 610, 200],
    ];
    expect(frames(context(2, { mainCount: 2 }))).toEqual(two);
    expect(frames(context(2, { mainCount: 5 }))).toEqual(two);
    expect(frames(context(2, { mainCount: 2, ...vertical }))).toEqual([
      [10, 30, 300, 410],
      [320, 30, 300, 410],
    ]);
  });

  it("splits the main area evenly between several main windows", () => {
    expect(frames(context(3, { mainCount: 2 }))).toEqual([
      [10, 30, 300, 200],
      [10, 240, 300, 200],
      [320, 30, 300, 410],
    ]);
  });

  it("sizes the main area by the ratio, minus the gap", () => {
    const ctx = context(2, { ratio: 0.7 });
    expect(areaWidths(ctx, ctx.params)).toEqual([420, 180]);
  });

  it("clamps the ratio so both areas keep the minimum size", () => {
    for (const ratio of [-1, 0, 0.01]) {
      const ctx = context(2, { ratio });
      expect(areaWidths(ctx, ctx.params)).toEqual([48, 552]);
    }
    for (const ratio of [0.99, 1, 2]) {
      const ctx = context(2, { ratio });
      expect(areaWidths(ctx, ctx.params)).toEqual([552, 48]);
    }
  });

  it("picks the side's front window among side windows only", () => {
    const { raiseOrders } = mainStack.arrange(context(4, {}, [0, 3, 1, 2]));
    expect(raiseOrders).toEqual([
      [1, 2],
      [3, 2],
    ]);
  });
});

describe("mainStack.neighbor", () => {
  it("stays within an area going along the cross axis", () => {
    const ctx = context(4, { mainCount: 2 });
    expect(mainStack.neighbor(ctx, 0, "down")).toBe(1);
    expect(mainStack.neighbor(ctx, 1, "up")).toBe(0);
    expect(mainStack.neighbor(ctx, 1, "down")).toBeNull();
    expect(mainStack.neighbor(ctx, 2, "up")).toBeNull();
    expect(mainStack.neighbor(ctx, 2, "down")).toBe(3);
    expect(mainStack.neighbor(ctx, 3, "down")).toBeNull();
  });

  it("goes to the other area's most recently focused window", () => {
    const ctx = context(4, { mainCount: 2 }, [3, 1, 2, 0]);
    expect(mainStack.neighbor(ctx, 0, "right")).toBe(3);
    expect(mainStack.neighbor(ctx, 2, "left")).toBe(1);
  });

  it("goes to the other area's first window if none was focused", () => {
    const ctx = context(4, { mainCount: 2 });
    expect(mainStack.neighbor(ctx, 1, "right")).toBe(2);
    expect(mainStack.neighbor(ctx, 3, "left")).toBe(0);
  });

  it("finds nothing off-screen", () => {
    expect(mainStack.neighbor(context(2), 0, "left")).toBeNull();
    expect(mainStack.neighbor(context(2), 1, "right")).toBeNull();
  });

  it("finds nothing across when there's no side area", () => {
    const ctx = context(2, { mainCount: 2 });
    expect(mainStack.neighbor(ctx, 0, "right")).toBeNull();
    expect(mainStack.neighbor(ctx, 0, "left")).toBeNull();
    expect(mainStack.neighbor(ctx, 0, "down")).toBe(1);
  });

  it("turns with the orientation", () => {
    const ctx = context(3, vertical);
    expect(mainStack.neighbor(ctx, 0, "down")).toBe(1);
    expect(mainStack.neighbor(ctx, 2, "up")).toBe(0);
    expect(mainStack.neighbor(ctx, 1, "right")).toBe(2);
    expect(mainStack.neighbor(ctx, 0, "up")).toBeNull();
  });

  it("goes the other way between areas if the main one is last", () => {
    const ctx = context(3, mainLast);
    expect(mainStack.neighbor(ctx, 0, "left")).toBe(1);
    expect(mainStack.neighbor(ctx, 2, "right")).toBe(0);
    expect(mainStack.neighbor(ctx, 1, "down")).toBe(2);
    expect(mainStack.neighbor(ctx, 0, "right")).toBeNull();
    expect(mainStack.neighbor(ctx, 1, "left")).toBeNull();
  });
});

describe("mainStack.resize", () => {
  it("changes the ratio from either side of the edge between areas", () => {
    const ctx = context(3);
    expect(resize(ctx, 0, "right", 60).ratio).toBeCloseTo(0.6);
    expect(resize(ctx, 0, "right", -60).ratio).toBeCloseTo(0.4);
    expect(resize(ctx, 2, "left", 60).ratio).toBeCloseTo(0.6);
    expect(resize(ctx, 2, "left", -60).ratio).toBeCloseTo(0.4);
  });

  it("changes the ratio from top and bottom edges when vertical", () => {
    const ctx = context(3, vertical);
    expect(resize(ctx, 0, "down", 40).ratio).toBeCloseTo(0.6);
    expect(resize(ctx, 1, "up", -40).ratio).toBeCloseTo(0.4);
  });

  it("changes the ratio the other way if the main area is last", () => {
    const ctx = context(3, mainLast);
    expect(resize(ctx, 0, "left", -60).ratio).toBeCloseTo(0.6);
    expect(resize(ctx, 2, "right", 60).ratio).toBeCloseTo(0.4);
    expect(resize(ctx, 0, "right", -60)).toBe(ctx.params);
    expect(resize(ctx, 1, "left", 60)).toBe(ctx.params);
  });

  it("stops where either area reaches the minimum size", () => {
    const ctx = context(2);
    expect(areaWidths(ctx, resize(ctx, 0, "right", 1000))).toEqual([552, 48]);
    expect(areaWidths(ctx, resize(ctx, 0, "right", -1000))).toEqual([48, 552]);
  });

  it("returns the same params for the edge between main windows", () => {
    const ctx = context(3, { mainCount: 2 });
    expect(resize(ctx, 0, "down", 50)).toBe(ctx.params);
    expect(resize(ctx, 1, "up", 50)).toBe(ctx.params);
  });

  it("returns the same params along the side", () => {
    const ctx = context(3);
    expect(resize(ctx, 1, "down", 50)).toBe(ctx.params);
    expect(resize(ctx, 2, "up", 50)).toBe(ctx.params);
  });

  it("returns the same params for screen edges", () => {
    const ctx = context(3);
    expect(resize(ctx, 0, "left", 50)).toBe(ctx.params);
    expect(resize(ctx, 0, "up", 50)).toBe(ctx.params);
    expect(resize(ctx, 1, "right", 50)).toBe(ctx.params);
    expect(resize(ctx, 1, "up", 50)).toBe(ctx.params);
    expect(resize(ctx, 2, "down", 50)).toBe(ctx.params);
  });

  it("returns the same params when there's no side area", () => {
    const ctx = context(1);
    expect(resize(ctx, 0, "right", -50)).toBe(ctx.params);
  });
});

describe("mainStack.grow", () => {
  it("grows and shrinks the main area from a main window", () => {
    expect(grow(context(3), 0, 60).ratio).toBeCloseTo(0.6);
    expect(grow(context(3), 0, -60).ratio).toBeCloseTo(0.4);
  });

  it("grows and shrinks the side area from a side window", () => {
    expect(grow(context(3), 2, 60).ratio).toBeCloseTo(0.4);
    expect(grow(context(3), 2, -60).ratio).toBeCloseTo(0.6);
  });

  it("grows the focused area wherever the main one is", () => {
    expect(grow(context(3, mainLast), 0, 60).ratio).toBeCloseTo(0.6);
    expect(grow(context(3, mainLast), 2, 60).ratio).toBeCloseTo(0.4);
  });

  it("returns the same params when there's no side area", () => {
    const ctx = context(2, { mainCount: 2 });
    expect(grow(ctx, 0, 60)).toBe(ctx.params);
  });
});

describe("mainStack.flipOrientation", () => {
  it("swaps the orientation and keeps the rest", () => {
    const { params } = context(1, { ratio: 0.7 });
    const flippedParams = { ...params, ...vertical };
    expect(mainStack.flipOrientation?.(params)).toEqual(flippedParams);
    expect(mainStack.flipOrientation?.(flippedParams)).toEqual(params);
  });
});

describe("mainStack with windows that won't get smaller", () => {
  function withMinSizes(
    sizes: [id: number, size: { w?: number; h?: number }][],
    params: Partial<MainStackParams> = {},
  ): Context {
    const ctx = context(3, params);
    const settings = { ...ctx.settings, windowMinSizes: new Map(sizes) };
    return { ...ctx, settings };
  }

  it("keeps each area big enough for all of its windows", () => {
    const side = withMinSizes(
      [
        [102, { w: 250 }],
        [103, { w: 400, h: 400 }],
      ],
      { ratio: 0.9 },
    );
    expect(areaWidths(side, side.params)).toEqual([200, 400]);

    const main = withMinSizes([[101, { w: 400 }]], { ratio: 0.1 });
    expect(areaWidths(main, main.params)).toEqual([400, 200]);
  });

  it("keeps them big enough if the main area is last", () => {
    const ctx = withMinSizes([[102, { w: 400 }]], { ...mainLast, ratio: 0.9 });
    expect(areaWidths(ctx, ctx.params)).toEqual([200, 400]);
  });

  it("goes by height if it's vertical", () => {
    const ctx = withMinSizes([[103, { w: 600, h: 300 }]], {
      ...vertical,
      ratio: 0.9,
    });
    expect(frames(ctx)[0]).toEqual([10, 30, 610, 100]);
  });

  it("stops resizing and growing there", () => {
    const ctx = withMinSizes([[103, { w: 250 }]]);
    expect(areaWidths(ctx, resize(ctx, 0, "right", 200))).toEqual([350, 250]);
    expect(areaWidths(ctx, grow(ctx, 0, 200))).toEqual([350, 250]);
  });

  it("ignores them if there isn't room for both areas", () => {
    const ctx = withMinSizes(
      [
        [101, { w: 400 }],
        [102, { w: 400 }],
      ],
      { ratio: 0.75 },
    );
    expect(areaWidths(ctx, ctx.params)).toEqual([450, 150]);
  });
});
