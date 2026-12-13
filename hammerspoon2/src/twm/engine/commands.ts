// Commands on one space's layout, and arranging its windows.
//
// Layouts work on list indices, while spaces and their callers use window IDs.
// This file converts between them, always through `visibleWindows`, so an
// index never points at a hidden window. Like `space.ts`, commands change the
// space in place but replace its params.

import type { LayoutConfig } from "../config/schema";
import type { Layout, LayoutContext, LayoutSettings } from "./layouts/layout";
import { layouts } from "./layouts/registry";
import { getParams, setParams, type SpaceState, visibleWindows } from "./space";
import type {
  Direction,
  LayoutKind,
  LayoutParamsByKind,
  MainPosition,
  Orientation,
  Rect,
} from "./types";

// ------------------------------------------------------------------ //
//                             Arranging                              //
// ------------------------------------------------------------------ //

/** Any layout's params. */
type Params = LayoutParamsByKind[LayoutKind];

/** The space's layout, to use only with the space's own params. */
function currentLayout(space: SpaceState): Layout<Params> {
  return layouts[space.layout];
}

function createContext(
  space: SpaceState,
  rect: Rect,
  settings: LayoutSettings,
): LayoutContext<Params> {
  const focusRank = new Map(space.focusHistory.map((id, rank) => [id, rank]));
  const ids = visibleWindows(space);
  return {
    ids,
    rect,
    params: getParams(space, space.layout),
    focusRank: ids.map((id) => focusRank.get(id) ?? Infinity),
    settings,
  };
}

export interface SpaceArrangement {
  /** Frames by window ID. */
  frames: Map<number, Rect>;
  /**
   * Lists of window IDs, each from bottom to top. Windows that share no list
   * can be in any order.
   */
  raiseOrders: number[][];
}

/** Where each visible window goes. `rect` is the screen's usable rect. */
export function arrangeSpace(
  space: SpaceState,
  rect: Rect,
  settings: LayoutSettings,
): SpaceArrangement {
  const ctx = createContext(space, rect, settings);
  const { ids } = ctx;
  const { frames, raiseOrders } = currentLayout(space).arrange(ctx);
  return {
    frames: new Map(ids.map((id, i) => [id, frames[i]])),
    raiseOrders: raiseOrders.map((order) => order.map((i) => ids[i])),
  };
}

// ------------------------------------------------------------------ //
//                             Neighbors                              //
// ------------------------------------------------------------------ //

/**
 * The window that the layout says is in direction `dir` from another. Null if
 * there's none, or the other window isn't visible on the space.
 */
export function neighborWindow(
  space: SpaceState,
  windowId: number,
  dir: Direction,
  rect: Rect,
  settings: LayoutSettings,
): number | null {
  const ctx = createContext(space, rect, settings);
  const i = ctx.ids.indexOf(windowId);
  if (i === -1) return null;
  const neighbor = currentLayout(space).neighbor(ctx, i, dir);
  return neighbor === null ? null : ctx.ids[neighbor];
}

// ------------------------------------------------------------------ //
//                              Resizing                              //
// ------------------------------------------------------------------ //

/**
 * Grows a window by `step` points, or shrinks it if negative. Does nothing if
 * the layout can't, or the window isn't visible on the space.
 */
export function growWindow(
  space: SpaceState,
  windowId: number,
  step: number,
  rect: Rect,
  settings: LayoutSettings,
): void {
  const ctx = createContext(space, rect, settings);
  const i = ctx.ids.indexOf(windowId);
  if (i === -1) return;
  const params = currentLayout(space).grow?.(ctx, i, step);
  if (params) setParams(space, space.layout, params);
}

/**
 * Applies a drag of one of a window's edges; see `Layout.resize` for `edge`
 * and `delta`. Does nothing if the layout can't resize, or the window isn't
 * visible on the space.
 */
