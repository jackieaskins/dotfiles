// Keeps every space tiled: decides what happens to windows, and lays them out
// again after each change.

import type { DesktopConfig, ResolvedDesktops } from "../config/profiles";
import type { TwmConfig } from "../config/schema";
import type { FrameApplier } from "./applier";
import type { Parking, ScreenInfo, SpaceBackend, SpaceRef } from "./backend";
import { type Claim, findClaim, isFloatByDefault } from "./claims";
import {
  arrangeSpace,
  changeMainCount,
  cycleLayout,
  describeLayout,
  flipMain,
  flipOrientation,
  growWindow,
  neighborWindow,
  resetSizes,
  resizeWindow,
  toggleStack,
} from "./commands";
import {
  draggedEdges,
  type MouseDrag,
  type Point,
  startedInside,
} from "./drag";
import type { WindowDriver, WindowSnapshot } from "./driver";
import {
  centeredRect,
  firstRectInDirection,
  moveBetween,
  rectInDirection,
  usableRect,
} from "./geometry";
import type { LayoutSettings } from "./layouts/layout";
import { isParked, showParkedWindows } from "./parking";
import {
  addFloating,
  allWindows,
  appendWindow,
  floatWindow,
  type HiddenReason,
  insertAfterRecentFocus,
  insertByClaim,
  promote,
  recordFocus,
  resetSpace,
  setHidden,
  type SpaceState,
  swapWindows,
  unfloatWindow,
  visibleWindows,
} from "./space";
import {
  createState,
  displaySet,
  dropSpace,
  ensureSpace,
  exchangeWindows,
  findWindow,
  removeFromAll,
  switchDisplays,
  transferWindow,
  type TwmState,
} from "./state";
import type {
  Command,
  Direction,
  LayoutKind,
  Rect,
  SpaceCommand,
} from "./types";

/**
 * How long after the mouse button comes up to leave windows alone. We can see
 * that before the app does, and it may still be moving its window.
 */
const RELEASE_MS = 100;

/** How long after a drag the move it caused can be reported. */
const DRAG_MS = 1000;

/** A window moved more than this often is left where it is. */
const SNAP_BACK_LIMIT = { times: 3, ms: 5000 };

/** How long a window we focus can take to become the focused one. */
const FOCUS_MS = 300;

/** How long to wait for a window to get to another desktop. */
const TRANSIT_MS = 1000;

/**
 * How long to wait for a window to be carried to another desktop: the switch
 * that carries it takes up to a second, and it's checked after.
 */
const CARRY_MS = 2500;

/**
 * How long to leave between carries, so that the last one's mouse events and
 * switch are over.
 */
const CARRY_GAP_MS = 200;

/**
 * How long a window in the carry queue gets to become focused. A carry grabs it
 * where it is, so it has to be in front.
 */
const CARRY_FOCUS_MS = 1000;

/** How often to check whether a desktop we switched to is showing yet. */
const SWITCH_POLL_MS = 100;

/**
 * How long a switch can take: a posted ⌃ N falls back to Mission Control after
 * 600 ms, which switches about 200 ms later.
 */
const SWITCH_MS = 1500;

/** How long displays have to be left alone before they've settled. */
const DISPLAYS_MS = 500;

/** How far the grow and shrink commands resize a window, in points. */
const GROW_STEP = 50;

/** How much of the space's rect a window takes up when it's first floated. */
const FLOAT_FRACTION = 0.6;

export interface ManagerOptions {
  driver: WindowDriver;
  applier: FrameApplier;
  backend: SpaceBackend;
  /** The same backend, if it hides windows by parking them. */
  parking?: Parking;
  config: TwmConfig;
  /** The config for the screens' desktops. */
  resolve: (screens: ScreenInfo[]) => ResolvedDesktops;
  /** The order of the cycle-layout commands. */
  layoutCycle: LayoutKind[];
  /** Every window we could manage, on any space. */
  windows: () => number[];
  /** The same, least recently focused first. */
  focusOrder: () => number[];
  /**
   * Gives the connected displays as many desktops as the config has spaces
   * for, adding or removing some.
   */
  fitDesktops: () => Promise<void>;
  /** Calls `pass` a moment later. */
  schedule: (pass: () => void) => void;
  /** Waits before a call, in milliseconds. */
  delay: (ms: number, callback: () => void) => void;
  /** The time in milliseconds. */
  now: () => number;
  log: (message: string) => void;
  /** Shows the user a message for a moment. */
  alert: (message: string) => void;
  /** Called after each pass, since every change to the state ends in one. */
  changed: () => void;
  /** The state to start from, if it's not to be built from config. */
  saved?: TwmState;
  /** Whether the screen is locked to start with. */
  locked?: boolean;
}

/** A desktop that exists now, with its space and config. */
interface Desktop extends DesktopConfig {
  ref: SpaceRef;
  space: SpaceState;
  /** The number Mission Control shows. */
  number: number;
  /** Its screen's UUID. */
  screen: string;
  /** The whole of the screen, without the menu bar and Dock. */
  frame: Rect;
  /** The rect to lay windows out in: the same, without the padding. */
  area: Rect;
  isShowing: boolean;
  /** Whether its windows can be laid out now: virtual ones only if showing. */
  canPlace: boolean;
}

/** The desktop showing on the display next to another, in some direction. */
interface NextDisplay {
  desktop: Desktop;
  /** The tiled window there that's nearest, if there's one. */
  id: number | null;
}

/** A window that we're moving to another desktop. */
interface Transit {
  /** Where it goes once it's there, if it's floating and changing screens. */
  frame?: Rect;
  /** Whether it's being carried there, which shows that desktop. */
  carried?: boolean;
  /** Whether it's waiting its turn in the carry queue. */
  queued?: boolean;
  /** Called once, when it's there, or has failed or taken too long. */
  done?: () => void;
}

/** A window waiting in the carry queue. */
interface QueuedCarry {
  id: number;
  /** Whether the desktop it's on has been shown, if it was hidden. */
  switched?: boolean;
  /** Whether it's been focused, so that it's in front to be grabbed. */
  focused?: boolean;
}

/**
 * Windows being moved one at a time to desktops that can't be reached without
 * switching, and what to go back to once they have.
 */
interface CarryRun {
  queue: QueuedCarry[];
  /** The desktop each screen was showing when it started. */
  showing: Map<string, SpaceRef>;
  /** The window focused when it started. It's carried last, and kept focus. */
  focused: number | null;
  /** The windows it has started moving. */
  started: Set<number>;
}

