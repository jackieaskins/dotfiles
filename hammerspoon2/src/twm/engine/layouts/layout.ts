// The interface every layout kind implements. Layouts are pure: they work on
// list indices and rects, and never touch windows or change their context.

import type { Direction, Rect, Size } from "../types";

/** Settings a layout needs, already resolved for its screen. */
export interface LayoutSettings {
  /** Space between windows, in points. */
  gap: number;
  /** Width of the strip each covered window of a stack shows, in points. */
  peek: number;
  /** No window gets smaller than this, in points, when space allows. */
  minSize: number;
  /** By ID, windows known not to get smaller than this, in points. */
  windowMinSizes?: ReadonlyMap<number, Partial<Size>>;
}

/** `P` is the params type of the layout being used. */
export interface LayoutContext<P> {
  /** Visible window IDs in list order, with hidden windows left out. */
  ids: number[];
  /** The screen's usable rect. */
  rect: Rect;
  params: P;
  /**
   * For each index, the window's position in the focus history: 0 is the most
   * recently focused, Infinity never focused.
   */
  focusRank: number[];
  settings: LayoutSettings;
}

export interface Arrangement {
  /** One frame per window, in list order. */
  frames: Rect[];
  /**
   * Lists of indices, each from bottom to top. Windows that share no list can
   * be in any order.
   */
  raiseOrders: number[][];
}

/**
 * A layout kind. Every `i` is an index into `ctx.ids`. Methods that return
 * params never change the ones they're given, and return the same object if
 * there's nothing to change.
 */
export interface Layout<P> {
  /** Params for a space's first use of this layout. Copy before changing. */
  defaults: P;

  arrange(ctx: LayoutContext<P>): Arrangement;

  /** The window in direction `dir` from window `i`, or null if none. */
  neighbor(ctx: LayoutContext<P>, i: number, dir: Direction): number | null;

  /**
   * Params after the user drags an edge of window `i`. `edge` is the side that
   * moved. `delta` is how far, in points and in screen coordinates: positive
   * is right or down, whichever edge it is. So dragging a right edge rightwards
   * is `("right", +Δ)`, and dragging a left edge leftwards, which also makes
   * the window bigger, is `("left", -Δ)`.
   *
   * Without this method, resized windows snap back.
   */
  resize?(ctx: LayoutContext<P>, i: number, edge: Direction, delta: number): P;

  /**
   * Params after growing window `i` by `step` points, or shrinking it if
   * `step` is negative. Without this method, grow and shrink do nothing.
   */
  grow?(ctx: LayoutContext<P>, i: number, step: number): P;

  /** Without this method, flipping the orientation does nothing. */
  flipOrientation?(params: P): P;
}