export function resizeWindow(
  space: SpaceState,
  windowId: number,
  edge: Direction,
  delta: number,
  rect: Rect,
  settings: LayoutSettings,
): void {
  const ctx = createContext(space, rect, settings);
  const i = ctx.ids.indexOf(windowId);
  if (i === -1) return;
  const params = currentLayout(space).resize?.(ctx, i, edge, delta);
  if (params) setParams(space, space.layout, params);
}

/**
 * Undoes any resizing: puts back the ratio from `initial`, the space's layout
 * in config, or the default if that's another layout. Does nothing outside
 * main-stack, since no other layout can be resized.
 */
export function resetSizes(space: SpaceState, initial: LayoutConfig): void {
  if (space.layout !== "main-stack") return;
  const { ratio } =
    initial.layout === "main-stack"
      ? initial.params
      : layouts["main-stack"].defaults;
  setParams(space, "main-stack", { ...getParams(space, "main-stack"), ratio });
}

// ------------------------------------------------------------------ //
//                          Layout Commands                           //
// ------------------------------------------------------------------ //

/** Switches layout, keeping the params of both the old and the new one. */
function setLayout(space: SpaceState, kind: LayoutKind): void {
  space.layout = kind;
  setParams(space, kind, getParams(space, kind));
}

/**
 * Switches to the next (1) or previous (-1) layout in `cycle`, wrapping
 * around. A layout that isn't in the cycle goes to the cycle's first.
 */
export function cycleLayout(
  space: SpaceState,
  cycle: LayoutKind[],
  dir: 1 | -1,
): void {
  if (cycle.length === 0) return;
  const i = cycle.indexOf(space.layout);
  const next = i === -1 ? 0 : (i + dir + cycle.length) % cycle.length;
  setLayout(space, cycle[next]);
  delete space.previousLayout;
}

/**
 * Switches to the stack layout, or back to the layout before it. Does nothing
 * on a space that's a stack to begin with.
 */
export function toggleStack(space: SpaceState): void {
  if (space.layout !== "stack") {
    space.previousLayout = space.layout;
    setLayout(space, "stack");
  } else if (space.previousLayout) {
    setLayout(space, space.previousLayout);
    delete space.previousLayout;
  }
}

/** Flips the layout's orientation, if it has one. */
export function flipOrientation(space: SpaceState): void {
  const params = getParams(space, space.layout);
  const flipped = currentLayout(space).flipOrientation?.(params);
  if (flipped) setParams(space, space.layout, flipped);
}

const LAYOUT_NAMES: Record<LayoutKind, string> = {
  stack: "Stack",
  grid: "Grid",
  "main-stack": "Main stack",
};

const MAIN_PLACES: Record<Orientation, Record<MainPosition, string>> = {
  horizontal: { start: "on the left", end: "on the right" },
  vertical: { start: "at the top", end: "at the bottom" },
};

/**
 * The space's layout, to show the user, with where its main area is or else its
 * orientation, if it has one.
 */
export function describeLayout(space: SpaceState): string {
  const name = LAYOUT_NAMES[space.layout];
  if (space.layout === "main-stack") {
    const { orientation, mainPosition } = getParams(space, "main-stack");
    return `${name}, main ${MAIN_PLACES[orientation][mainPosition]}`;
  }
  const params = getParams(space, space.layout);
  return "orientation" in params ? `${name}, ${params.orientation}` : name;
}

/** Moves the main area to the other side. Only `main-stack` has one. */
export function flipMain(space: SpaceState): void {
  if (space.layout !== "main-stack") return;
  const params = getParams(space, "main-stack");
  const mainPosition = params.mainPosition === "start" ? "end" : "start";
  setParams(space, "main-stack", { ...params, mainPosition });
}

/** Adds or takes away a main window. Only `main-stack` has them. */
export function changeMainCount(space: SpaceState, change: 1 | -1): void {
  if (space.layout !== "main-stack") return;
  const params = getParams(space, "main-stack");
  const mainCount = Math.max(1, params.mainCount + change);
  setParams(space, "main-stack", { ...params, mainCount });
}