export class Manager {
  readonly state: TwmState;
  /** Every desktop, as of the last pass. */
  private desktops = new Map<SpaceRef, Desktop>();
  /** The screens, as of the last pass. */
  private screens: ScreenInfo[] = [];
  /** The profile's claims, as of the last pass. */
  private claims: Claim[] = [];
  /**
   * Windows just added, until a pass sends those claimed elsewhere. Floating
   * ones too, but only standard windows are sent: a dialog stays by its parent.
   */
  private readonly newWindows = new Set<number>();
  /**
   * Set while displays are changing, to something new each time they do. Until
   * they've settled, macOS moves windows about, so nothing is done about it.
   */
  private frozen?: symbol;
  /** Whether the screen is locked. It's frozen until a moment after. */
  private locked = false;
  /**
   * From when the screen locks until it's unfrozen. Windows can't be read while
   * it's locked, so the window filter takes them to have closed.
   */
  private ignoreClosed = false;
  private passScheduled = false;
  /**
   * The last time the left mouse button was pressed and released, until the
   * window it moved has been handled, or it's pressed again.
   */
  private lastDrag?: MouseDrag & { time: number };
  /** Where the left mouse button went down, while it's down. */
  private pressedAt?: Point;
  /** Until a moment after the button comes up, so that a drag has ended. */
  private mouseBusy = false;
  /** Windows that moved while `mouseBusy`, to handle once it isn't. */
  private readonly pendingMoves = new Set<number>();
  /** Whether a pass left something until the mouse isn't busy. */
  private passAfterMouse = false;
  /** When each window was last snapped back. */
  private readonly snapBacks = new Map<number, number[]>();

  /** Windows that commands focused, oldest first. Read with `recentFocuses`. */
  private commandFocuses: { id: number; time: number }[] = [];

  /**
   * Windows on their way to the spaces they're listed on. Until they get there,
   * macOS still has them where they were.
   */
  private readonly transits = new Map<number, Transit>();

  /** Windows being carried one at a time, if there are any. */
  private carryRun?: CarryRun;

  /** When each space was last hidden by a switch that `switched` reported. */
  private readonly hiddenAt = new Map<SpaceRef, number>();

  constructor(private readonly options: ManagerOptions) {
    const screens = options.backend.screens();
    this.state = options.saved ?? createState(displaySet(screens));
    // If they aren't the displays that the state is for, `start` freezes, and
    // switching to them comes first.
    if (!this.haveDisplaysChanged(screens)) this.setDesktops(screens);
    options.applier.onMinSize = () => {
      this.relayout();
    };
  }

  /**
   * Adds every window that isn't in the saved state. The first pass catches up
   * with any of the others that were closed or moved since it was saved.
   */
  start(): void {
    if (this.options.locked) {
      this.lock();
      return;
    }
    if (this.haveDisplaysChanged()) {
      this.freeze();
      return;
    }
    this.recoverParked(true);
    for (const id of this.managedWindows()) this.updateHidden(id);
    this.addWindows(false);
  }

  /** Handles a change to the displays, or just to how they're arranged. */
  updateDisplays(): void {
    if (this.frozen || this.haveDisplaysChanged()) this.freeze();
    else this.relayout();
  }

  /** Does nothing until displays, which are changing, have settled. */
  freeze(): void {
    const token = Symbol();
    this.frozen = token;
    this.transits.clear();
    this.carryRun = undefined;
    this.options.delay(DISPLAYS_MS, () => {
      if (this.frozen !== token || this.locked) return;
      if (isSettled(this.options.backend.screens())) void this.thaw(token);
      else this.freeze();
    });
  }

  /** Handles the screen locking: does nothing until it's unlocked. */
  lock(): void {
    this.locked = true;
    this.ignoreClosed = true;
    this.freeze();
  }

  /** Handles the screen unlocking. */
  unlock(): void {
    this.locked = false;
    this.freeze();
  }

  /** Adds a window to the space it's on, if it can be found and is shown. */
  addWindow(id: number): void {
    if (this.frozen || findWindow(this.state, id) !== undefined) return;
    const desktop = this.desktopOf(id);
    if (!desktop) {
      // A new window may not have a space yet. If so, the pass adds it.
      this.relayout();
      return;
    }
    // A hidden window's desktops can't be relied on, so wait until it's shown.
    const win = this.options.driver.snapshot(id);
    if (!win || win.hidden) return;

    if (this.startsFloating(win)) addFloating(desktop.space, id);
    else placeWindow(desktop, win, insertAfterRecentFocus);
    if (canTile(win)) this.newWindows.add(id);
    this.relayout();
  }

  /**
   * Removes a window that has closed, or that we no longer manage. Returns false
   * if it's kept, because that can't be relied on yet.
   */
  removeWindow(id: number): boolean {
    if (this.ignoreClosed) return false;
    removeFromAll(this.state, id);
    this.forget(id);
    this.relayout();
    return true;
  }

  /** Handles a window being hidden or shown, in any of the ways it can be. */
  updateHidden(id: number): void {
    const win = this.options.driver.snapshot(id);
    const space = this.spaceOf(id);
    if (win && space) setHidden(space, id, this.hiddenOf(win));
    this.relayout();
  }

  /** Handles a window being moved or resized, by anything including us. */
  handleMoved(id: number): void {
    if (this.frozen) return;
    const { applier, driver } = this.options;

    const frame = driver.getFrame(id);
    if (!frame || applier.isEcho(id, frame)) return;

    // Once it's there, it's put in place anyway.
    if (this.transits.has(id)) return;

    // Moves are reported mid-drag too, when the mouse pauses.
    if (this.mouseBusy) {
      this.pendingMoves.add(id);
      return;
    }

    const win = driver.snapshot(id);
    if (!win) return;
    if (win.hidden) {
      this.updateHidden(id);
      return;
    }

    const desktop = this.desktopOf(id);
    if (desktop && !desktop.canPlace) {
      // Parking it moved it. If it's been shown there instead, a pass sees to it.
      if (!this.isParked(frame)) this.relayout();
      return;
    }
    if (!desktop?.space.windows.some(({ windowId }) => windowId === id)) {
      // It may have moved to another space, which the pass checks.
      this.relayout();
      return;
    }
    if (this.handleDragged(desktop, id, frame)) return;
    if (applier.isAccepted(id)) {
      applier.accept(id, frame); // Keeps track of where it is.
      return;
    }
    this.snapBack(win, frame);
  }

  /** Handles the left mouse button going down. */
  mouseDown(point: Point): void {
    this.pressedAt = point;
    this.lastDrag = undefined;
    this.mouseBusy = true;
  }

  /** Handles the left mouse button coming up. */
  mouseUp(point: Point): void {
    const { delay, now } = this.options;
    const from = this.pressedAt;
    if (!from) return; // It went down before we started watching.

    this.pressedAt = undefined;
    const drag = { from, to: point, time: now() };
    this.lastDrag = drag;
    delay(RELEASE_MS, () => {
      // Pressed again since, so wait for that to end instead.
      if (this.pressedAt || this.lastDrag !== drag) return;

      this.mouseBusy = false;
      const ids = [...this.pendingMoves];
      this.pendingMoves.clear();
      for (const id of ids) this.handleMoved(id);
      if (this.passAfterMouse) this.relayout();
      this.passAfterMouse = false;
    });
  }

  /**
   * Records that a window was focused. If it's on a space that isn't showing,
   * and can't be until it's activated, activates it.
   */
  focusWindow(id: number): void {
    if (this.frozen) return;
    const desktop = this.listedDesktop(id);
    if (desktop && !desktop.canPlace && !this.wasJustHidden(desktop.ref)) {
      // First, so that the switch focuses it rather than another.
      recordFocus(desktop.space, id);
      this.activate(desktop.ref);
    }
    const recent = this.recentFocuses();
    if (recent.length > 0 && recent.at(-1) !== id) {
      // A window that quick presses went through on their way to another.
      if (recent.includes(id)) return;
      this.commandFocuses = [];
    }
    this.recordFocus(id);
    this.relayout();
  }

