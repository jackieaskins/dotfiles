// How the engine reaches windows. `adapters/window-driver.ts` implements it
// with `hs`, and `fake-driver.ts` in memory, for tests.

import type { WindowInfo } from "./match";
import type { HiddenReason } from "./space";
import type { Rect } from "./types";

/** What a window is like at one moment. */
export interface WindowSnapshot extends WindowInfo {
  id: number;
  /** False for dialogs, sheets and panels. */
  isStandard: boolean;
  /** False for fixed-size windows, such as Xcode's welcome window. */
  isResizable: boolean;
  hidden?: HiddenReason;
}

/** Windows can close at any time, so any ID may turn out not to exist. */
export interface WindowDriver {
  /** Null if the window can't be found. */
  snapshot(id: number): WindowSnapshot | null;
  /**
   * Drops anything kept about a window that has closed, which no event may
   * have reported.
   */
  forget(id: number): void;
  /** Null if the window can't be found. */
  getFrame(id: number): Rect | null;
  /**
   * Moves and resizes a window at once. False if that failed, but true doesn't
   * mean it got exactly `frame`: apps can adjust it, for example to a minimum
   * size.
   */
  setFrame(id: number, frame: Rect): boolean;
  /** The windows on showing spaces, bottom to top. */
  stackingOrder(): number[];
  /** Minimizes a window. False if that failed. */
  minimize(id: number): boolean;
  /** Unminimizes a window, which also raises it. False if that failed. */
  unminimize(id: number): boolean;
  /** Brings a window to the front. */
  raise(id: number): void;
  /**
   * Gives a window keyboard focus. False if that failed. It takes a moment, so
   * `focused` may not return it straight away.
   */
  focus(id: number): boolean;
  /**
   * Gives keyboard focus to Finder's desktop, so that keys don't go to a window
   * that's out of sight. False if Finder has a window, which would take focus
   * instead.
   */
  focusDesktop(): boolean;
  /**
   * The window with keyboard focus, if any. It may be one we don't manage,
   * such as Spotlight's.
   */
  focused(): number | null;
}
