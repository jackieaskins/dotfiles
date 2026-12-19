import { describe, expect, it } from "vitest";

import {
  axisStep,
  centeredRect,
  clampWeights,
  firstRectInDirection,
  grabPoint,
  intersection,
  MIN_SIZE,
  moveBetween,
  moveSplitEdge,
  overlapArea,
  plainRect,
  rectInDirection,
  sameRect,
  splitRect,
  usableRect,
  weightedSplit,
} from "./geometry";

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

describe("plainRect", () => {
  it("keeps only the position and size", () => {
    const rect = { x: 1, y: 2, w: 3, h: 4, center: { x: 2.5, y: 4 } };
    expect(plainRect(rect)).toStrictEqual({ x: 1, y: 2, w: 3, h: 4 });
  });
});

describe("sameRect", () => {
  const rect = { x: 10, y: 20, w: 300, h: 400 };

  it("needs every side to match exactly by default", () => {
    expect(sameRect(rect, { ...rect })).toBe(true);
    expect(sameRect(rect, { ...rect, h: 401 })).toBe(false);
  });

  it("allows each side to be out by the tolerance", () => {
    expect(sameRect(rect, { x: 11, y: 19, w: 301, h: 399 }, 1)).toBe(true);
    expect(sameRect(rect, { ...rect, w: 302 }, 1)).toBe(false);
  });
});

describe("intersection", () => {
  it("is where two rects overlap", () => {
    expect(
      intersection(
        { x: 0, y: 0, w: 100, h: 100 },
        { x: 60, y: 70, w: 100, h: 100 },
      ),
    ).toEqual({ x: 60, y: 70, w: 40, h: 30 });
  });

  it("has no area for rects that don't overlap", () => {
    const { w, h } = intersection(
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 200, y: 0, w: 100, h: 100 },
    );
    expect(w * h).toBe(0);
  });
});

describe("grabPoint", () => {
  const display = { x: 0, y: 0, w: 1000, h: 800 };

  it("picks the middle of a window on its display", () => {
    expect(grabPoint({ x: 100, y: 100, w: 400, h: 200 }, display)).toEqual({
      x: 300,
      y: 200,
    });
  });

  it("picks the middle of the part that's on the display", () => {
    expect(grabPoint({ x: 800, y: 600, w: 400, h: 400 }, display)).toEqual({
      x: 900,
      y: 700,
    });
  });

  it("picks the middle of the window if none of it is on the display", () => {
    expect(grabPoint({ x: 1100, y: 0, w: 200, h: 100 }, display)).toEqual({
      x: 1200,
      y: 50,
    });
  });
});

describe("overlapArea", () => {
  it("is the area of the overlap", () => {
    expect(
      overlapArea(
        { x: 0, y: 0, w: 100, h: 100 },
        { x: 60, y: 70, w: 100, h: 100 },
      ),
    ).toBe(1200);
  });

  it("is 0 for rects that only touch", () => {
    expect(
      overlapArea(
        { x: 0, y: 0, w: 100, h: 100 },
        { x: 100, y: 0, w: 100, h: 100 },
      ),
    ).toBe(0);
  });
});

describe("usableRect", () => {
  it("takes padding off each edge", () => {
    expect(
      usableRect(
        { x: 0, y: 25, w: 1440, h: 875 },
        { top: 8, right: 24, bottom: 12, left: 16 },
      ),
    ).toEqual({ x: 16, y: 33, w: 1400, h: 855 });
  });

  it("never gives a negative size", () => {
    expect(
      usableRect(
        { x: 0, y: 0, w: 20, h: 20 },
        { top: 15, right: 15, bottom: 15, left: 15 },
      ),
    ).toEqual({ x: 15, y: 15, w: 0, h: 0 });
  });
});

describe("centeredRect", () => {
  it("takes a fraction of each side, in the middle", () => {
    expect(centeredRect({ x: 100, y: 50, w: 1000, h: 500 }, 0.6)).toEqual({
      x: 300,
      y: 150,
      w: 600,
      h: 300,
    });
  });

  it("gives whole points", () => {
    expect(centeredRect({ x: 0, y: 0, w: 1001, h: 333 }, 0.6)).toEqual({
      x: 200,
      y: 67,
      w: 601,
      h: 200,
    });
  });
});

