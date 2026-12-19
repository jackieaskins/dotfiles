// The space backend for when macOS's Spaces can't be used, or the config says
// not to: one real desktop per display, with spaces that only the TWM knows
// about. Hidden spaces' windows are parked past a corner of their display
// (see parking.ts). It only needs the window driver and the real screens, so
// it lives here, tested in Node, rather than in adapters/.

import type { VirtualScreen } from "../config/backend";
import type { Parking, ScreenInfo, SpaceBackend, SpaceRef } from "./backend";
import type { WindowDriver } from "./driver";
import { moveBetween, overlapArea, sameRect, shiftInside } from "./geometry";
import { isParked, nearestScreen, parkedFrame } from "./parking";
import { allWindows, type SpaceState } from "./space";
import { displaySet } from "./state";
import type { Rect } from "./types";

/** A connected display, as `hs.screen.all()` gives it. */
export interface RealScreen {
  uuid: string;
  name: string;
  /** Without the menu bar and Dock. */
  frame: Rect;
  /** The whole display. */
  fullFrame: Rect;
}

export interface VirtualSpacesOptions {
  driver: WindowDriver;
  /** The connected displays, in `hs.screen.all()` order. */
  screens: () => RealScreen[];
  /**
   * The displays in the order their spaces are numbered, with how many spaces
   * each has: `virtualScreens` with the config.
   */
  counts: (uuids: string[]) => VirtualScreen[];
  /**
   * On a Mac with Spaces, whether a window is on a native desktop that isn't
   * showing. Those are ignored: only the desktop each display is showing has
   * virtual spaces.
   */
  isOnOtherDesktop?: (id: number) => boolean;
  /** Called after `activate` switches, since no `spaceChange` will be. */
  onSwitch?: (ref: SpaceRef) => void;
  log?: (message: string) => void;
}

/**
 * What the virtual backend keeps between runs, beside the TWM's own state, which
 * says which space each window is on.
 */
export interface VirtualState {
  /**
   * For each set of displays (see `displaySet`), the space each display is
   * showing, by UUID, from 1.
   */
  showing: Record<string, Record<string, number>>;
  /** Where each parked window was before it was parked, by window ID. */
  frames: Record<string, Rect>;
  /** Windows that wouldn't park, so were minimized instead. */
  minimized: number[];
}

/** A display with its spaces, as of one moment. */
interface Display extends RealScreen {
  count: number;
  /** The space showing, from 1. */
  showing: number;
}

/** A space's ref: its display's UUID and its position there, from 1. */
export function virtualRef(uuid: string, index: number): SpaceRef {
  return `${uuid}:${String(index)}`;
}

/** The display UUID and position in a ref, or null if it isn't one. */
export function parseVirtualRef(
  ref: SpaceRef,
): { uuid: string; index: number } | null {
  const at = ref.lastIndexOf(":");
  const index = Number(ref.slice(at + 1));
  if (at <= 0 || !Number.isInteger(index) || index < 1) return null;
  return { uuid: ref.slice(0, at), index };
}

export class VirtualSpaces implements SpaceBackend, Parking {
  /** The space each window it has seen is on. */
  private readonly assigned = new Map<number, SpaceRef>();
  /**
   * For each set of displays, the space each display is showing, from 1, if
   * not its first.
   */
  private showingOn = new Map<string, Map<string, number>>();
  /** Spaces added with `ensureSpaces`, on top of the config's. */
  private readonly ensured = new Map<string, number>();
  /** Where each parked window was before it was parked. */
  private readonly frames = new Map<number, Rect>();
  /** Windows that wouldn't park, so were minimized instead. */
  private readonly minimized = new Set<number>();
  /** Apps already logged as needing the fallback. */
  private readonly loggedApps = new Set<string>();
  /** The last space `activate` showed. */
  private lastActivated: SpaceRef | null = null;

  constructor(private readonly options: VirtualSpacesOptions) {}