  /** Runs a hotkey's command on the focused space, if there is one. */
  run(command: Command): void {
    if (this.frozen) return;
    const ref = this.options.backend.focusedSpace();
    const desktop = ref === null ? undefined : this.desktops.get(ref);
    if (!desktop) return;

    const before = describeLayout(desktop.space);
    this.runCommand(command, desktop);
    const after = describeLayout(desktop.space);
    if (after !== before) this.options.alert(after);
    this.relayout();
  }

  /** The screens and their desktops, as of the last pass. */
  displays(): readonly ScreenInfo[] {
    return this.screens;
  }

  /**
   * The space with keyboard focus. Null if it's a fullscreen app's, or one
   * that wasn't there at the last pass.
   */
  focusedSpace(): SpaceRef | null {
    const ref = this.options.backend.focusedSpace();
    return ref !== null && this.desktops.has(ref) ? ref : null;
  }

  /** Switches a desktop's screen to it, unless it's showing or gone. */
  activate(ref: SpaceRef): void {
    if (this.frozen) return;
    const desktop = this.desktops.get(ref);
    if (!desktop || desktop.isShowing) return;
    this.options.backend.activate(ref);
    this.relayout();
  }

  /**
   * Handles the backend switching a display to a space, which it does itself
   * rather than through macOS. What the applier knows of the windows that were
   * parked or shown no longer holds, and focus goes to the incoming space's most
   * recently focused window, as it would with native Spaces.
   */
  switched(ref: SpaceRef): void {
    if (this.frozen) return;
    const desktop = this.desktops.get(ref);
    if (!desktop) {
      this.relayout();
      return;
    }
    const outgoing = [...this.desktops.values()].filter(
      (other) =>
        other.screen === desktop.screen && other.isShowing && other !== desktop,
    );
    const focused = this.focusedWindow();
    const wasFocusParked = outgoing.some(
      ({ space }) => focused !== null && allWindows(space).includes(focused),
    );
    for (const { ref: hidden, space } of outgoing) {
      this.hiddenAt.set(hidden, this.options.now());
      for (const id of allWindows(space)) this.options.applier.forgetPlace(id);
    }
    for (const id of allWindows(desktop.space)) {
      this.options.applier.forgetPlace(id);
    }
    // So that the focus that follows finds the space showing.
    if (!this.readDesktops()) return;

    const next = lastFocusedWindow(desktop.space, (id) => {
      const win = this.options.driver.snapshot(id);
      return win !== null && this.hiddenOf(win) === undefined;
    });
    if (next !== null) {
      this.focusTile(desktop.space, next);
    } else if (wasFocusParked) {
      // Or keys would go to a window that's out of sight.
      this.commandFocuses = [];
      this.options.driver.focusDesktop();
    }
    this.relayout();
  }

  /**
   * Focuses a window, switching to its desktop first if that isn't showing.
   * Does nothing if the window isn't on a desktop, or displays are changing.
   */
  showWindow(id: number): void {
    if (this.frozen) return;
    const desktop = this.listedDesktop(id);
    if (!desktop) return;
    if (desktop.isShowing) {
      this.focusTile(desktop.space, id);
      return;
    }

    this.activate(desktop.ref);
    this.focusOnceShowing(desktop.ref, id);
  }

  /**
   * Focuses a window once its desktop is showing, which a switch may still be
   * on its way to. Switching focuses the desktop's front window, so it waits
   * until that has happened.
   */
  private focusOnceShowing(ref: SpaceRef, id: number): void {
    const deadline = this.options.now() + SWITCH_MS;
    const check = () => {
      if (this.frozen || this.options.now() > deadline) return;
      const now = this.desktops.get(ref);
      if (now?.isShowing) this.focusTile(now.space, id);
      else this.options.delay(SWITCH_POLL_MS, check);
    };
    this.options.delay(SWITCH_POLL_MS, check);
  }

  /**
   * Soon, updates which spaces there are and which one each window is on, sends
   * new windows where they're claimed, and lays out every space. Calls made
   * before then share one pass.
   */
  relayout(): void {
    if (this.frozen || this.passScheduled) return;
    this.passScheduled = true;
    this.options.schedule(() => {
      // Displays can change, and their windows move, before any event says so.
      if (!this.readDesktops()) {
        this.passScheduled = false;
        return;
      }
      // First, so that windows it adds or removes don't cause another pass.
      const open = new Set(this.options.windows());
      for (const id of new Set([...open, ...this.managedWindows()])) {
        if (this.isGone(id, open)) this.removeClosed(id);
        else this.updatePlace(id);
      }
      this.sendClaimed();
      this.dropSpaces();
      this.reparkShown();
      this.passScheduled = false;
      this.runPass();
      this.options.changed();
    });
  }

  /**
   * Adds every window that isn't listed yet, and records which is focused. The
   * window filter's focus order is only used if the spaces' own is out of date,
   * or there's none: the filter doesn't know what was focused before it started.
   */
  private addWindows(isFocusOutdated: boolean): void {
    const { driver, focusOrder, windows } = this.options;
    const useFilter = isFocusOutdated || this.managedWindows().length === 0;
    for (const id of windows()) this.addWindow(id);
    for (const id of useFilter ? focusOrder() : [driver.focused()]) {
      if (id !== null) this.recordFocus(id);
    }
    this.relayout();
  }

  private runCommand(command: Command, desktop: Desktop): void {
    if (isSpaceCommand(command)) {
      const number = Number(command.at(-1));
      if (command.startsWith("move-to-")) this.moveToSpace(number);
      else this.goToSpace(number);
      return;
    }
    const { space } = desktop;
    const { layoutCycle } = this.options;
    switch (command) {
      case "layout-next":
        cycleLayout(space, layoutCycle, 1);
        return;
      case "layout-previous":
        cycleLayout(space, layoutCycle, -1);
        return;
      case "stack-toggle":
        toggleStack(space);
        return;
      case "flip-orientation":
        flipOrientation(space);
        return;
      case "flip-main":
        flipMain(space);
        return;
      case "main-count-down":
        changeMainCount(space, -1);
        return;
      case "main-count-up":
        changeMainCount(space, 1);
        return;
      case "promote": {
        const id = this.focusedTile(space);
        if (id !== null) promote(space, id);
        return;
      }
      case "grow":
      case "shrink": {
        const id = this.focusedTile(space);
        const step = command === "grow" ? GROW_STEP : -GROW_STEP;
        if (id !== null) {
          growWindow(space, id, step, desktop.area, this.settings(desktop));
        }
        return;
      }
      case "reset-sizes":
        resetSizes(space, desktop.layout);
        return;
      case "focus-left":
        this.focusNeighbor(desktop, "left");
        return;
      case "focus-down":
        this.focusNeighbor(desktop, "down");
        return;
      case "focus-up":
        this.focusNeighbor(desktop, "up");
        return;
      case "focus-right":
        this.focusNeighbor(desktop, "right");
        return;
      case "swap-left":
        this.swapNeighbor(desktop, "left");
        return;
      case "swap-down":
        this.swapNeighbor(desktop, "down");
        return;
      case "swap-up":
        this.swapNeighbor(desktop, "up");
        return;
      case "swap-right":
        this.swapNeighbor(desktop, "right");
        return;
      case "float-toggle":
        this.toggleFloat(desktop);
        return;
      case "reset-space":
        this.resetSpace(desktop.ref);
        return;
      case "reset-profile":
        this.resetProfile();
        return;
      case "restore-all":
        this.restoreAll();
        return;
    }
  }

