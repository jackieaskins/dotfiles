// Every space, and what happens across them. Like those in `space.ts`,
// functions here change the state they're given in place.

import type { LayoutConfig } from "../config/schema";
import type { SpaceRef } from "./backend";
import {
  addFloating,
  allWindows,
  checkInvariants,
  createSpace,
  hasWindow,
  removeWindow,
  type SpaceState,
} from "./space";

/** Plain JSON, so it can be saved as is. */
export interface TwmState {
  /** The set of displays that `spaces` is for; see `displaySet`. */
  displays: string;
  spaces: Record<SpaceRef, SpaceState>;
  /**
   * The spaces of other sets of displays, for when they're next connected. Sets
   * can have desktops in common, but each has its own spaces.
   */
  saved: Record<string, Record<SpaceRef, SpaceState>>;
}

export function createState(displays: string): TwmState {
  return { displays, spaces: {}, saved: {} };
}

/** A key for the set of connected displays, whatever order they're in. */
export function displaySet(screens: readonly { uuid: string }[]): string {
  return screens
    .map(({ uuid }) => uuid)
    .sort()
    .join(",");
}

/** The UUIDs of a set of displays, from its key. */
export function displayUuids(displays: string): string[] {
  return displays === "" ? [] : displays.split(",");
}

/**
 * Saves the spaces, and brings back those of another set of displays. There are
 * none if it's new.
 */
export function switchDisplays(state: TwmState, displays: string): void {
  if (displays === state.displays) return;
  const { [displays]: spaces = {}, ...others } = state.saved;
  state.saved = { ...others, [state.displays]: state.spaces };
  state.displays = displays;
  state.spaces = spaces;
}

/** Removes a window that has closed from every set of displays. */
export function removeFromAll(state: TwmState, windowId: number): void {
  for (const spaces of [state.spaces, ...Object.values(state.saved)]) {
    for (const space of Object.values(spaces)) removeWindow(space, windowId);
  }
}

/** A desktop's space. If it's new, it's created with `layout`. */
export function ensureSpace(
  state: TwmState,
  ref: SpaceRef,
  layout: LayoutConfig,
): SpaceState {
  if (!(ref in state.spaces)) state.spaces[ref] = createSpace(layout);
  return state.spaces[ref];
}

/** Drops a space, and returns the windows that were still on it. */
export function dropSpace(state: TwmState, ref: SpaceRef): number[] {
  const { [ref]: dropped, ...rest } = state.spaces;
  state.spaces = rest;
  return allWindows(dropped);
}

/** The space a window is on, tiled or floating. */
export function findWindow(
  state: TwmState,
  windowId: number,
): SpaceRef | undefined {
  return Object.keys(state.spaces).find((ref) =>
    hasWindow(state.spaces[ref], windowId),
  );
}

/**
 * Moves a window to another space. If it's floating, it stays so; otherwise
 * `place` adds it to the space's list. It loses its old place in the list, and
 * its floating frame, which may be on another screen.
 */
export function transferWindow(
  state: TwmState,
  windowId: number,
  to: SpaceRef,
  place: (space: SpaceState) => void,
): void {
  const from = findWindow(state, windowId);
  if (from === undefined || from === to) return;

  const source = state.spaces[from];
  const target = state.spaces[to];
  const isFloating = source.floating.some(
    (entry) => entry.windowId === windowId,
  );
  removeWindow(source, windowId);
  if (isFloating) addFloating(target, windowId);
  else place(target);
}

/**
 * Exchanges two tiled windows on different spaces: each takes the other's
 * place in its list. Like `transferWindow`, each loses what its old space knew
 * of it. Does nothing unless both are tiled, on different spaces.
 */
export function exchangeWindows(state: TwmState, a: number, b: number): void {
  const refA = findWindow(state, a);
  const refB = findWindow(state, b);
  if (refA === undefined || refB === undefined || refA === refB) return;

  const spaceA = state.spaces[refA];
  const spaceB = state.spaces[refB];
  const i = spaceA.windows.findIndex(({ windowId }) => windowId === a);
  const j = spaceB.windows.findIndex(({ windowId }) => windowId === b);
  if (i === -1 || j === -1) return;
  removeWindow(spaceA, a);
  removeWindow(spaceB, b);
  spaceA.windows.splice(i, 0, { windowId: b });
  spaceB.windows.splice(j, 0, { windowId: a });
}

/**
 * What's wrong with the state; empty if nothing is. A window can be in several
 * sets of displays, but only on one space in each.
 */
export function checkStateInvariants(state: TwmState): string[] {
  return [state.spaces, ...Object.values(state.saved)].flatMap(checkSpaces);
}

function checkSpaces(byRef: Record<SpaceRef, SpaceState>): string[] {
  const spaces = Object.values(byRef);
  const ids = spaces.flatMap((space) => [...new Set(allWindows(space))]);
  const problems = spaces.flatMap(checkInvariants);
  if (new Set(ids).size !== ids.length) {
    problems.push("a window is on several spaces");
  }
  return problems;
}
