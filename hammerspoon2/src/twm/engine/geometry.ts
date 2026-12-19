// Geometry shared by the engine: the usable rect, centering, the weighted split,
// moving along an axis and finding rects in a direction.

import type { Direction, Orientation, Padding, Rect, Size } from "./types";

/** No window is laid out smaller than this, in points, when space allows. */
export const MIN_SIZE = 48;

/** Frames this close, in points, count as the same. */
export const FRAME_TOLERANCE = 1;

/**
 * A copy of a rect with only its position and size, such as an `HSRect`
 * without its methods, which is plain data to keep or compare.
 */
export function plainRect({ x, y, w, h }: Rect): Rect {
  return { x, y, w, h };
}

/**
 * Whether two rects are the same, to within `tolerance` points on each of
 * their position and size.
 */
export function sameRect(a: Rect, b: Rect, tolerance = 0): boolean {
  return (["x", "y", "w", "h"] as const).every(
    (key) => Math.abs(a[key] - b[key]) <= tolerance,
  );
}

/** Where two rects overlap, or a rect with no area if they don't. */
export function intersection(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

/**
 * Where to pick a window up with the mouse: the middle of the part of it on
 * `display`, or of the whole window if none of it is.
 */
export function grabPoint(
  frame: Rect,
  display: Rect,
): { x: number; y: number } {
  const visible = intersection(frame, display);
  const { x, y, w, h } = visible.w > 0 && visible.h > 0 ? visible : frame;
  return { x: x + w / 2, y: y + h / 2 };
}

/** How much of two rects overlaps, in square points. */
export function overlapArea(a: Rect, b: Rect): number {
  const { w, h } = intersection(a, b);
  return w * h;
}

/** A screen's `frame` minus `padding` on each edge. */
export function usableRect(frame: Rect, padding: Padding): Rect {
  return {
    x: frame.x + padding.left,
    y: frame.y + padding.top,
    w: Math.max(0, frame.w - padding.left - padding.right),
    h: Math.max(0, frame.h - padding.top - padding.bottom),
  };
}

/** A rect in the middle of `rect`, with `fraction` of its width and height. */
export function centeredRect(rect: Rect, fraction: number): Rect {
  const w = Math.round(rect.w * fraction);
  const h = Math.round(rect.h * fraction);
  return {
    x: rect.x + Math.round((rect.w - w) / 2),
    y: rect.y + Math.round((rect.h - h) / 2),
    w,
    h,
  };
}

/**
 * `rect`, moved as little as possible so that a window of the given size, put
 * at its top left, stays inside `bounds`. One that's too big for `bounds` goes
 * at its start.
 */
export function shiftInside(rect: Rect, size: Size, bounds: Rect): Rect {
  const maxX = bounds.x + bounds.w - size.w;
  const maxY = bounds.y + bounds.h - size.h;
  return {
    ...rect,
    x: Math.max(Math.min(rect.x, maxX), bounds.x),
    y: Math.max(Math.min(rect.y, maxY), bounds.y),
  };
}

/**
 * Where a window goes when it moves between screens: the same place relative to
 * the screen, moved inside it if need be.
 */
export function moveBetween(rect: Rect, from: Rect, to: Rect): Rect {
  const moved = {
    ...rect,
    x: to.x + rect.x - from.x,
    y: to.y + rect.y - from.y,
  };
  return shiftInside(moved, rect, to);
}

/** A minimum size for each of `count` parts. */
function minSizesOf(minSize: number | number[], count: number): number[] {
  return Array.isArray(minSize)
    ? minSize
    : Array.from({ length: count }, () => minSize);
}

function sumOf(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

/** The length left for parts once the gaps between them are taken out. */
function partsLength(length: number, parts: number, gap: number): number {
  return Math.max(0, length - gap * (parts - 1));
}

/** Equal weights for `count` parts. */
export function evenWeights(count: number): number[] {
  return Array<number>(count).fill(1);
}

/**
 * Splits `length` into parts sized by `weights`, with `gap` between them.
 * Sizes are whole points and add up, with the gaps, to `length` exactly: each
 * part ends at its rounded cumulative edge, and the last takes the remainder.
 * Rounding the edges rather than each size keeps every part within a point
 * of its exact size, however many parts there are.
 */
export function weightedSplit(
  length: number,
  weights: number[],
  gap: number,
): number[] {
  const n = weights.length;
  if (n === 0) return [];

  const total = partsLength(length, n, gap);
  let sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) {
    weights = weights.map(() => 1);
    sum = n;
  }

  const sizes: number[] = [];
  let cumulative = 0;
  let start = 0;
  for (let i = 0; i < n - 1; i++) {
    cumulative += (total * (weights[i] ?? 0)) / sum;
    const end = Math.round(cumulative);
    sizes.push(end - start);
    start = end;
  }
  sizes.push(total - start);
  return sizes;
}

/**
 * Adjusts `weights` so that no part of a `weightedSplit` is smaller than
 * `minSize`. Parts that would be too small get `minSize`, and the rest share
 * what's left in their original proportions. The result is the parts' exact
 * sizes, which work as weights. If there isn't room for every part to get
 * `minSize`, every part gets an even share instead. `minSize` can also be a
 * list, with one for each part, here and in the functions below.
 */
export function clampWeights(
  length: number,
  weights: number[],
  gap: number,
  minSize: number | number[] = MIN_SIZE,
): number[] {
  const n = weights.length;
  if (n === 0) return [];

  const total = partsLength(length, n, gap);
  const minSizes = minSizesOf(minSize, n);
  if (total < sumOf(minSizes) || !weights.every((w) => w > 0)) {
    return weights.map(() => 1);
  }

  // Pinning a part at minSize leaves less for the others, which can push
  // another one below it, so repeat until nothing new is pinned. Each round
  // pins at least one part, and room for all of them means one stays free.
  const pinned = weights.map(() => false);
  let sizes: number[] = [];
  let pinnedAny = true;
  while (pinnedAny) {
    pinnedAny = false;
    const freeLength = total - sumOf(minSizes.filter((_, i) => pinned[i]));
    const freeWeight = weights.reduce(
      (sum, w, i) => (pinned[i] ? sum : sum + w),
      0,
    );
    sizes = weights.map((w, i) =>
      pinned[i] ? minSizes[i] : (freeLength * w) / freeWeight,
    );
    sizes.forEach((size, i) => {
      if (!pinned[i] && size < minSizes[i]) {
        pinned[i] = true;
        pinnedAny = true;
      }
    });
  }
  return sizes;
}

/**
 * Lays `rect` out as a weighted split along `orientation` (horizontal: left
 * to right; vertical: top to bottom), each part getting the full cross axis.
 * Weights are clamped first, so no part drops below `minSize` if there's room.
 */
export function splitRect(
  rect: Rect,
  orientation: Orientation,
  weights: number[],
  gap: number,
  minSize: number | number[] = MIN_SIZE,
): Rect[] {
  const horizontal = orientation === "horizontal";
  const length = horizontal ? rect.w : rect.h;
  const sizes = weightedSplit(
    length,
    clampWeights(length, weights, gap, minSize),
    gap,
  );

  let offset = 0;
  return sizes.map((size) => {
    const part = horizontal
      ? { x: rect.x + offset, y: rect.y, w: size, h: rect.h }
      : { x: rect.x, y: rect.y + offset, w: rect.w, h: size };
    offset += size + gap;
    return part;
  });
}

/**
 * Moves the edge between parts `edge` and `edge + 1` of a weighted split by
 * `delta` points (positive is towards the end), and returns the new weights.
 * The edge stops where either part would drop below `minSize`. Only those two
 * parts change size, and the weights keep their sum.
 *
 * Returns `weights` itself if nothing moves: there's no such edge, it's
 * already at its limit, or there isn't room for every part to get `minSize`.
 */
export function moveSplitEdge(
  length: number,
  weights: number[],
  gap: number,
  edge: number,
  delta: number,
  minSize: number | number[] = MIN_SIZE,
): number[] {
  const n = weights.length;
  if (edge < 0 || edge >= n - 1) return weights;

  const total = partsLength(length, n, gap);
  const minSizes = minSizesOf(minSize, n);
  if (total <= 0 || total < sumOf(minSizes)) return weights;

  // Start from the sizes on screen, which differ from what the weights alone
  // would give if some parts were clamped.
  const clamped = clampWeights(length, weights, gap, minSize);
  const clampedSum = clamped.reduce((a, b) => a + b, 0);
  const sizes = clamped.map((w) => (w * total) / clampedSum);

  const before = sizes[edge] ?? 0;
  const after = sizes[edge + 1] ?? 0;
  const moved = Math.min(
    Math.max(delta, minSizes[edge] - before),
    after - minSizes[edge + 1],
  );
  // Ignore float noise from a part already at the minimum.
  if (Math.abs(moved) < 1e-6) return weights;
  sizes[edge] = before + moved;
  sizes[edge + 1] = after - moved;

  const sum = weights.every((w) => w > 0)
    ? weights.reduce((a, b) => a + b, 0)
    : n;
  return sizes.map((size) => (size * sum) / total);
}

/** The other orientation. */
export function flipped(orientation: Orientation): Orientation {
  return orientation === "horizontal" ? "vertical" : "horizontal";
}

/**
 * Which way `dir` goes along `orientation`'s axis: 1 towards the end (right
 * or down), -1 towards the start, or 0 if it goes across the axis.
 */
export function axisStep(orientation: Orientation, dir: Direction): -1 | 0 | 1 {
  if (orientation === "horizontal") {
    return dir === "right" ? 1 : dir === "left" ? -1 : 0;
  }
  return dir === "down" ? 1 : dir === "up" ? -1 : 0;
}

/**
 * The index next to `i` in direction `dir`, in a list of `count` laid out
 * along `orientation`. Null past either end or across the axis.
 */
export function axisNeighbor(
  count: number,
  i: number,
  orientation: Orientation,
  dir: Direction,
): number | null {
  const step = axisStep(orientation, dir);
  const j = i + step;
  return step !== 0 && j >= 0 && j < count ? j : null;
}

/** A rect's start and end along the x axis, or the y axis if not `horizontal`. */
function spanOf(rect: Rect, horizontal: boolean): [number, number] {
  return horizontal ? [rect.x, rect.x + rect.w] : [rect.y, rect.y + rect.h];
}

/**
 * The rect next to `from` in direction `dir`, such as a neighboring screen:
 * past `from`'s edge that way, and level with it somewhere across. The nearest
 * one, and of those, the most level. Its index, or null if there's none.
 */
export function rectInDirection(
  from: Rect,
  rects: Rect[],
  dir: Direction,
): number | null {
  const along = dir === "left" || dir === "right";
  const forward = dir === "right" || dir === "down";
  const [fromStart, fromEnd] = spanOf(from, along);
  const [acrossStart, acrossEnd] = spanOf(from, !along);

  let best: { i: number; gap: number; overlap: number } | null = null;
  for (const [i, rect] of rects.entries()) {
    const [start, end] = spanOf(rect, along);
    const gap = forward ? start - fromEnd : fromStart - end;
    const [otherStart, otherEnd] = spanOf(rect, !along);
    const overlap =
      Math.min(acrossEnd, otherEnd) - Math.max(acrossStart, otherStart);
    if (gap < -FRAME_TOLERANCE || overlap <= 0) continue;
    if (
      !best ||
      gap < best.gap - FRAME_TOLERANCE ||
      (gap <= best.gap + FRAME_TOLERANCE && overlap > best.overlap)
    ) {
      best = { i, gap, overlap };
    }
  }
  return best?.i ?? null;
}

/**
 * Of `rects`, the one that's reached first going in direction `dir`, such as
 * the leftmost going right, and of those, the one nearest `from` across. Its
 * index, or null if there are none.
 */
export function firstRectInDirection(
  from: Rect,
  rects: Rect[],
  dir: Direction,
): number | null {
  const along = dir === "left" || dir === "right";
  const forward = dir === "right" || dir === "down";
  const [acrossStart, acrossEnd] = spanOf(from, !along);
  const center = (acrossStart + acrossEnd) / 2;

  let best: { i: number; edge: number; distance: number } | null = null;
  for (const [i, rect] of rects.entries()) {
    const [start, end] = spanOf(rect, along);
    const edge = forward ? start : -end;
    const [otherStart, otherEnd] = spanOf(rect, !along);
    const distance = Math.abs((otherStart + otherEnd) / 2 - center);
    if (
      !best ||
      edge < best.edge - FRAME_TOLERANCE ||
      (edge <= best.edge + FRAME_TOLERANCE && distance < best.distance)
    ) {
      best = { i, edge, distance };
    }
  }
  return best?.i ?? null;
}