describe("weightedSplit", () => {
  it("splits evenly between equal weights, minus the gaps", () => {
    expect(weightedSplit(100, [1, 1], 0)).toEqual([50, 50]);
    expect(weightedSplit(110, [1, 1], 10)).toEqual([50, 50]);
  });

  it("sizes parts by their weights", () => {
    expect(weightedSplit(300, [1, 2], 0)).toEqual([100, 200]);
    expect(weightedSplit(336, [3, 1, 4], 8)).toEqual([120, 40, 160]);
  });

  it("rounds to whole points and keeps the total exact", () => {
    const sizes = weightedSplit(100, [1, 1, 1], 0);

    expect(sizes).toEqual([33, 34, 33]);
    expect(sizes.every(Number.isInteger)).toBe(true);
  });

  it("keeps every part within a point of its exact size", () => {
    const sizes = weightedSplit(1000, Array<number>(12).fill(1), 0);
    const exact = 1000 / 12;

    expect(sum(sizes)).toBe(1000);
    for (const size of sizes) expect(Math.abs(size - exact)).toBeLessThan(1);
  });

  it("gives a single part the whole length", () => {
    expect(weightedSplit(100, [3], 10)).toEqual([100]);
  });

  it("returns no parts for no weights", () => {
    expect(weightedSplit(100, [], 10)).toEqual([]);
  });

  it("splits evenly when the weights add up to zero", () => {
    expect(weightedSplit(100, [0, 0], 0)).toEqual([50, 50]);
  });
});

describe("clampWeights", () => {
  it("leaves the proportions alone when every part is big enough", () => {
    expect(clampWeights(300, [1, 2], 0)).toEqual([100, 200]);
  });

  it("raises a part that would be too small to the minimum", () => {
    expect(clampWeights(300, [1, 10], 0)).toEqual([MIN_SIZE, 300 - MIN_SIZE]);
  });

  it("pins parts that drop below the minimum once others are pinned", () => {
    // The first part is pinned, which shrinks the second from 48.5 to about
    // 40.7, so it's pinned in the next round.
    const weights = clampWeights(300, [0.01, 48.5, 251.49], 0);

    expect(weights[0]).toBe(MIN_SIZE);
    expect(weights[1]).toBe(MIN_SIZE);
    expect(weights[2]).toBeCloseTo(300 - 2 * MIN_SIZE);
  });

  it("splits evenly when there isn't room for every part", () => {
    expect(clampWeights(100, [1, 2, 3], 0)).toEqual([1, 1, 1]);
    // 3 × 48 + 2 gaps of 8 is 160, so 159 is a point short.
    expect(clampWeights(159, [1, 2, 3], 8)).toEqual([1, 1, 1]);
  });

  it("splits evenly when a weight isn't positive", () => {
    expect(clampWeights(300, [1, 0], 0)).toEqual([1, 1]);
  });

  it("returns no weights for no parts", () => {
    expect(clampWeights(300, [], 0)).toEqual([]);
  });
});

describe("splitRect", () => {
  it("lays parts out left to right with gaps between them", () => {
    expect(
      splitRect({ x: 0, y: 0, w: 210, h: 100 }, "horizontal", [1, 1], 10),
    ).toEqual([
      { x: 0, y: 0, w: 100, h: 100 },
      { x: 110, y: 0, w: 100, h: 100 },
    ]);
  });

  it("lays parts out top to bottom", () => {
    expect(
      splitRect({ x: 0, y: 0, w: 100, h: 210 }, "vertical", [1, 2], 10),
    ).toEqual([
      { x: 0, y: 0, w: 100, h: 67 },
      { x: 0, y: 77, w: 100, h: 133 },
    ]);
  });

  it("keeps a fractional origin and rounds only the sizes", () => {
    expect(
      splitRect({ x: 0.5, y: 25.5, w: 200, h: 100 }, "horizontal", [1, 1], 10),
    ).toEqual([
      { x: 0.5, y: 25.5, w: 95, h: 100 },
      { x: 105.5, y: 25.5, w: 95, h: 100 },
    ]);
  });

  it("gives every part at least the minimum size when there's room", () => {
    const parts = splitRect(
      { x: 0, y: 0, w: 300, h: 100 },
      "horizontal",
      [1, 10],
      0,
    );

    expect(parts.map((part) => part.w)).toEqual([MIN_SIZE, 300 - MIN_SIZE]);
  });

  it("honours a custom minimum size", () => {
    const parts = splitRect(
      { x: 0, y: 0, w: 300, h: 100 },
      "horizontal",
      [1, 10],
      0,
      100,
    );

    expect(parts.map((part) => part.w)).toEqual([100, 200]);
  });

  it("splits evenly instead of going negative when the rect is too small", () => {
    const parts = splitRect(
      { x: 0, y: 0, w: 100, h: 100 },
      "horizontal",
      [1, 2, 3],
      0,
    );

    expect(parts.map((part) => part.w)).toEqual([33, 34, 33]);
  });

  it("gives zero-size parts when the gaps fill the whole rect", () => {
    const parts = splitRect(
      { x: 0, y: 0, w: 10, h: 100 },
      "horizontal",
      [1, 1, 1],
      10,
    );

    expect(parts.map((part) => part.w)).toEqual([0, 0, 0]);
  });

  it("returns no parts for no weights", () => {
    expect(
      splitRect({ x: 0, y: 0, w: 100, h: 100 }, "horizontal", [], 10),
    ).toEqual([]);
  });
});

