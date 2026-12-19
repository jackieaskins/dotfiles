// How the engine reaches screens and spaces. `adapters/native-spaces.ts`
// implements it with macOS's Spaces, `virtual-spaces.ts` with spaces of its
// own, and `fake-backend.ts` in memory, for tests.

import type { SpaceState } from "./space";
import type { Rect } from "./types";

/** Identifies a space, even across restarts. For native Spaces, its UUID. */
export type SpaceRef = string;

export interface DesktopInfo {
  ref: SpaceRef;
  /** The number Mission Control shows, which runs across all the screens. */
  number: number;
}

/** What a screen is like at one moment. */
export interface ScreenInfo {
  uuid: string;
  /** The name macOS gives the display, such as "Built-in Retina Display". */
  name: string;
  /** Without the menu bar and Dock. */
  frame: Rect;
  /** The whole display, with the menu bar and Dock. */
  fullFrame: Rect;
  /** In order, without fullscreen spaces. */
  desktops: DesktopInfo[];
  /** Null if it's showing a fullscreen app. */
  showing: SpaceRef | null;
}

/** Spaces, screens and windows can go at any time, so any may not exist. */
export interface SpaceBackend {
  /** Every connected screen, in the order that desktops are numbered. */
  screens(): ScreenInfo[];
  /** The space with keyboard focus. Null if it's a fullscreen app's. */
  focusedSpace(): SpaceRef | null;
  /**
   * The desktops a window is on. A hidden window may be on every one, or none;
   * a fullscreen one, or one that doesn't exist, is on none.
   */
  desktopsOfWindow(id: number): SpaceRef[];
  /**
   * Adds or removes desktops at the end of a screen until it has `count` (at
   * least one). Windows on removed desktops go to the screen's others. Native
   * only: virtual spaces always number what the config says.
   */
  fitSpaces?(screenUuid: string, count: number): Promise<void>;
  /**
   * Moves a window to a desktop without changing what any display shows.
   * Resolves once the window is there, or rejects if it can't be moved.
   */
  moveWindow(id: number, to: SpaceRef): Promise<void>;
  /**
   * Whether `moveWindow` can move a window to a desktop now. Native desktops
   * can only be reached while they're showing; virtual ones always can.
   */
  canMoveWindowTo(ref: SpaceRef): boolean;
  /**
   * Moves a window to a desktop that `moveWindow` can't reach, by carrying it
   * there, which shows that desktop. Only for the focused window, on a showing
   * desktop. Resolves once it's there, or rejects. Native only.
   */
  carryWindow?(id: number, to: SpaceRef): Promise<void>;
  /**
   * Starts showing a desktop on its screen. Returns straight away: the switch
   * lands later, and the pass after it sees it.
   */
  activate(ref: SpaceRef): void;
  /**
   * Whether windows on a desktop can be laid out now. Native desktops always
   * can, even hidden ones; virtual ones only while showing.
   */
  canPlaceWindowsOn(ref: SpaceRef): boolean;
}

/**
 * What a backend that hides windows by parking them can also do. Separate from
 * `SpaceBackend`, since the native one has nothing to restore.
 */
export interface Parking {
  /** Shows every window on the space showing on its display. */
  restoreAll(): void;
  /**
   * Whether a window is minimized because it wouldn't park, so it's parked
   * rather than hidden.
   */
  isParkedByMinimizing(id: number): boolean;
  /**
   * Parks or shows windows as their spaces are, at startup and once displays
   * have changed, and shows any other parked window. `spaces` are the TWM's
   * spaces for the connected displays, and `windows` every window it could
   * manage.
   */
  recover(spaces: Record<SpaceRef, SpaceState>, windows: number[]): void;
}
