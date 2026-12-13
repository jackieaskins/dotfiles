// The first windows share a main area, and the rest are stacked in a side area
// next to it. With no more windows than fit in the main area, it takes the whole rect.

import {
  axisNeighbor,
  axisStep,
  evenWeights,
  flipped,
  moveSplitEdge,
  splitRect,
} from "../geometry";
import type { MainStackParams, Rect } from "../types";
import type { Arrangement, Layout, LayoutContext } from "./layout";
import { arrangeStack, frontIndex } from "./stack";

type Context = LayoutContext<MainStackParams>;

/** The windows in the main area; the rest are in the side area. */
function mainLength({ ids, params }: Context): number {
  return Math.min(Math.max(1, Math.floor(params.mainCount)), ids.length);
}

function hasSide(ctx: Context): boolean {
  return ctx.ids.length > mainLength(ctx);
}

/** Which way along the main axis the side area is from the main one. */
function stepToSide({ params }: Context): 1 | -1 {
  return params.mainPosition === "start" ? 1 : -1;
}

/** The areas' weights, main first, kept above 0 so a ratio of 0 or 1 clamps to minSize. */
function areaWeights({ params }: Context): number[] {
  const ratio = Math.min(Math.max(params.ratio, 1e-6), 1 - 1e-6);
  return [ratio, 1 - ratio];
}

/**
 * How small each area can get: enough for all of its windows, as far as we
 * know, unless there isn't room for that.
 */
function areaMinSizes(ctx: Context): number[] {
  const { ids, rect, params, settings } = ctx;
  const side = params.orientation === "horizontal" ? "w" : "h";
  const largest = (areaIds: number[]) =>
    Math.max(
      settings.minSize,
      ...areaIds.map((id) => settings.windowMinSizes?.get(id)?.[side] ?? 0),
    );

  const count = mainLength(ctx);
  const main = largest(ids.slice(0, count));
  const other = largest(ids.slice(count));
  return main + settings.gap + other <= rect[side]
    ? [main, other]
    : [settings.minSize, settings.minSize];
}

/** The main and side areas of a space that has both. */
function areas(ctx: Context): { main: Rect; side: Rect } {
  const { rect, params, settings } = ctx;
  const mainFirst = params.mainPosition === "start";
  const inOrder = <T>(mainThenSide: T[]): T[] =>
    mainFirst ? mainThenSide : mainThenSide.toReversed();

  const [first = rect, last = rect] = splitRect(
    rect,
    params.orientation,
    inOrder(areaWeights(ctx)),
    settings.gap,
    inOrder(areaMinSizes(ctx)),
  );
  return mainFirst ? { main: first, side: last } : { main: last, side: first };
}

function arrangeMain(ctx: Context, rect: Rect): Rect[] {
  const { params, settings } = ctx;
  return splitRect(
    rect,
    flipped(params.orientation),
    evenWeights(mainLength(ctx)),
    settings.gap,
    settings.minSize,
  );
}

/** Stacks the side windows. `raiseOrders` is relative to the side area. */
function arrangeSide(ctx: Context, rect: Rect): Arrangement {
  const { params, focusRank, settings } = ctx;
  const cross = flipped(params.orientation);
  const sideRank = focusRank.slice(mainLength(ctx));
  return arrangeStack(rect, cross, sideRank, settings);
}

/** Params after growing the main area by `delta` points, or shrinking it. */
function growMain(ctx: Context, delta: number): MainStackParams {
  const { rect, params, settings } = ctx;
  if (!hasSide(ctx)) return params;

  const weights = areaWeights(ctx);
  const moved = moveSplitEdge(
    params.orientation === "horizontal" ? rect.w : rect.h,
    weights,
    settings.gap,
    0,
    delta,
    areaMinSizes(ctx),
  );
  // The weights add up to 1, so the first one is the ratio.
  if (moved === weights) return params;
  return { ...params, ratio: moved[0] ?? params.ratio };
}

export const mainStack: Layout<MainStackParams> = {
  defaults: {
    orientation: "horizontal",
    mainPosition: "start",
    ratio: 0.5,
    mainCount: 1,
  },

  arrange(ctx) {
    const count = mainLength(ctx);
    if (!hasSide(ctx)) {
      return { frames: arrangeMain(ctx, ctx.rect), raiseOrders: [] };
    }

    const { main, side } = areas(ctx);
    const sideWindows = arrangeSide(ctx, side);
    return {
      frames: [...arrangeMain(ctx, main), ...sideWindows.frames],
      raiseOrders: sideWindows.raiseOrders.map((order) =>
        order.map((i) => i + count),
      ),
    };
  },

  neighbor(ctx, i, dir) {
    const { ids, params, focusRank } = ctx;
    const count = mainLength(ctx);
    const inMain = i < count;

    const step = axisStep(params.orientation, dir);
    if (step !== 0) {
      const toSide = stepToSide(ctx);
      if (!hasSide(ctx) || step !== (inMain ? toSide : -toSide)) return null;
      return inMain
        ? count + frontIndex(focusRank.slice(count))
        : frontIndex(focusRank.slice(0, count));
    }

    const first = inMain ? 0 : count;
    const length = inMain ? count : ids.length - count;
    const j = axisNeighbor(length, i - first, flipped(params.orientation), dir);
    return j === null ? null : first + j;
  },

  resize(ctx, i, edge, delta) {
    // Only the edge between the areas moves: main windows are always even, and
    // stacked ones overlap.
    const inMain = i < mainLength(ctx);
    const step = axisStep(ctx.params.orientation, edge);
    const toSide = stepToSide(ctx);
    const betweenAreas = step === (inMain ? toSide : -toSide);
    return betweenAreas ? growMain(ctx, delta * toSide) : ctx.params;
  },

  grow(ctx, i, step) {
    return growMain(ctx, i < mainLength(ctx) ? step : -step);
  },

  flipOrientation(params) {
    return { ...params, orientation: flipped(params.orientation) };
  },
};