  /** Shows the space with a number, on its display, if there is one. */
  private goToSpace(number: number): void {
    if (!this.readDesktops()) return;
    const to = this.numberedDesktop(number);
    if (to) this.activate(to.ref);
  }

  /**
   * Shows every parked window on the space showing on its display. Nothing
   * that the applier knows of their frames holds after that.
   */
  private restoreAll(): void {
    const { applier, backend, driver, parking } = this.options;
    if (!parking) return;
    parking.restoreAll();
    applier.forgetPlaces();
    // A pass doesn't move hidden windows, since native Spaces can't say where
    // they are, but this backend can.
    for (const desktop of this.desktops.values()) {
      for (const id of allWindows(desktop.space)) {
        const ref = backend.desktopsOfWindow(id).at(0);
        const to = ref === undefined ? undefined : this.desktops.get(ref);
        const win = driver.snapshot(id);
        if (to && to !== desktop && win) this.transfer(win, to);
      }
    }
  }

  /**
   * Focuses the focused window's neighbor, or if it has none that way, the
   * nearest window on the next display. If the focused window isn't tiled
   * here, focuses the last tiled one that was.
   */
  private focusNeighbor(desktop: Desktop, dir: Direction): void {
    const current = this.focusedTile(desktop.space);
    if (current === null) {
      const id = lastFocusedTile(desktop.space);
      if (id !== null) this.focusTile(desktop.space, id);
      return;
    }
    const id = this.neighbor(desktop, current, dir);
    if (id !== null) {
      this.focusTile(desktop.space, id);
      return;
    }
    const next = this.nextDisplay(desktop, current, dir);
    if (next?.id != null) this.focusTile(next.desktop.space, next.id);
  }

  private focusTile(space: SpaceState, id: number): void {
    const { driver, now } = this.options;
    if (!driver.focus(id)) return;
    this.commandFocuses.push({ id, time: now() });
    recordFocus(space, id);
  }

  /**
   * Swaps the focused window with its neighbor, or if it has none that way,
   * with the nearest window on the next display.
   */
  private swapNeighbor(desktop: Desktop, dir: Direction): void {
    const current = this.focusedTile(desktop.space);
    if (current === null) return;
    const other = this.neighbor(desktop, current, dir);
    if (other !== null) {
      swapWindows(desktop.space, current, other);
      return;
    }

    // Moving it to an empty desktop would be one-way: swapping back would
    // take another window with it.
    const next = this.nextDisplay(desktop, current, dir);
    const id = next?.id ?? null;
    if (!next || id === null || this.transits.has(current)) return;
    const to = next.desktop;
    const { backend } = this.options;
    if (!backend.canMoveWindowTo(to.ref)) return;
    if (!backend.canMoveWindowTo(desktop.ref)) return;

    exchangeWindows(this.state, current, id);
    recordFocus(to.space, current);
    this.forgetFrame(current);
    this.forgetFrame(id);
    this.startMove(current, to, {});
    this.startMove(id, desktop, {});
  }

  /**
   * The desktop showing on the display next to `desktop`'s in direction `dir`,
   * and its tiled window nearest to window `id`. Undefined if there's no
   * display that way, or it's showing a fullscreen app.
   */
  private nextDisplay(
    desktop: Desktop,
    id: number,
    dir: Direction,
  ): NextDisplay | undefined {
    const showing = [...this.desktops.values()].filter(
      (other) => other.isShowing && other.screen !== desktop.screen,
    );
    const frames = showing.map(({ frame }) => frame);
    const index = rectInDirection(desktop.frame, frames, dir);
    if (index === null) return undefined;
    const next = showing[index];

    const from = this.arrange(desktop).get(id);
    const tiles = [...this.arrange(next).entries()].filter(
      ([other]) => !this.transits.has(other),
    );
    const i = from
      ? firstRectInDirection(
          from,
          tiles.map(([, frame]) => frame),
          dir,
        )
      : null;
    return { desktop: next, id: i === null ? null : tiles[i][0] };
  }

  /** Where each of a desktop's tiled windows goes. */
  private arrange(desktop: Desktop): Map<number, Rect> {
    const { space, area } = desktop;
    return arrangeSpace(space, area, this.settings(desktop)).frames;
  }

  private toggleFloat(desktop: Desktop): void {
    const id = this.focusedWindow();
    if (id === null) return;
    if (visibleWindows(desktop.space).includes(id)) this.float(desktop, id);
    else this.unfloat(desktop, id);
  }

  /** Floats a tiled window where it last floated, or in the middle. */
  private float({ space, area }: Desktop, id: number): void {
    const { driver } = this.options;
    floatWindow(space, id);
    // It can be moved freely now, so what we know of its frame won't hold.
    this.forgetFrame(id);

    const entry = space.floating.find(({ windowId }) => windowId === id);
    driver.setFrame(id, entry?.frame ?? centeredRect(area, FLOAT_FRACTION));
    driver.raise(id);
  }

  /** Tiles a floating window, unless it's a dialog, fixed-size or the like. */
  private unfloat(desktop: Desktop, id: number): void {
    const { driver } = this.options;
    const win = driver.snapshot(id);
    const frame = driver.getFrame(id);
    if (!win || !canTile(win) || !frame) return;

    unfloatWindow(desktop.space, id, frame, () => {
      placeWindow(desktop, win, insertAfterRecentFocus);
    });
    // Not kept up to date while it floats.
    setHidden(desktop.space, id, this.hiddenOf(win));
  }

  /**
   * Moves the focused window to the space with a number, if there is one. If
   * the backend can't move it to that desktop, it carries it there instead,
   * which shows the desktop.
   */
  private moveToSpace(number: number): void {
    // Reordering desktops renumbers them, and no event says so.
    if (!this.readDesktops()) return;
    // Each carry holds the mouse button down until it lands.
    if (this.isCarrying()) return;
    const id = this.focusedWindow();
    if (id === null) return;
    const from = this.listedDesktop(id);
    const to = this.numberedDesktop(number);
    const win = this.options.driver.snapshot(id);
    if (!from || !to || from === to || !win || win.hidden) return;
    // macOS can leave focus on a window that's out of sight.
    if (!from.isShowing && !this.transits.has(id)) return;

    const { backend } = this.options;
    const carry = !backend.canMoveWindowTo(to.ref);
    // A carry picks the window up where it can be seen.
    if (carry && (!backend.carryWindow || this.transits.has(id))) return;

    this.sendWindow(
      win,
      from,
      to,
      () => {
        insertAfterRecentFocus(to.space, id);
      },
      carry,
    );
  }

