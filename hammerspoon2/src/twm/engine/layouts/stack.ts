// An accordion: windows on top of each other, each a strip further along than
// the one before. The front window covers all but a strip of each other one:
// those before it stick out at the start, and those after it at the end. Frames
// don't depend on which is in front, so focusing a window moves nothing.

import { axisNeighbor, flipped } from "../geometry";
import type { Orientation, Rect, StackParams } from "../types";
import type { Arrangement, Layout, LayoutSettings } from "./layout";

/** The index with the lowest focus rank, or 0 if none has been focused. */
export function frontIndex(focusRank: number[]): number {
  return focusRank.reduce(
    (front, rank, i) => (rank < (focusRank[front] ?? Infinity) ? i : front),
    0,
  );
}

/**
 * Stacks one window per entry of `focusRank` in `rect`. The indices in the
 * result are into `focusRank`. Gaps don't apply.
 */
export function arrangeStack(
  rect: Rect,
  orientation: Orientation,
  focusRank: number[],
  settings: LayoutSettings,
): Arrangement {
  const count = focusRank.length;
  const horizontal = orientation === "horizontal";

  // Narrow the strips if they wouldn't leave the windows minSize.
  const length = horizontal ? rect.w : rect.h;
  const strips = Math.max(0, count - 1);
  const room = Math.max(0, length - settings.minSize);
  const peek = Math.min(
    settings.peek,
    strips > 0 ? Math.floor(room / strips) : 0,
  );
  const size = length - peek * strips;

  const frames = focusRank.map((_, i) => {
    const start = peek * i;
    return horizontal
      ? { x: rect.x + start, y: rect.y, w: size, h: rect.h }
      : { x: rect.x, y: rect.y + start, w: rect.w, h: size };
  });

  // On each side, windows nearer the front one cover those further from it.
  // The two sides' strips don't overlap, so their order doesn't matter.
  const front = frontIndex(focusRank);
  const indices = focusRank.map((_, i) => i);
  const raiseOrders = [
    indices.slice(0, front + 1),
    indices.slice(front).reverse(),
  ].filter((order) => order.length > 1);

  return { frames, raiseOrders };
}

export const stack: Layout<StackParams> = {
  defaults: { orientation: "horizontal" },

  arrange({ rect, params, focusRank, settings }) {
    return arrangeStack(rect, params.orientation, focusRank, settings);
  },

  neighbor({ ids, params }, i, dir) {
    return axisNeighbor(ids.length, i, params.orientation, dir);
  },

  flipOrientation(params) {
    return { ...params, orientation: flipped(params.orientation) };
  },
};