  screens(): ScreenInfo[] {
    let number = 0;
    return this.displays().map(
      ({ uuid, name, frame, fullFrame, count, showing }) => ({
        uuid,
        name,
        frame: { ...frame },
        fullFrame: { ...fullFrame },
        desktops: Array.from({ length: count }, (_, i) => ({
          ref: virtualRef(uuid, i + 1),
          number: ++number,
        })),
        showing: virtualRef(uuid, showing),
      }),
    );
  }

  /**
   * The space of the focused window if it's showing. Otherwise the space
   * showing on the display the focused window is on, then on the display of
   * the last switch, then on the first display.
   */
  focusedSpace(): SpaceRef | null {
    const displays = this.displays();
    const id = this.options.driver.focused();
    if (id !== null) {
      const ref = this.assigned.get(id);
      if (ref !== undefined && this.isShowing(ref, displays)) return ref;
      const frame = this.options.driver.getFrame(id);
      const display = frame && displayOf(frame, displays);
      if (display) return virtualRef(display.uuid, display.showing);
    }
    const last = this.lastActivated && parseVirtualRef(this.lastActivated);
    const display =
      (last && displays.find(({ uuid }) => uuid === last.uuid)) ?? displays[0];
    return display ? virtualRef(display.uuid, display.showing) : null;
  }

  /**
   * The space a window is on. One it hasn't seen goes to the space showing on
   * the display that has most of it, unless it's parked. One that's shown on a
   * display other than its space's goes to the space showing there, unless
   * it's fullscreen or hidden. A closed window is forgotten, and one on
   * another native desktop is on none.
   */
  desktopsOfWindow(id: number): SpaceRef[] {
    const { driver, isOnOtherDesktop } = this.options;
    const win = driver.snapshot(id);
    if (!win) {
      this.forget(id);
      return [];
    }
    if (!win.hidden && isOnOtherDesktop?.(id)) return [];
    const displays = this.displays();
    const ref = this.assigned.get(id);
    const home = ref === undefined ? undefined : this.findSpace(ref, displays);

    if (ref !== undefined && home) {
      if (win.hidden || !this.isShowing(ref, displays) || this.isOurs(id)) {
        return [ref];
      }
      // A window on a showing space may have been dragged to another display.
      const frame = driver.getFrame(id);
      const display = frame && displayOf(frame, displays);
      if (!display || display.uuid === home.display.uuid) return [ref];
      return [this.assign(id, virtualRef(display.uuid, display.showing))];
    }

    // New, or its display has gone. If it's parked there, it stays parked,
    // and what's known of it is kept until the display comes back.
    this.assigned.delete(id);
    const frame = driver.getFrame(id);
    const display = frame && displayOf(frame, displays);
    if (!display) return [];
    return [this.assign(id, virtualRef(display.uuid, display.showing))];
  }

  /** Adds spaces to a display until it has at least `count`. */
  ensureSpaces(screenUuid: string, count: number): Promise<void> {
    const displays = this.displays();
    if (!displays.some(({ uuid }) => uuid === screenUuid)) {
      return Promise.reject(new Error(`No screen ${screenUuid}`));
    }
    this.ensured.set(
      screenUuid,
      Math.max(count, this.ensured.get(screenUuid) ?? 0),
    );
    return Promise.resolve();
  }

  /**
   * Puts a window on a space. If that's hidden, parks the window; if it's
   * showing on another display, moves it there. Done before it resolves.
   */
  moveWindow(id: number, to: SpaceRef): Promise<void> {
    const displays = this.displays();
    const target = this.findSpace(to, displays);
    const win = this.options.driver.snapshot(id);
    if (!target) return Promise.reject(new Error(`No space ${to}`));
    if (!win) return Promise.reject(new Error(`No window ${String(id)}`));

    this.assign(id, to);
    if (target.showing === target.index) {
      this.show(id, target.display, displays);
    } else if (!win.hidden) {
      this.park(id, target.display, displays);
    }
    return Promise.resolve();
  }

