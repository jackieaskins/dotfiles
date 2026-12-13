// Windows in even rows, filled in list order. A short last row has wider
// windows.

import { evenWeights, splitRect } from "../geometry";
import type { GridParams, Rect } from "../types";
import type { Layout, LayoutContext } from "./layout";

/** Windows per full row: at least 1, and no more than there are windows. */
function columnCount({ ids, params }: LayoutContext<GridParams>): number {
  const columns = params.columns ?? Math.ceil(Math.sqrt(ids.length));
  return Math.max(1, Math.min(Math.floor(columns), ids.length));
}

/** The number of windows in each row, top to bottom. */
function rowLengths(ctx: LayoutContext<GridParams>): number[] {
  const n = ctx.ids.length;
  const columns = columnCount(ctx);
  return Array.from({ length: Math.ceil(n / columns) }, (_, row) =>
    Math.min(columns, n - row * columns),
  );
}

/**
 * The column, in a row of `toLength` windows, whose center is closest to that
 * of column `column` in a row of `fromLength`. Ties go to the lower column.
 *
 * Both rows span the same width evenly, so centers compare as fractions of
 * it, (column + ½) / length, whatever the width and gap. They're compared
 * here multiplied out to integers, so rounding can't break a tie.
 */
function closestColumn(
  column: number,
  fromLength: number,
  toLength: number,
): number {
  const distance = (to: number): number =>
    Math.abs((2 * to + 1) * fromLength - (2 * column + 1) * toLength);

  let closest = 0;
  for (let to = 1; to < toLength; to++) {
    if (distance(to) < distance(closest)) closest = to;
  }
  return closest;
}

export const grid: Layout<GridParams> = {
  defaults: {},

  arrange(ctx) {
    const { rect, settings } = ctx;
    const { gap, minSize } = settings;
    const lengths = rowLengths(ctx);
    const rows = splitRect(
      rect,
      "vertical",
      evenWeights(lengths.length),
      gap,
      minSize,
    );
    const frames = rows.flatMap((row, r): Rect[] =>
      splitRect(row, "horizontal", evenWeights(lengths[r] ?? 0), gap, minSize),
    );
    return { frames, raiseOrders: [] };
  },

  neighbor(ctx, i, dir) {
    const columns = columnCount(ctx);
    const lengths = rowLengths(ctx);
    const row = Math.floor(i / columns);
    const column = i % columns;
    const length = lengths[row] ?? 0;

    switch (dir) {
      case "left":
        return column > 0 ? i - 1 : null;
      case "right":
        return column < length - 1 ? i + 1 : null;
      case "up":
      case "down": {
        const toRow = dir === "up" ? row - 1 : row + 1;
        if (toRow < 0 || toRow >= lengths.length) return null;
        const toLength = lengths[toRow] ?? 0;
        return toRow * columns + closestColumn(column, length, toLength);
      }
    }
  },
};