  /**
   * Moves a window to another space, and to its desktop. If that's hidden, and
   * the window was focused, focuses another on the space it left, unless it's
   * carried, which shows that desktop. `place` adds it to the list if it's
   * tiled.
   */
  private sendWindow(
    win: WindowSnapshot,
    from: Desktop,
    to: Desktop,
    place: () => void,
    carry = false,
  ): void {
    const { driver } = this.options;
    const { id } = win;
    const wasFocused = this.focusedWindow() === id;
    // If it's still on its way to `from`, it's yet to get its frame there.
    const frame = this.transits.get(id)?.frame ?? driver.getFrame(id);

    transferWindow(this.state, id, to.ref, place);
    if (wasFocused) recordFocus(to.space, id);
    this.forgetFrame(id);
    const isFloating = to.space.floating.some(
      ({ windowId }) => windowId === id,
    );
    const transit: Transit = {
      ...(isFloating &&
        frame && { frame: moveBetween(frame, from.frame, to.frame) }),
      ...(carry && { carried: true }),
    };

    // Before it moves: if it were still its app's main window, focusing another
    // of the app's windows might switch to the desktop it's on.
    if (wasFocused && from.isShowing && !to.isShowing && !carry) {
      const next = lastFocusedTile(from.space);
      if (next === null) this.commandFocuses = [];
      else this.focusTile(from.space, next);
    }

    this.startMove(id, to, transit);
  }

  /** Starts moving a window to the desktop of the space it's listed on. */
  private startMove(id: number, to: Desktop, transit: Transit): void {
    const { backend, delay, driver, log } = this.options;
    this.transits.set(id, transit);
    const wasFocused = this.focusedWindow() === id;
    const from = backend.desktopsOfWindow(id);

    /** Returns false if it has closed, or been sent elsewhere since. */
    const finish = (): boolean => {
      const { done } = transit;
      transit.done = undefined;
      const isCurrent = this.transits.get(id) === transit;
      if (isCurrent) {
        this.transits.delete(id);
        this.relayout();
      }
      done?.();
      return isCurrent;
    };
    const move =
      transit.carried && backend.carryWindow
        ? backend.carryWindow(id, to.ref)
        : backend.moveWindow(id, to.ref);
    move.then(
      () => {
        if (!finish()) return;
        if (transit.frame) driver.setFrame(id, transit.frame);
        // The user asked to go with it, so it keeps focus whatever the switch
        // focused.
        if (wasFocused && transit.carried) this.focusTile(to.space, id);
        else if (wasFocused) this.refocus(id, from, to);
      },
      (error: unknown) => {
        if (!finish()) return;
        const win = driver.snapshot(id);
        const name = win ? `"${win.title}" (${win.appName})` : "a window";
        log(
          `couldn't move ${name} to desktop ${String(to.number)}: ` +
            String(error),
        );
      },
    );
    // A move resolves in about 50 ms. One that takes longer than this, such as
    // a hung app's, skips its frame and focus: by then they'd surprise.
    delay(transit.carried ? CARRY_MS : TRANSIT_MS, finish);
  }

  /** Whether a window is being carried to another desktop, or waiting to be. */
  private isCarrying(): boolean {
    return [...this.transits.values()].some(
      ({ carried, queued }) => carried === true || queued === true,
    );
  }

  /**
   * Whether the backend can move a window between two desktops without
   * switching. A native window can only be moved from a showing desktop, which
   * is also when one can be moved to it.
   */
  private canMoveBetween(from: SpaceRef, to: SpaceRef): boolean {
    const { backend } = this.options;
    return backend.canMoveWindowTo(from) && backend.canMoveWindowTo(to);
  }

  /**
   * Lists a window on the space it's going to, and queues it to be carried to
   * that desktop. `place` adds it to the list, unless it's listed there
   * already. Leaves passes to it until its turn.
   */
  private queueCarry(id: number, to: Desktop, place?: () => void): void {
    if (place) {
      const wasFocused = this.focusedWindow() === id;
      transferWindow(this.state, id, to.ref, place);
      if (wasFocused) recordFocus(to.space, id);
    }
    this.forgetFrame(id);
    this.transits.set(id, { queued: true });

    if (this.carryRun) {
      this.carryRun.queue.push({ id });
      return;
    }
    const run: CarryRun = {
      queue: [{ id }],
      showing: new Map(
        this.screens.flatMap(({ uuid, showing }) =>
          showing === null ? [] : [[uuid, showing] as const],
        ),
      ),
      focused: this.focusedWindow(),
      started: new Set(),
    };
    this.carryRun = run;
    // After the pass that queued it, which may queue others.
    this.options.delay(CARRY_GAP_MS, () => {
      this.nextCarry(run);
    });
  }

  /**
   * Carries the next window in the queue, or ends the run if there's none.
   * Windows whose desktops are showing go first, so that fewer switches are
   * needed, and the focused window last, so that the user ends up with it.
   */
  private nextCarry(run: CarryRun): void {
    if (this.carryRun !== run || !this.readDesktops()) return;
    run.queue = run.queue.filter(
      ({ id }) => this.transits.get(id)?.queued === true,
    );
    const others = run.queue.filter(({ id }) => id !== run.focused);
    const next =
      others.find(({ id }) => this.desktopOf(id)?.isShowing) ??
      others.at(0) ??
      run.queue.at(0);
    if (next) this.carryQueued(run, next);
    else this.endCarries(run);
  }

  /**
   * Moves a window in the queue to the desktop of the space it's listed on.
   * First, if it has to, shows the desktop it's on, and focuses it so that
   * it's in front to be grabbed.
   */
  private carryQueued(run: CarryRun, next: QueuedCarry): void {
    if (this.carryRun !== run) return;
    const { backend, delay, driver, log, now } = this.options;
    const retry = (again: () => void) => {
      delay(SWITCH_POLL_MS, again);
    };
    /** Checks `ready` until it passes, or `ms` go by, then carries on. */
    const waitFor = (ready: () => boolean, ms: number) => {
      const deadline = now() + ms;
      const check = () => {
        if (this.carryRun !== run) return;
        if (ready() || now() > deadline) this.carryQueued(run, next);
        else retry(check);
      };
      retry(check);
    };
    // A carry holds the mouse button down, so not while the user is.
    if (this.mouseBusy) {
      retry(() => {
        this.carryQueued(run, next);
      });
      return;
    }
    if (!this.readDesktops()) return; // Freezing drops the run.

    const { id } = next;
    const to = this.listedDesktop(id);
    const from = this.desktopOf(id);
    const win = driver.snapshot(id);
    if (!to || !from || !win || win.hidden || from === to) {
      // It's closed, hidden or there already: the pass lists it where it is.
      this.dequeue(run, id);
      this.nextCarry(run);
      return;
    }

    if (!backend.canMoveWindowTo(from.ref)) {
      if (next.switched) {
        log(
          `didn't send "${win.title}" (${win.appName}) to desktop ` +
            `${String(to.number)}: couldn't show desktop ` +
            `${String(from.number)}, which it's on`,
        );
        this.dequeue(run, id);
        this.nextCarry(run);
        return;
      }
      // A carry picks the window up where it can be seen.
      next.switched = true;
      backend.activate(from.ref);
      waitFor(() => backend.canMoveWindowTo(from.ref), SWITCH_MS);
      return;
    }

    const carry = !backend.canMoveWindowTo(to.ref);
    // If another window is in front of it, that's the one that's grabbed. If it
    // won't be focused, it's tried anyway.
    if (carry && !next.focused && driver.focused() !== id) {
      next.focused = true;
      driver.focus(id);
      waitFor(() => driver.focused() === id, CARRY_FOCUS_MS);
      return;
    }

    run.queue = run.queue.filter((other) => other !== next);
    run.started.add(id);
    const frame = driver.getFrame(id);
    const isFloating = to.space.floating.some(
      ({ windowId }) => windowId === id,
    );
    this.startMove(id, to, {
      ...(isFloating &&
        frame && { frame: moveBetween(frame, from.frame, to.frame) }),
      ...(carry && { carried: true }),
      done: () => {
        delay(CARRY_GAP_MS, () => {
          this.nextCarry(run);
        });
      },
    });
  }