  /**
   * Shows a space on its display: parks the windows of the one it replaces,
   * then puts back the frames of its own, then calls `onSwitch`.
   */
  activate(ref: SpaceRef): void {
    const displays = this.displays();
    const target = this.findSpace(ref, displays);
    if (!target) return;
    this.lastActivated = ref;
    const { display, index } = target;
    if (display.showing === index) return;

    // Park first, so that the switch looks quick: each frame write blocks.
    const outgoing = virtualRef(display.uuid, display.showing);
    for (const id of this.windowsOn(outgoing)) {
      if (!this.options.driver.snapshot(id)?.hidden) {
        this.park(id, display, displays);
      }
    }
    this.showingOf(displays).set(display.uuid, index);
    display.showing = index;
    for (const id of this.windowsOn(ref)) this.show(id, display, displays);
    this.options.onSwitch?.(ref);
  }

  /** Parking reaches every space. */
  canMoveWindowTo(): boolean {
    return true;
  }

  /** Whether a space is showing, so that its windows can be laid out. */
  canPlaceWindowsOn(ref: SpaceRef): boolean {
    return this.isShowing(ref, this.displays());
  }

  /** Whether a window is minimized because it wouldn't park. */
  isParkedByMinimizing(id: number): boolean {
    return this.minimized.has(id);
  }

  /**
   * Shows every window on the space showing on its display, and puts it on
   * that space, including those it minimized instead of parking. A window
   * whose display has gone goes to the first display.
   */
  restoreAll(): void {
    const displays = this.displays();
    const first = displays.at(0);
    if (!first) return;
    for (const [id, ref] of [...this.assigned]) {
      const place = parseVirtualRef(ref);
      const display =
        displays.find(({ uuid }) => uuid === place?.uuid) ?? first;
      const showing = virtualRef(display.uuid, display.showing);
      if (ref === showing && !this.isOurs(id)) continue;
      if (!this.options.driver.snapshot(id)) {
        this.forget(id);
        continue;
      }
      this.assign(id, showing);
      this.show(id, display, displays);
    }
    // Parked on a display that's gone, or in another set of displays.
    for (const id of new Set([...this.frames.keys(), ...this.minimized])) {
      if (this.assigned.has(id)) continue;
      if (!this.options.driver.snapshot(id)) {
        this.forget(id);
        continue;
      }
      this.showNearest(id, displays);
    }
  }

  /** What to save, to carry on from after a reload. */
  save(): VirtualState {
    return {
      showing: Object.fromEntries(
        [...this.showingOn].map(([set, showing]) => [
          set,
          Object.fromEntries(showing),
        ]),
      ),
      frames: Object.fromEntries(
        [...this.frames].map(([id, frame]) => [String(id), frame]),
      ),
      minimized: [...this.minimized],
    };
  }

  /** Carries on from what `save` gave, before `recover`. */
  load(state: VirtualState): void {
    this.showingOn = new Map(
      Object.entries(state.showing).map(([set, showing]) => [
        set,
        new Map(Object.entries(showing)),
      ]),
    );
    for (const [id, frame] of Object.entries(state.frames)) {
      this.frames.set(Number(id), frame);
    }
    for (const id of state.minimized) this.minimized.add(id);
  }

