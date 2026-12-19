// An in-memory window driver, for tests.

import type { WindowDriver, WindowSnapshot } from "./driver";
import type { Rect } from "./types";

export interface FakeWindow extends Omit<WindowSnapshot, "id"> {
  frame: Rect;
  /** `setFrame` makes the window at least this big. */
  minSize?: { w: number; h: number };
  /** `setFrame` leaves the window where it is, so it can't be parked. */
  immovable?: boolean;
}

/** A call that changes a window. */
export type FakeCall =
  | { method: "setFrame"; id: number; frame: Rect }
  | { method: "raise"; id: number }
  | { method: "minimize"; id: number }
  | { method: "unminimize"; id: number }
  | { method: "focus"; id: number }
  /** `id` is always 0, Finder's desktop's. */
  | { method: "focusDesktop"; id: 0 };

export class FakeDriver implements WindowDriver {
  /** Every call that changes a window, oldest first, even a missing one. */
  calls: FakeCall[] = [];
  /** The window with keyboard focus. Needn't be one that was added. */
  focusedId: number | null = null;
  /** What `stackingOrder` returns. `raise` doesn't change it. */
  stacking: number[] = [];
  /** The windows that `forget` was called with. */
  readonly forgotten = new Set<number>();
  private readonly windows = new Map<number, FakeWindow>();

  /**
   * Opens a window: a visible, standard, resizable one, except for what
   * `window` says.
   */
  add(id: number, window: Partial<FakeWindow> = {}): void {
    this.windows.set(id, {
      bundleID: "com.example.app",
      appName: "App",
      title: "Window",
      isStandard: true,
      isResizable: true,
      frame: { x: 0, y: 0, w: 100, h: 100 },
      ...window,
    });
  }

  /** Changes a window from outside, as its app or the user would. */
  update(id: number, changes: Partial<FakeWindow>): void {
    const window = this.windows.get(id);
    if (!window) throw new Error(`No window ${String(id)}`);
    Object.assign(window, changes);
  }

  /** Closes a window, so that it can't be found. */
  remove(id: number): void {
    this.windows.delete(id);
  }

  forget(id: number): void {
    this.forgotten.add(id);
  }

  /** Every open window, oldest first. */
  ids(): number[] {
    return [...this.windows.keys()];
  }

  snapshot(id: number): WindowSnapshot | null {
    const window = this.windows.get(id);
    if (!window) return null;
    const { bundleID, appName, title, isStandard, isResizable, hidden } =
      window;
    return {
      id,
      bundleID,
      appName,
      title,
      isStandard,
      isResizable,
      ...(hidden && { hidden }),
    };
  }

  getFrame(id: number): Rect | null {
    const window = this.windows.get(id);
    return window ? { ...window.frame } : null;
  }

  setFrame(id: number, frame: Rect): boolean {
    this.calls.push({ method: "setFrame", id, frame: { ...frame } });
    const window = this.windows.get(id);
    if (!window) return false;
    if (window.immovable) return true;
    const { minSize = { w: 0, h: 0 } } = window;
    window.frame = {
      x: frame.x,
      y: frame.y,
      w: Math.max(frame.w, minSize.w),
      h: Math.max(frame.h, minSize.h),
    };
    return true;
  }

  stackingOrder(): number[] {
    return [...this.stacking];
  }

  minimize(id: number): boolean {
    this.calls.push({ method: "minimize", id });
    const window = this.windows.get(id);
    if (!window) return false;
    window.hidden = "minimized";
    return true;
  }

  /** Leaves a window hidden for another reason as it is. */
  unminimize(id: number): boolean {
    this.calls.push({ method: "unminimize", id });
    const window = this.windows.get(id);
    if (!window) return false;
    if (window.hidden === "minimized") delete window.hidden;
    return true;
  }

  raise(id: number): void {
    this.calls.push({ method: "raise", id });
  }

  /** Leaves `focusedId` alone, since real windows take a moment to focus. */
  focus(id: number): boolean {
    this.calls.push({ method: "focus", id });
    return this.windows.has(id);
  }

  /** Leaves `focusedId` alone, like `focus`. */
  focusDesktop(): boolean {
    this.calls.push({ method: "focusDesktop", id: 0 });
    return true;
  }

  focused(): number | null {
    return this.focusedId;
  }
}