  /** Takes a window out of the queue, for the pass to list where it is. */
  private dequeue(run: CarryRun, id: number): void {
    run.queue = run.queue.filter((other) => other.id !== id);
    this.transits.delete(id);
    this.relayout();
  }

  /**
   * Shows the desktops that were showing before the run, and focuses the
   * window that was focused. If that was carried, its display stays where it
   * went, and it keeps focus.
   */
  private endCarries(run: CarryRun): void {
    this.carryRun = undefined;
    if (!this.readDesktops()) return;
    const { focused } = run;
    if (focused === null) {
      for (const ref of run.showing.values()) this.activate(ref);
      return;
    }
    const to = this.listedDesktop(focused);
    const followed =
      run.started.has(focused) && to && this.desktopOf(focused) === to
        ? to
        : undefined;
    for (const [screen, ref] of run.showing) {
      if (followed?.screen !== screen) this.activate(ref);
    }
    if (!followed && to) this.focusOnceShowing(to.ref, focused);
  }

  /** Puts a space back to its config. Its windows stay on it. */
  private resetSpace(ref: SpaceRef): void {
    // Its config goes by its position, and no event says if that changes.
    if (!this.readDesktops()) return;
    const desktop = this.desktops.get(ref);
    if (desktop) this.resetDesktop(desktop);
  }

  /**
   * Puts every space of the connected displays back to its config, and sends
   * windows to the spaces that claim them. Works without a profile too.
   */
  private resetProfile(): void {
    if (!this.readDesktops()) return;
    for (const desktop of this.desktops.values()) {
      this.resetDesktop(desktop);
      // The next pass sends them, as if they were new.
      for (const id of allWindows(desktop.space)) this.newWindows.add(id);
    }
  }

  private resetDesktop(desktop: Desktop): void {
    const { driver } = this.options;
    const { layout, space } = desktop;
    const tiled = new Set(space.windows.map(({ windowId }) => windowId));
    resetSpace(space, layout, (id) => {
      const win = driver.snapshot(id);
      if (!win) {
        // If it has closed, the next pass removes it.
        if (tiled.has(id)) appendWindow(space, id);
        else addFloating(space, id);
      } else if (this.startsFloating(win)) {
        addFloating(space, id);
        // It can be moved freely now, so what we know of its frame won't hold.
        if (tiled.has(id)) this.forgetFrame(id);
      } else {
        placeWindow(desktop, win, appendWindow);
      }
    });
    // That isn't kept up to date while a window floats.
    for (const id of allWindows(space)) this.updateHidden(id);
  }

  /**
   * Focuses a window again that was focused before it moved, if it can be seen
   * where it is now. Hammerspoon passes focus to another window on the desktop
   * it left, so if one on any other desktop is focused, the user chose it.
   */
  private refocus(id: number, from: SpaceRef[], to: Desktop): void {
    const { backend, driver } = this.options;
    // Focusing a window on a hidden desktop would switch to it.
    if (!backend.screens().some(({ showing }) => showing === to.ref)) return;

    const commanded = this.recentFocuses().at(-1) ?? id;
    if (commanded !== id) return;
    const focused = driver.focused();
    if (focused !== null && focused !== id) {
      const refs = backend.desktopsOfWindow(focused);
      // With no window left to focus, Finder's desktop is focused, on none.
      if (refs.length > 0 && !refs.some((ref) => from.includes(ref))) return;
    }
    this.focusTile(to.space, id);
  }

  private neighbor(
    desktop: Desktop,
    id: number,
    dir: Direction,
  ): number | null {
    const { space, area } = desktop;
    return neighborWindow(space, id, dir, area, this.settings(desktop));
  }

  /** Windows that commands focused a moment ago, oldest first. */
  private recentFocuses(): number[] {
    const time = this.options.now();
    this.commandFocuses = this.commandFocuses.filter(
      (focus) => time - focus.time < FOCUS_MS,
    );
    return this.commandFocuses.map(({ id }) => id);
  }

  /** The focused window, or the one that a command has just focused. */
  private focusedWindow(): number | null {
    return this.recentFocuses().at(-1) ?? this.options.driver.focused();
  }

  /** The focused window, or null if it isn't tiled on the space. */
  private focusedTile(space: SpaceState): number | null {
    const id = this.focusedWindow();
    return id !== null && visibleWindows(space).includes(id) ? id : null;
  }

  /**
   * If the user dragged a window to `frame`, changes the layout to match any
   * edges they dragged, and puts the window where it goes. Unlike `snapBack`,
   * however often it happens. Returns whether they did.
   */
  private handleDragged(desktop: Desktop, id: number, frame: Rect): boolean {
    const { applier, now } = this.options;
    const drag = this.lastDrag;
    const before = applier.actualFrame(id);
    if (!drag || now() - drag.time >= DRAG_MS || !before) return false;

    const { space, area } = desktop;
    const settings = this.settings(desktop);
    const slot = arrangeSpace(space, area, settings).frames.get(id);
    if (!slot) return false;

    const edges = draggedEdges(drag, before, frame, slot);
    if (edges.length === 0 && !startedInside(drag, before)) return false;

    // Windows that move from now on, such as its neighbors, weren't dragged.
    this.lastDrag = undefined;
    for (const { edge, delta } of edges) {
      resizeWindow(space, id, edge, delta, area, settings);
    }
    applier.noteMoved(id, frame);
    this.relayout();
    return true;
  }

  /** Puts a window back from `frame`, unless its app keeps moving it there. */
  private snapBack({ id, appName, title }: WindowSnapshot, frame: Rect): void {
    const { applier, log, now } = this.options;

    const time = now();
    const recent = (this.snapBacks.get(id) ?? []).filter(
      (snapTime) => time - snapTime < SNAP_BACK_LIMIT.ms,
    );
    if (recent.length >= SNAP_BACK_LIMIT.times) {
      log(`"${title}" (${appName}) keeps moving, so it's being left alone`);
      this.snapBacks.delete(id);
      applier.accept(id, frame);
      return;
    }

    this.snapBacks.set(id, [...recent, time]);
    applier.noteMoved(id, frame);
    this.relayout();
  }

  /** Whether the connected displays aren't the ones we have the spaces of. */
  private haveDisplaysChanged(screens = this.options.backend.screens()) {
    return !isSettled(screens) || displaySet(screens) !== this.state.displays;
  }