  /**
   * Puts windows where they belong, at startup or once displays have changed,
   * when they may have been shown or parked while the TWM wasn't watching.
   * `spaces` are the TWM's spaces for the connected displays, and `windows` the
   * windows it could manage. Each listed window is put on its space: parked if
   * that's hidden, and shown if it's showing. Any other window that's parked
   * is shown on the display it's nearest, which recovers from a crash, or
   * from a change to the config that dropped its space.
   */
  recover(spaces: Record<SpaceRef, SpaceState>, windows: number[]): void {
    const { driver } = this.options;
    const displays = this.displays();
    const listed = new Map<number, SpaceRef>();
    for (const [ref, space] of Object.entries(spaces)) {
      if (!this.findSpace(ref, displays)) continue;
      for (const id of allWindows(space)) listed.set(id, ref);
    }

    for (const id of new Set([...windows, ...listed.keys()])) {
      const win = driver.snapshot(id);
      const frame = driver.getFrame(id);
      if (!win || !frame) {
        if (!win) this.forget(id);
        continue;
      }
      const ref = listed.get(id);
      const target =
        ref === undefined ? undefined : this.findSpace(ref, displays);
      if (ref === undefined || !target) {
        this.assigned.delete(id);
        if (this.isOurs(id) || isParkedOn(frame, displays)) {
          this.showNearest(id, displays);
        }
        continue;
      }
      this.assign(id, ref);
      if (target.index === target.showing) {
        if (this.isOurs(id) || isParkedOn(frame, displays)) {
          this.show(id, target.display, displays);
        }
      } else if (!win.hidden) {
        this.park(id, target.display, displays);
      }
    }
  }

  // ---------------------------------------------------------------- //

  /** The connected displays in numbering order, with their spaces. */
  private displays(): Display[] {
    const real = this.options.screens();
    const counts = this.options.counts(real.map(({ uuid }) => uuid));
    const order = [
      ...counts,
      // Any it left out, which shouldn't happen.
      ...real
        .filter(({ uuid }) => !counts.some((count) => count.uuid === uuid))
        .map(({ uuid }) => ({ uuid, spaces: 1 })),
    ];
    const showingOn = this.showingOn.get(displaySet(real));
    return order.flatMap(({ uuid, spaces }) => {
      const screen = real.find((s) => s.uuid === uuid);
      if (!screen) return [];
      const count = Math.max(1, spaces, this.ensured.get(uuid) ?? 0);
      const showing = Math.min(showingOn?.get(uuid) ?? 1, count);
      return [{ ...screen, count, showing }];
    });
  }

  /** The space each of these displays is showing, which can be changed. */
  private showingOf(displays: Display[]): Map<string, number> {
    const set = displaySet(displays);
    let showing = this.showingOn.get(set);
    if (!showing) {
      showing = new Map();
      this.showingOn.set(set, showing);
    }
    return showing;
  }

  private findSpace(
    ref: SpaceRef,
    displays: Display[],
  ): { display: Display; index: number; showing: number } | undefined {
    const place = parseVirtualRef(ref);
    const display = place && displays.find(({ uuid }) => uuid === place.uuid);
    if (!place || !display || place.index > display.count) return undefined;
    return { display, index: place.index, showing: display.showing };
  }

  private isShowing(ref: SpaceRef, displays: Display[]): boolean {
    const target = this.findSpace(ref, displays);
    return target !== undefined && target.index === target.display.showing;
  }

  /** Shows a window that's on no space here, on the display it's nearest. */
  private showNearest(id: number, displays: Display[]): void {
    const frame = this.frames.get(id) ?? this.options.driver.getFrame(id);
    const display = frame && nearestDisplay(frame, displays);
    if (display) this.show(id, display, displays);
  }

  private windowsOn(ref: SpaceRef): number[] {
    return [...this.assigned]
      .filter(([, assigned]) => assigned === ref)
      .map(([id]) => id);
  }

  private assign(id: number, ref: SpaceRef): SpaceRef {
    this.assigned.set(id, ref);
    return ref;
  }

  /** Whether the backend has hidden a window, by parking or minimizing. */
  private isOurs(id: number): boolean {
    return this.frames.has(id) || this.minimized.has(id);
  }

  private forget(id: number): void {
    this.assigned.delete(id);
    this.frames.delete(id);
    this.minimized.delete(id);
  }

