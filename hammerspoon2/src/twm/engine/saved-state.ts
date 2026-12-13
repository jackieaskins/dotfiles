// The state as it's saved between reloads: a JSON string, with what's needed to
// tell whether it still applies.

import {
  type FloatingEntry,
  HIDDEN_REASONS,
  type SpaceState,
  type WindowEntry,
} from "./space";
import { checkStateInvariants, type TwmState } from "./state";
import {
  type GridParams,
  LAYOUT_KINDS,
  type LayoutParamsByKind,
  MAIN_POSITIONS,
  type MainStackParams,
  ORIENTATIONS,
  type Rect,
  type StackParams,
} from "./types";
import type { VirtualState } from "./virtual-spaces";

export interface SavedState {
  /** The login session. Window IDs only mean anything within it. */
  session: string;
  /** The config that each set of displays had, by its key; see `displaySet`. */
  configs: Record<string, string>;
  state: TwmState;
  /**
   * The virtual backend's own state, if it was running. Optional, so that a
   * state saved by the native backend still loads.
   */
  virtual?: VirtualState;
}

/** The config of a set of displays, as a string to compare. */
export type ConfigFor = (displays: string) => string;

export type ParsedState =
  | { state: TwmState; virtual?: VirtualState }
  /** `invalid` if that's a bug, rather than just another session. */
  | { state?: undefined; reason: string; invalid: boolean };

/** The string to save. */
export function serializeState(
  state: TwmState,
  session: string,
  configFor: ConfigFor,
  virtual?: VirtualState,
): string {
  const sets = [state.displays, ...Object.keys(state.saved)];
  const saved: SavedState = {
    session,
    configs: Object.fromEntries(sets.map((set) => [set, configFor(set)])),
    state,
    ...(virtual && { virtual }),
  };
  return JSON.stringify(saved);
}

/**
 * The state to start from, or why there isn't one. Sets of displays whose
 * config has changed are left out; if that's the current one, it has no spaces.
 * The virtual backend's spaces showing on them are left out too, but not where
 * windows were before they were parked, which is needed to show them again.
 */
export function parseState(
  json: string,
  session: string,
  configFor: ConfigFor,
): ParsedState {
  const invalid = (reason: string): ParsedState => ({ reason, invalid: true });

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return invalid("it isn't valid JSON");
  }

  // Checked first: whatever else is in another session's state doesn't matter.
  if (isOtherSession(value, session)) {
    return { reason: "it's from another session", invalid: false };
  }
  if (!isSavedState(value)) return invalid("it has the wrong shape");

  const { configs, state, virtual } = value;
  const problems = checkStateInvariants(state);
  if (problems.length > 0) return invalid(problems.join("; "));

  const isCurrent = (set: string) => configs[set] === configFor(set);
  return {
    state: {
      displays: state.displays,
      spaces: isCurrent(state.displays) ? state.spaces : {},
      saved: Object.fromEntries(
        Object.entries(state.saved).filter(([set]) => isCurrent(set)),
      ),
    },
    ...(virtual && {
      virtual: {
        ...virtual,
        showing: Object.fromEntries(
          Object.entries(virtual.showing).filter(([set]) => isCurrent(set)),
        ),
      },
    }),
  };
}

function isOtherSession(value: unknown, session: string): boolean {
  return (
    isObject(value) &&
    typeof value.session === "string" &&
    value.session !== session
  );
}

// ------------------------------------------------------------------ //
//                               Shape                                //
// ------------------------------------------------------------------ //

type Guard<T> = (value: unknown) => value is T;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isString: Guard<string> = (value) => typeof value === "string";
const isNumber: Guard<number> = (value) => typeof value === "number";

function oneOf<T extends string>(options: readonly T[]): Guard<T> {
  return (value): value is T => options.some((option) => option === value);
}

function optional<T>(guard: Guard<T>): Guard<T | undefined> {
  return (value): value is T | undefined => value === undefined || guard(value);
}

function arrayOf<T>(guard: Guard<T>): Guard<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.every(guard);
}

function recordOf<T>(guard: Guard<T>): Guard<Record<string, T>> {
  return (value): value is Record<string, T> =>
    isObject(value) && Object.values(value).every(guard);
}

/** Needs a guard for every field, so one that's added can't be forgotten. */
function shape<T>(guards: { [K in keyof T]-?: Guard<T[K]> }): Guard<T> {
  const fields = Object.entries<Guard<unknown>>(guards);
  return (value): value is T =>
    isObject(value) && fields.every(([key, guard]) => guard(value[key]));
}

const isLayoutKind = oneOf(LAYOUT_KINDS);
const isOrientation = oneOf(ORIENTATIONS);

const isRect = shape<Rect>({
  x: isNumber,
  y: isNumber,
  w: isNumber,
  h: isNumber,
});

const isParams = shape<Partial<LayoutParamsByKind>>({
  stack: optional(shape<StackParams>({ orientation: isOrientation })),
  grid: optional(shape<GridParams>({ columns: optional(isNumber) })),
  "main-stack": optional(
    shape<MainStackParams>({
      orientation: isOrientation,
      mainPosition: oneOf(MAIN_POSITIONS),
      ratio: isNumber,
      mainCount: isNumber,
    }),
  ),
});

const isWindowEntry = shape<WindowEntry>({
  windowId: isNumber,
  claimId: optional(isString),
  hidden: optional(oneOf(HIDDEN_REASONS)),
  floatFrame: optional(isRect),
});

const isFloatingEntry = shape<FloatingEntry>({
  windowId: isNumber,
  claimId: optional(isString),
  returnIndex: optional(isNumber),
  frame: optional(isRect),
});

const isSpace = shape<SpaceState>({
  windows: arrayOf(isWindowEntry),
  layout: isLayoutKind,
  params: isParams,
  previousLayout: optional(isLayoutKind),
  focusHistory: arrayOf(isNumber),
  floating: arrayOf(isFloatingEntry),
});

const isVirtualState = shape<VirtualState>({
  showing: recordOf(recordOf(isNumber)),
  frames: recordOf(isRect),
  minimized: arrayOf(isNumber),
});

const isSavedState = shape<SavedState>({
  session: isString,
  configs: recordOf(isString),
  state: shape<TwmState>({
    displays: isString,
    spaces: recordOf(isSpace),
    saved: recordOf(recordOf(isSpace)),
  }),
  virtual: optional(isVirtualState),
});