  /**
   * Reads which desktops there are now, and creates spaces for new ones. If the
   * displays have changed, freezes instead and returns false.
   */
  private readDesktops(): boolean {
    if (this.frozen) return false;
    const screens = this.options.backend.screens();
    if (this.haveDisplaysChanged(screens)) {
      this.freeze();
      return false;
    }
    this.setDesktops(screens);
    return true;
  }

  private setDesktops(screens: ScreenInfo[]): void {
    const { backend, resolve } = this.options;
    const { desktops: configs, claims } = resolve(screens);
    this.claims = claims;
    this.screens = screens;
    this.desktops = new Map();
    for (const { uuid, frame, desktops, showing } of screens) {
      for (const { ref, number } of desktops) {
        const config = configs.get(ref);
        if (!config) continue;
        this.desktops.set(ref, {
          ...config,
          ref,
          space: ensureSpace(this.state, ref, config.layout),
          number,
          screen: uuid,
          frame,
          area: usableRect(frame, config.settings.padding),
          isShowing: ref === showing,
          canPlace: backend.canPlaceWindowsOn(ref),
        });
      }
    }
  }

  /**
   * Drops the spaces of desktops that are gone. Any windows still on one are
   * added again, once they're on a desktop and shown.
   */
  private dropSpaces(): void {
    for (const ref of Object.keys(this.state.spaces)) {
      if (this.desktops.has(ref)) continue;
      if (this.mouseBusy) {
        // Its windows haven't been transferred yet.
        this.passAfterMouse = true;
        return;
      }
      for (const id of dropSpace(this.state, ref)) this.forget(id);
    }
  }

  /**
   * Updates which space a window is on. Events don't report all the ways that
   * can change, so every pass checks every window.
   */
  private updatePlace(id: number): void {
    if (this.transits.has(id)) return;
    const { backend, driver } = this.options;
    const refs = backend.desktopsOfWindow(id);
    const from = findWindow(this.state, id);
    if (from === undefined) {
      if (refs.length === 1) this.addWindow(id);
      return;
    }
    // One on no desktops is going to or from fullscreen, or has closed.
    if (refs.length === 0 || (refs.length === 1 && refs[0] === from)) return;

    // A hidden window's desktops can't be relied on.
    const win = driver.snapshot(id);
    if (!win || win.hidden) return;
    if (this.mouseBusy) {
      // Don't move it from under the mouse.
      this.passAfterMouse = true;
      return;
    }

    if (refs.length > 1) {
      this.removeWindow(id); // It's assigned to all desktops.
      return;
    }
    const to = this.desktops.get(refs[0]);
    if (to) this.transfer(win, to);
  }

  /**
   * Sends new windows to the spaces that claim them. Only new ones, so that
   * moving one elsewhere isn't undone. It's left until a pass so that at
   * startup, it's known which windows are focused, and in what order.
   */
  private sendClaimed(): void {
    if (this.mouseBusy) {
      // One may be a tab that's being dragged out of another window.
      if (this.newWindows.size > 0) this.passAfterMouse = true;
      return;
    }

    for (const id of this.newWindows) {
      const win = this.options.driver.snapshot(id);
      const claim = win && findClaim(this.claims, win);
      if (!claim || win.hidden || !canTile(win) || this.transits.has(id)) {
        continue;
      }
      const from = this.listedDesktop(id);
      const to = [...this.desktops.values()].find(({ claims }) =>
        claims.includes(claim),
      );
      if (!from || !to || from === to) continue;
      // Floating windows stay floating there.
      const place = () => {
        insertByClaim(to.space, id, claim, to.claims);
      };
      if (this.canMoveBetween(from.ref, to.ref)) {
        this.sendWindow(win, from, to, place);
      } else if (this.options.backend.carryWindow) {
        this.queueCarry(id, to, place);
      } else {
        this.options.log(
          `didn't send "${win.title}" (${win.appName}) to desktop ` +
            `${String(to.number)}: macOS can't move windows to a desktop ` +
            "that isn't showing",
        );
      }
    }
    this.newWindows.clear();
  }

  /** Moves a window that's now on another desktop to that one's space. */
  private transfer(win: WindowSnapshot, to: Desktop): void {
    transferWindow(this.state, win.id, to.ref, () => {
      placeWindow(to, win, appendWindow);
    });
    // It may have been moved anywhere, so what we know of its frame won't hold.
    this.forgetFrame(win.id);
    // It was already focused, so no event will say so.
    if (this.focusedWindow() === win.id) recordFocus(to.space, win.id);
  }

  /** Carries on with the displays that are now connected. */
  private async thaw(token: symbol): Promise<void> {
    const { applier, backend, fitDesktops, log } = this.options;
    // Not if they're the same, or unlocking the screen would undo desktops
    // that the user has added or removed.
    if (this.haveDisplaysChanged()) {
      try {
        await fitDesktops();
      } catch (error) {
        log(`couldn't fit desktops: ${String(error)}`);
      }
    }
    if (this.frozen !== token) return; // They've changed again.
    const screens = backend.screens();
    if (!isSettled(screens)) {
      this.freeze();
      return;
    }

    this.frozen = undefined;
    const isNewSet = displaySet(screens) !== this.state.displays;
    const onlyLocked = this.ignoreClosed && !isNewSet;
    this.ignoreClosed = false;
    switchDisplays(this.state, displaySet(screens));
    // If displays changed, macOS has moved windows about, whatever the user or
    // we did before. Locking the screen usually moves nothing.
    if (onlyLocked) applier.refreshPlaces();
    else applier.forgetPlaces();
    this.snapBacks.clear();
    this.pendingMoves.clear();
    this.newWindows.clear();
    this.commandFocuses = [];
    this.lastDrag = undefined;

    this.setDesktops(screens);
    this.recoverParked(false);
    this.restoreWindows();
    // Other spaces' focus history is from when they were last in use.
    this.addWindows(isNewSet);
  }

  /**
   * Moves windows back to the desktops of the spaces they're listed on, and
   * removes any that closed without our hearing.
   */
  private restoreWindows(): void {
    const { backend, driver, windows } = this.options;
    const open = new Set(windows());
    for (const desktop of this.desktops.values()) {
      for (const id of allWindows(desktop.space)) {
        if (this.isGone(id, open)) {
          this.removeClosed(id);
          continue;
        }
        const refs = backend.desktopsOfWindow(id);
        // It may have been hidden or shown while this space wasn't in use.
        const win = driver.snapshot(id);
        if (win) setHidden(desktop.space, id, this.hiddenOf(win));
        // A hidden window's desktops can't be relied on.
        if (win?.hidden || refs.length !== 1 || refs[0] === desktop.ref) {
          continue;
        }
        if (this.canMoveBetween(refs[0], desktop.ref)) {
          this.startMove(id, desktop, {});
        } else if (backend.carryWindow) {
          this.queueCarry(id, desktop);
        }
        // Otherwise the pass lists it where it is.
      }
    }
  }

  /** Removes a window that has closed without our hearing. */
  private removeClosed(id: number): void {
    if (this.removeWindow(id)) this.options.driver.forget(id);
  }