  /**
   * Parks a showing window past a corner of `display`. If it won't stay
   * there, minimizes it instead.
   */
  private park(id: number, display: Display, displays: Display[]): void {
    const { driver, isOnOtherDesktop } = this.options;
    // Out of sight already, and it's on no space here.
    if (isOnOtherDesktop?.(id)) return;
    const frame = driver.getFrame(id);
    if (!frame) return;
    const screens = fullFrames(displays);
    if (isParked(frame, screens)) return;
    if (this.minimized.has(id)) {
      if (driver.snapshot(id)?.hidden) return;
      this.minimized.delete(id); // Unminimized since, as from the Dock.
    }

    // One parked before and shown since keeps the frame it had then.
    const home = this.frames.get(id) ?? frame;
    this.frames.set(id, home);
    driver.setFrame(id, parkedFrame(frame, display.fullFrame, screens));
    const after = driver.getFrame(id);
    if (after && isParked(after, screens)) return;

    // It won't go. Put it back, and minimize it.
    this.frames.delete(id);
    driver.setFrame(id, home);
    if (driver.minimize(id)) this.minimized.add(id);
    this.logFallback(id);
  }

  /**
   * Shows a window on `display`, wherever it was. One that you minimized or
   * hid stays that way.
   */
  private show(id: number, display: Display, displays: Display[]): void {
    const { driver } = this.options;
    if (this.minimized.delete(id)) {
      // Its frame is where it was, which may be another display.
      const frame = driver.getFrame(id);
      const placed = frame && placeOn(frame, display, displays);
      if (frame && placed && !sameRect(frame, placed)) {
        driver.setFrame(id, placed);
      }
      driver.unminimize(id);
      return;
    }
    if (driver.snapshot(id)?.hidden) return;
    const frame = this.frames.get(id) ?? driver.getFrame(id);
    this.frames.delete(id);
    if (!frame) return;
    const placed = placeOn(frame, display, displays);
    const current = driver.getFrame(id);
    if (!current || !sameRect(current, placed)) driver.setFrame(id, placed);
  }

  private logFallback(id: number): void {
    const app = this.options.driver.snapshot(id)?.appName ?? "";
    if (this.loggedApps.has(app)) return;
    this.loggedApps.add(app);
    this.options.log?.(
      `a window of ${app || "an app"} wouldn't park, so it's minimized instead`,
    );
  }
}

/**
 * Where a frame goes to be on `display`: where it is if it's mostly there
 * already, the same place relative to the display if it's mostly on another
 * one, or else moved inside it.
 */
function placeOn(frame: Rect, display: Display, displays: Display[]): Rect {
  // Parked, with only a sliver on a display, so as near there as fits.
  if (isParkedOn(frame, displays)) {
    return shiftInside(frame, frame, display.frame);
  }
  const from = mostOverlapping(frame, displays);
  if (from?.uuid === display.uuid) return frame;
  if (from) return moveBetween(frame, from.frame, display.frame);
  return shiftInside(frame, frame, display.frame);
}

/**
 * The display that has most of a frame, or if it's parked, the one it's
 * closest to.
 */
function nearestDisplay(frame: Rect, displays: Display[]): Display | undefined {
  return isParkedOn(frame, displays)
    ? nearestScreen(frame, displays)
    : mostOverlapping(frame, displays);
}

/** The display that has most of a frame, or none if it's parked. */
function displayOf(frame: Rect, displays: Display[]): Display | undefined {
  return isParkedOn(frame, displays)
    ? undefined
    : mostOverlapping(frame, displays);
}

/** The display that has most of a frame, or none if it's on none of them. */
function mostOverlapping(
  frame: Rect,
  displays: Display[],
): Display | undefined {
  let best: { display: Display; area: number } | undefined;
  for (const display of displays) {
    const area = overlapArea(frame, display.fullFrame);
    if (area > 0 && (!best || area > best.area)) best = { display, area };
  }
  return best?.display;
}

/** Whether a frame is parked, as far as every one of `displays` goes. */
function isParkedOn(frame: Rect, displays: Display[]): boolean {
  return isParked(frame, fullFrames(displays));
}

function fullFrames(displays: Display[]): Rect[] {
  return displays.map(({ fullFrame }) => fullFrame);
}