describe("moveSplitEdge", () => {
  it("moves weight across the edge by the given number of points", () => {
    const weights = moveSplitEdge(620, [1, 1, 1], 10, 0, 50);
    expect(weightedSplit(620, weights, 10)).toEqual([250, 150, 200]);
    expect(sum(weights)).toBeCloseTo(3);
  });

  it("stops at the minimum size on either side", () => {
    const right = moveSplitEdge(600, [1, 1, 1], 0, 0, 1000);
    expect(weightedSplit(600, right, 0)).toEqual([352, 48, 200]);
    const left = moveSplitEdge(600, [1, 1, 1], 0, 0, -1000);
    expect(weightedSplit(600, left, 0)).toEqual([48, 352, 200]);
  });

  it("starts from the clamped sizes, not the raw weights", () => {
    const weights = moveSplitEdge(600, [1, 1000, 1000], 0, 1, 20);
    expect(weightedSplit(600, weights, 0)).toEqual([48, 296, 256]);
  });

  it("starts from an even split when a weight isn't positive", () => {
    const weights = moveSplitEdge(200, [0, 4], 0, 0, 20);
    expect(weightedSplit(200, weights, 0)).toEqual([120, 80]);
    expect(sum(weights)).toBeCloseTo(2);
  });

  it("returns the same weights when nothing can move", () => {
    const weights = [1, 1];
    expect(moveSplitEdge(200, weights, 0, -1, 20)).toBe(weights);
    expect(moveSplitEdge(200, weights, 0, 1, 20)).toBe(weights);
    expect(moveSplitEdge(96, weights, 0, 0, 20)).toBe(weights);
    expect(moveSplitEdge(80, weights, 0, 0, 20)).toBe(weights);
  });
});

describe("axisStep", () => {
  it("points along the axis and ignores directions across it", () => {
    expect(axisStep("horizontal", "left")).toBe(-1);
    expect(axisStep("horizontal", "right")).toBe(1);
    expect(axisStep("horizontal", "up")).toBe(0);
    expect(axisStep("horizontal", "down")).toBe(0);
    expect(axisStep("vertical", "up")).toBe(-1);
    expect(axisStep("vertical", "down")).toBe(1);
    expect(axisStep("vertical", "left")).toBe(0);
    expect(axisStep("vertical", "right")).toBe(0);
  });
});

describe("moveBetween", () => {
  const from = { x: 0, y: 50, w: 1000, h: 800 };
  const to = { x: 1000, y: 200, w: 600, h: 500 };

  it("keeps the place relative to the screen", () => {
    const rect = { x: 100, y: 100, w: 300, h: 200 };
    expect(moveBetween(rect, from, to)).toEqual({ ...rect, x: 1100, y: 250 });
    expect(moveBetween(rect, from, from)).toEqual(rect);
  });

  it("moves it inside a smaller screen", () => {
    const rect = { x: 700, y: 600, w: 300, h: 200 };
    expect(moveBetween(rect, from, to)).toEqual({ ...rect, x: 1300, y: 500 });
  });
});

describe("rectInDirection", () => {
  const from = { x: 0, y: 0, w: 1000, h: 800 };

  it("finds the rect past the edge that way", () => {
    const right = { x: 1000, y: 100, w: 800, h: 600 };
    const below = { x: 0, y: 825, w: 1000, h: 800 };
    expect(rectInDirection(from, [right, below], "right")).toBe(0);
    expect(rectInDirection(from, [right, below], "down")).toBe(1);
    expect(rectInDirection(from, [right, below], "left")).toBeNull();
    expect(rectInDirection(from, [right, below], "up")).toBeNull();
  });

  it("skips rects that aren't level with it", () => {
    const diagonal = { x: 1000, y: 800, w: 800, h: 600 };
    expect(rectInDirection(from, [diagonal], "right")).toBeNull();
  });

  it("prefers the nearest, then the most level", () => {
    const far = { x: 2000, y: 0, w: 800, h: 800 };
    const low = { x: 1000, y: 600, w: 800, h: 800 };
    const level = { x: 1000, y: 100, w: 800, h: 800 };
    expect(rectInDirection(from, [far, low, level], "right")).toBe(2);
  });
});

describe("firstRectInDirection", () => {
  const from = { x: 0, y: 300, w: 1000, h: 200 };
  const main = { x: 1000, y: 0, w: 500, h: 800 };
  const top = { x: 1500, y: 0, w: 500, h: 400 };
  const bottom = { x: 1500, y: 400, w: 500, h: 400 };

  it("finds the one reached first", () => {
    expect(firstRectInDirection(from, [top, main, bottom], "right")).toBe(1);
  });

  it("takes the one nearest across, of those as near", () => {
    const low = { ...from, y: 500 };
    expect(firstRectInDirection(low, [top, main, bottom], "left")).toBe(2);
  });

  it("finds none among no rects", () => {
    expect(firstRectInDirection(from, [], "up")).toBeNull();
  });
});