  /**
   * Whether a window has closed, even if we weren't told. `open` is the windows
   * that the filter has, but it can lose ones that are still open, and then
   * doesn't report it when they close.
   */
  private isGone(id: number, open: Set<number>): boolean {
    const { backend, driver } = this.options;
    return (
      !open.has(id) &&
      // Fullscreen and hidden windows can be on no desktops.
      backend.desktopsOfWindow(id).length === 0 &&
      driver.snapshot(id) === null
    );
  }

  private recordFocus(id: number): void {
    const space = this.spaceOf(id);
    if (space) recordFocus(space, id);
  }

  /** Every window on the connected displays' spaces. */
  private managedWindows(): number[] {
    return Object.values(this.state.spaces).flatMap(allWindows);
  }

  /** Whether a window floats when it's first added. */
  private startsFloating(win: WindowSnapshot): boolean {
    return !canTile(win) || isFloatByDefault(this.options.config, win);
  }

  /** The space that a window is listed on. */
  private spaceOf(id: number): SpaceState | undefined {
    const ref = findWindow(this.state, id);
    return ref === undefined ? undefined : this.state.spaces[ref];
  }

  /** The desktop of the space that a window is listed on. */
  private listedDesktop(id: number): Desktop | undefined {
    const ref = findWindow(this.state, id);
    return ref === undefined ? undefined : this.desktops.get(ref);
  }

  /** The desktop with a number, as Mission Control shows it. */
  private numberedDesktop(number: number): Desktop | undefined {
    return [...this.desktops.values()].find(
      (desktop) => desktop.number === number,
    );
  }

  /** The one desktop that macOS has a window on. */
  private desktopOf(id: number): Desktop | undefined {
    const refs = this.options.backend.desktopsOfWindow(id);
    return refs.length === 1 ? this.desktops.get(refs[0]) : undefined;
  }

  /** Drops everything but a window's place in its space. */
  private forget(id: number): void {
    this.forgetFrame(id);
    this.pendingMoves.delete(id);
    this.transits.delete(id);
    this.newWindows.delete(id);
    this.commandFocuses = this.commandFocuses.filter(
      (focus) => focus.id !== id,
    );
  }

  private forgetFrame(id: number): void {
    this.options.applier.forget(id);
    this.snapBacks.delete(id);
  }

  /**
   * Parks or shows windows as their spaces are, which may have changed while
   * we weren't watching. On the native backend, only at startup, where it
   * shows any windows that the virtual one left parked.
   */
  private recoverParked(isStartup: boolean): void {
    const { driver, log, parking, windows } = this.options;
    const open = [...new Set([...windows(), ...this.managedWindows()])];
    if (parking) {
      parking.recover(this.state.spaces, open);
    } else if (isStartup) {
      const shown = showParkedWindows(driver, this.screens, open);
      if (shown === 1) {
        log("showed a window that was parked");
      } else if (shown > 1) {
        log(`showed ${String(shown)} windows that were parked`);
      }
    }
  }

  /**
   * Why a window is hidden, if it is. One that the backend minimized because it
   * wouldn't park is parked, not hidden, so it keeps its place in the layout.
   */
  private hiddenOf(win: WindowSnapshot): HiddenReason | undefined {
    if (
      win.hidden === "minimized" &&
      this.options.parking?.isParkedByMinimizing(win.id)
    ) {
      return undefined;
    }
    return win.hidden;
  }

  /** Whether a frame is parked, past the edge of every display. */
  private isParked(frame: Rect): boolean {
    return isParked(
      frame,
      this.screens.map(({ fullFrame }) => fullFrame),
    );
  }

  /** Whether a switch hid a space a moment ago, so focus may be catching up. */
  private wasJustHidden(ref: SpaceRef): boolean {
    const hiddenAt = this.hiddenAt.get(ref);
    return hiddenAt !== undefined && this.options.now() - hiddenAt < FOCUS_MS;
  }

  /**
   * Parks windows again that have been shown while their space isn't showing,
   * such as one unminimized from the Dock, or else shows their space if
   * they're focused.
   */
  private reparkShown(): void {
    const { backend, driver } = this.options;
    const focused = this.focusedWindow();
    for (const desktop of this.desktops.values()) {
      if (desktop.canPlace) continue;
      for (const id of allWindows(desktop.space)) {
        if (this.transits.has(id)) continue;
        const win = driver.snapshot(id);
        const frame = driver.getFrame(id);
        if (!win || win.hidden || !frame || this.isParked(frame)) continue;
        if (backend.desktopsOfWindow(id)[0] !== desktop.ref) continue;
        if (id === focused && !this.wasJustHidden(desktop.ref)) {
          this.activate(desktop.ref);
          return;
        }
        this.startMove(id, desktop, {});
      }
    }
  }

  private settings(desktop: Desktop): LayoutSettings {
    const { settledMinSizes } = this.options.applier;
    return { ...desktop.settings, windowMinSizes: settledMinSizes };
  }

  private runPass(): void {
    const desktops = [...this.desktops.values()].filter(
      ({ canPlace }) => canPlace,
    );
    this.options.applier.apply(
      desktops.map((desktop) => {
        const { space, area, isShowing } = desktop;
        const arranged = arrangeSpace(space, area, this.settings(desktop));
        // Windows on their way have places, but aren't there yet.
        for (const id of this.transits.keys()) arranged.frames.delete(id);
        return { ...arranged, bounds: area, isShowing };
      }),
    );
  }
}

/** Whether a command is for the space with a number. */
function isSpaceCommand(command: Command): command is SpaceCommand {
  return /-space-[1-9]$/.test(command);
}

/** Whether displays have their desktops, which take a moment to come and go. */
function isSettled(screens: ScreenInfo[]): boolean {
  return (
    screens.length > 0 && screens.every(({ desktops }) => desktops.length > 0)
  );
}

/**
 * Puts a window in the list where a claim there says, or else with `unclaimed`:
 * after the most recently focused window for one that's new to the list, or at
 * the end for one that's being put back.
 */
function placeWindow(
  { space, claims }: Desktop,
  win: WindowSnapshot,
  unclaimed: (space: SpaceState, windowId: number) => void,
): void {
  const claim = findClaim(claims, win);
  if (claim) insertByClaim(space, win.id, claim, claims);
  else unclaimed(space, win.id);
}

/**
 * The most recently focused window that passes `isShown`, tiled or floating,
 * or else the first tiled one that does. Null if none does.
 */
function lastFocusedWindow(
  space: SpaceState,
  isShown: (id: number) => boolean,
): number | null {
  const all = allWindows(space).filter(isShown);
  const last = space.focusHistory.find((id) => all.includes(id));
  return last ?? visibleWindows(space).find(isShown) ?? null;
}

/** The most recently focused tiled window, or the first if none has been. */
function lastFocusedTile(space: SpaceState): number | null {
  const tiled = visibleWindows(space);
  const last = space.focusHistory.find((id) => tiled.includes(id));
  return last ?? tiled.at(0) ?? null;
}

/**
 * Whether a window can be tiled: not a dialog, sheet or panel, and not
 * fixed-size. Others float, stay where they opened and can't be unfloated.
 */
function canTile(win: WindowSnapshot): boolean {
  return win.isStandard && win.isResizable;
}
