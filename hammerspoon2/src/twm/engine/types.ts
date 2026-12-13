// Types shared by the engine and the config. The engine is the lower layer:
// the config imports from here, never the other way round. (Engine files that
// read config data do import its types, but only types.) Pure data, so nothing
// here may reference `hs` at runtime.

// Each list of names is a constant that its type comes from, so that code
// checking a value at runtime, such as the config's loader and the saved
// state's shape check, can't fall behind the type.

export const ORIENTATIONS = ["horizontal", "vertical"] as const;
export type Orientation = (typeof ORIENTATIONS)[number];
export type Direction = "left" | "right" | "up" | "down";

/** A rectangle in screen points. Field names match `HSRect`. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

/** Space kept clear inside each edge of a screen. */
export interface Padding {
  /** @minimum 0 */
  top: number;
  /** @minimum 0 */
  right: number;
  /** @minimum 0 */
  bottom: number;
  /** @minimum 0 */
  left: number;
}

export const LAYOUT_KINDS = ["stack", "grid", "main-stack"] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

export interface StackParams {
  orientation: Orientation;
}

export interface GridParams {
  /**
   * Defaults to ⌈√n⌉ for n windows.
   * @asType integer
   * @minimum 1
   */
  columns?: number;
}

export const MAIN_POSITIONS = ["start", "end"] as const;
export type MainPosition = (typeof MAIN_POSITIONS)[number];

export interface MainStackParams {
  /** Horizontal puts the areas side by side, vertical one above the other. */
  orientation: Orientation;
  /** Where the main area is: the start is the left or top, by orientation. */
  mainPosition: MainPosition;
  /**
   * The main area's share of the main axis.
   * @minimum 0
   * @maximum 1
   */
  ratio: number;
  /**
   * Windows in the main area; at least 1.
   * @asType integer
   * @minimum 1
   */
  mainCount: number;
}

export interface LayoutParamsByKind {
  stack: StackParams;
  grid: GridParams;
  "main-stack": MainStackParams;
}

/** A space that has commands to go to it and move windows to it. */
type SpaceNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** A command for the space with a number, which is its last character. */
export type SpaceCommand =
  | `move-to-space-${SpaceNumber}`
  // Virtual backend only: on the native one, macOS's own shortcuts switch.
  | `go-to-space-${SpaceNumber}`;

/** What a hotkey can do. The config uses these names to rebind them. */
export type Command =
  | "layout-next"
  | "layout-previous"
  | "stack-toggle"
  | "flip-orientation"
  | "flip-main"
  | "main-count-down"
  | "main-count-up"
  | "promote"
  | "grow"
  | "shrink"
  | "reset-sizes"
  | `focus-${Direction}`
  | `swap-${Direction}`
  | "float-toggle"
  | SpaceCommand
  | "reset-space"
  | "reset-profile"
  | "restore-all";

/** Where spaces come from: macOS's Spaces, or the TWM's own. */
export type BackendKind = "native" | "virtual";
