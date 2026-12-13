// A space: its window list, its layout and its floating windows.
//
// Functions here change the space they're given in place. Layout params are
// the exception: a params object is never changed, only replaced, since it can
// be shared with a layout's defaults. Functions given a window that isn't on
// the space do nothing.

import type {
  LayoutConfig,
  LayoutConfigOf,
  SpaceConfig,
} from "../config/schema";
import type { Claim } from "./claims";
import { layouts } from "./layouts/registry";
import type { LayoutKind, LayoutParamsByKind, Rect } from "./types";

export const HIDDEN_REASONS = [
  "minimized",
  "fullscreen",
  "app-hidden",
] as const;
/** `"app-hidden"`: its app was hidden, with ⌘H. */
export type HiddenReason = (typeof HIDDEN_REASONS)[number];

export interface WindowEntry {
  windowId: number;
  /** Set when a config claim placed it. */
  claimId?: string;
  /** Keeps its index, but layouts skip it. */
  hidden?: HiddenReason;
  /** Its last floating frame, kept for the next time it floats. */
  floatFrame?: Rect;
}

export interface FloatingEntry {
  windowId: number;
  /** Kept for when it's unfloated. */
  claimId?: string;
  /** List index to unfloat into. Undefined if it has never been tiled. */
  returnIndex?: number;
  /** Last floating frame. */
  frame?: Rect;
}

/** Plain JSON, so it can be saved as is. */
export interface SpaceState {
  windows: WindowEntry[];
  layout: LayoutKind;
  /** Holds the kinds used so far; always includes `layout`. */
  params: Partial<LayoutParamsByKind>;
  /** The layout to go back to; set by the stack toggle. */
  previousLayout?: LayoutKind;
  /** Windows on this space, most recently focused first. */
  focusHistory: number[];
  floating: FloatingEntry[];
}

// ------------------------------------------------------------------ //
//                         Spaces and Params                          //
// ------------------------------------------------------------------ //

/** An empty space, from its config or from a default layout. */
export function createSpace(config: SpaceConfig | LayoutConfig): SpaceState {
  const layout = "windows" in config ? config.layout : config;
  const space: SpaceState = {
    windows: [],
    layout: layout.layout,
    params: {},
    focusHistory: [],
    floating: [],
  };
  setInitialParams(space, layout);
  return space;
}

/**
 * Puts a space back to how it was created with `config`, but with the windows it
 * has now. `place` must add each one again, tiled or floating. They come oldest
 * first, which is the order of their IDs.
 */
export function resetSpace(
  space: SpaceState,
  config: SpaceConfig | LayoutConfig,
  place: (windowId: number) => void,
): void {
  const ids = allWindows(space).sort((a, b) => a - b);
  const hidden = new Map(
    space.windows.map((entry) => [entry.windowId, entry.hidden]),
  );
  const { focusHistory } = space;
  delete space.previousLayout;
  Object.assign(space, createSpace(config), { focusHistory });

  for (const id of ids) {
    place(id);
    setHidden(space, id, hidden.get(id));
  }
}

function setInitialParams<K extends LayoutKind>(
  space: SpaceState,
  { layout, params }: LayoutConfigOf<K>,
): void {
  setParams(space, layout, { ...layouts[layout].defaults, ...params });
}

/** The space's params for a layout kind, or its defaults if never used. */
export function getParams<K extends LayoutKind>(
  space: SpaceState,
  kind: K,
): LayoutParamsByKind[K] {
  const params: Partial<LayoutParamsByKind>[K] = space.params[kind];
  return params ?? layouts[kind].defaults;
}

export function setParams<K extends LayoutKind>(
  space: SpaceState,
  kind: K,
  params: LayoutParamsByKind[K],
): void {
  space.params[kind] = params;
}

// ------------------------------------------------------------------ //
//                         Finding Windows                            //
// ------------------------------------------------------------------ //

function indexOfWindow(space: SpaceState, windowId: number): number {
  return space.windows.findIndex((entry) => entry.windowId === windowId);
}

/** Whether a window is on the space, tiled or floating. */
export function hasWindow(space: SpaceState, windowId: number): boolean {
  return allWindows(space).includes(windowId);
}

/** Every window on the space, tiled or floating, hidden or not. */
export function allWindows(space: SpaceState): number[] {
  return [...space.windows, ...space.floating].map(({ windowId }) => windowId);
}

/** The windows to lay out, in list order: those that aren't hidden. */
export function visibleWindows(space: SpaceState): number[] {
  return space.windows
    .filter((entry) => entry.hidden === undefined)
    .map((entry) => entry.windowId);
}

// ------------------------------------------------------------------ //
//                   Adding and Removing Windows                      //
// ------------------------------------------------------------------ //

function insertAt(space: SpaceState, index: number, entry: WindowEntry): void {
  if (hasWindow(space, entry.windowId)) return;
  space.windows.splice(index, 0, entry);
}

/**
 * Adds a window placed by `claim`, after the last window whose claim has a
 * lower or equal rank, or at the start if there's none. Windows without a
 * claim on this space don't count. `claims` must hold all of this space's
 * claims; any others are ignored.
 */
export function insertByClaim(
  space: SpaceState,
  windowId: number,
  claim: Claim,
  claims: Claim[],
): void {
  const ranks = new Map(
    claims
      .filter(
        (other) =>
          other.profile === claim.profile &&
          other.screen === claim.screen &&
          other.space === claim.space,
      )
      .map(({ id, rank }) => [id, rank]),
  );
  const before = space.windows.findLastIndex(({ claimId }) => {
    const rank = claimId === undefined ? undefined : ranks.get(claimId);
    return rank !== undefined && rank <= claim.rank;
  });
  insertAt(space, before + 1, { windowId, claimId: claim.id });
}

/** Adds a window at the end of the list. */
export function appendWindow(space: SpaceState, windowId: number): void {
  insertAt(space, space.windows.length, { windowId });
}

/**
 * Adds a window after the most recently focused one in the list, or at the
 * end if none has been focused.
 */
export function insertAfterRecentFocus(
  space: SpaceState,
  windowId: number,
): void {
  const recent = space.focusHistory
    .map((id) => indexOfWindow(space, id))
    .find((index) => index !== -1);
  const last = space.windows.length - 1;
  insertAt(space, (recent ?? last) + 1, { windowId });
}

/** Removes a window from the space and everything the space knows of it. */
export function removeWindow(space: SpaceState, windowId: number): void {
  space.windows = space.windows.filter((entry) => entry.windowId !== windowId);
  space.floating = space.floating.filter(
    (entry) => entry.windowId !== windowId,
  );
  space.focusHistory = space.focusHistory.filter((id) => id !== windowId);
}

// ------------------------------------------------------------------ //
//                          Window State                              //
// ------------------------------------------------------------------ //

/** Hides a window from the layout, or shows it again with `undefined`. */
export function setHidden(
  space: SpaceState,
  windowId: number,
  hidden: HiddenReason | undefined,
): void {
  const entry = space.windows.find((other) => other.windowId === windowId);
  if (hidden === undefined) delete entry?.hidden;
  else if (entry) entry.hidden = hidden;
}

/** Makes a window, tiled or floating, the most recently focused. */
export function recordFocus(space: SpaceState, windowId: number): void {
  if (!hasWindow(space, windowId)) return;
  space.focusHistory = [
    windowId,
    ...space.focusHistory.filter((id) => id !== windowId),
  ];
}

/** Adds a window that starts out floating. */
export function addFloating(space: SpaceState, windowId: number): void {
  if (!hasWindow(space, windowId)) space.floating.push({ windowId });
}

/** Takes a window out of the list and floats it. */
export function floatWindow(space: SpaceState, windowId: number): void {
  const index = indexOfWindow(space, windowId);
  if (index === -1) return;

  const { claimId, floatFrame } = space.windows[index];
  space.windows.splice(index, 1);
  space.floating.push({
    windowId,
    returnIndex: index,
    ...(claimId !== undefined && { claimId }),
    ...(floatFrame && { frame: floatFrame }),
  });
}

/**
 * Puts a floating window back in the list, as near as it can to its place. If
 * it's never been tiled it has none, so `placeNew` adds it to the list.
 * `frame` is where it is now, kept for the next time it floats.
 */
export function unfloatWindow(
  space: SpaceState,
  windowId: number,
  frame: Rect,
  placeNew: () => void,
): void {
  const entry = space.floating.find((other) => other.windowId === windowId);
  if (!entry) return;
  space.floating = space.floating.filter((other) => other !== entry);

  const { claimId, returnIndex } = entry;
  if (returnIndex === undefined) {
    placeNew();
  } else {
    insertAt(space, Math.min(returnIndex, space.windows.length), {
      windowId,
      ...(claimId !== undefined && { claimId }),
    });
  }
  const tiled = space.windows.find((other) => other.windowId === windowId);
  if (tiled) tiled.floatFrame = frame;
}

// ------------------------------------------------------------------ //
//                          Window Order                              //
// ------------------------------------------------------------------ //

/** Exchanges two windows' places in the list. */
export function swapWindows(space: SpaceState, a: number, b: number): void {
  const i = indexOfWindow(space, a);
  const j = indexOfWindow(space, b);
  if (i === -1 || j === -1) return;
  [space.windows[i], space.windows[j]] = [space.windows[j], space.windows[i]];
}

/**
 * Swaps a window with the first in the list, or with the second if it's
 * already first. Hidden windows don't count, so the window promoted always
 * ends up first on screen.
 */
export function promote(space: SpaceState, windowId: number): void {
  const visible = visibleWindows(space);
  const other = visible.at(visible.indexOf(windowId) === 0 ? 1 : 0);
  if (other === undefined || !visible.includes(windowId)) return;
  swapWindows(space, windowId, other);
}

// ------------------------------------------------------------------ //
//                            Invariants                              //
// ------------------------------------------------------------------ //

/** What's wrong with a space; empty if nothing is. */
export function checkInvariants(space: SpaceState): string[] {
  const problems: string[] = [];
  const ids = allWindows(space);
  const mainStack = space.params["main-stack"];

  if (new Set(ids).size !== ids.length) {
    problems.push("a window is on the space twice");
  }
  if (new Set(space.focusHistory).size !== space.focusHistory.length) {
    problems.push("a window is in focusHistory twice");
  }
  for (const id of space.focusHistory) {
    if (!ids.includes(id)) {
      problems.push(`focusHistory has unknown window ${String(id)}`);
    }
  }
  if (mainStack && mainStack.mainCount < 1) {
    problems.push("mainCount is less than 1");
  }
  if (!space.params[space.layout]) {
    problems.push("the layout has no params");
  }
  return problems;
}
