// The space backend for macOS's own Spaces.

import type { ScreenInfo, SpaceBackend, SpaceRef } from "../engine/backend";
import type { WindowDriver } from "../engine/driver";
import { grabPoint, moveBetween, plainRect } from "../engine/geometry";
import { withOwnMouseEvents } from "./mouse";

/**
 * How long a posted "Switch to Desktop N" shortcut gets to switch before
 * falling back to Mission Control. It lands in 280–380 ms (see "Space
 * backends" in docs/twm.md).
 */
const SWITCH_FALLBACK_S = 0.6;

/** How often to check whether something has happened yet. */
const POLL_MS = 50;

/** How long macOS gets to put a window on a desktop once it's there. */
const LAND_MS = 1000;

/** How long a carry waits for its switch. It lands in 280–380 ms. */
const CARRY_SWITCH_MS = 1000;

/**
 * How long a carry holds the button down before switching, and after the
 * switch, so that macOS sees a drag that starts and ends.
 */
const HOLD_MS = 50;

/**
 * The modifiers that make a press anywhere in a window drag it, with "Drag
 * windows using ⌃⌘ and click" on (`NSWindowShouldDragOnGesture`).
 */
const DRAG_MODS = ["ctrl", "cmd"];

export class NativeSpaces implements SpaceBackend {
  /**
   * `switchMods` are the modifiers of macOS's "Switch to Desktop N" shortcuts,
   * which `activate` presses with a digit.
   */
  constructor(
    private readonly switchMods: string[],
    private readonly driver: WindowDriver,
  ) {}

  screens(): ScreenInfo[] {
    return hs.screen.all().map((screen) => {
      return {
        uuid: screen.uuid,
        name: screen.name,
        frame: plainRect(screen.frame),
        fullFrame: plainRect(screen.fullFrame),
        desktops: screen.spaces.flatMap((space) => {
          const ref = desktopRef(space);
          const number = space.desktopNumber;
          return ref === null || number === null ? [] : [{ ref, number }];
        }),
        showing: desktopRef(screen.currentSpace),
      };
    });
  }

  focusedSpace(): SpaceRef | null {
    return desktopRef(hs.screen.focusedSpace());
  }

  desktopsOfWindow(id: number): SpaceRef[] {
    return hs.window
      .spacesForID(id)
      .map(desktopRef)
      .filter((ref) => ref !== null);
  }

  /**
   * Adds desktops at the end, or removes the last ones. macOS won't remove the
   * showing desktop, so if that's one of them, it shows the last one kept
   * first, with the shortcut so that Mission Control only opens once. macOS moves the removed desktops' windows to another desktop of the
   * display.
   */
  async fitSpaces(screenUuid: string, count: number): Promise<void> {
    const screen = hs.screen.all().find(({ uuid }) => uuid === screenUuid);
    if (!screen) throw new Error(`no display ${screenUuid}`);

    const wanted = Math.max(1, count);
    const desktops = screen.spaces.filter(({ type }) => type === "desktop");
    const missing = wanted - desktops.length;
    const extra = desktops.slice(wanted);
    if (missing <= 0 && extra.length === 0) return;

    // With extras, there are more than `wanted`, so the last one kept exists.
    if (extra.some(({ isCurrent }) => isCurrent)) {
      await this.switchTo(desktops[wanted - 1]);
    }

    // Holding Mission Control open is faster, and avoids a flash for each one.
    try {
      await hs.screen.openMissionControl();
      for (let added = 0; added < missing; added++) await screen.addSpace();
      for (const space of extra) await space.remove();
    } finally {
      await hs.screen.closeMissionControl();
    }
  }

  /**
   * Moves a window onto the display that's showing the desktop: macOS puts it
   * on whichever desktop its display shows. No other desktop can be reached,
   * since macOS 27.3 no longer lets apps move other apps' windows between
   * desktops.
   */
  async moveWindow(id: number, to: SpaceRef): Promise<void> {
    const target = findDesktop(to);
    if (!target) throw new Error(`no desktop ${to}`);
    if (!target.isCurrent) throw new Error(`desktop ${to} isn't showing`);
    if (isOnlyOn(id, to)) return;
    const from = screenOfWindow(id);
    const toScreen = target.screen;
    const frame = this.driver.getFrame(id);
    if (!from || !toScreen || !frame) {
      throw new Error(`window ${String(id)} isn't on a showing desktop`);
    }

    const moved = moveBetween(
      frame,
      plainRect(from.frame),
      plainRect(toScreen.frame),
    );
    if (!this.driver.setFrame(id, moved)) {
      throw new Error(`couldn't move window ${String(id)}`);
    }
    if (!(await waitFor(() => isOnlyOn(id, to), LAND_MS))) {
      throw new Error(`macOS didn't put window ${String(id)} on desktop ${to}`);
    }
  }

  canMoveWindowTo(ref: SpaceRef): boolean {
    return findDesktop(ref)?.isCurrent === true;
  }

  /**
   * Shows the desktop and takes the window with it. On another display, the
   * switch needs no window, and then it's moved by its frame. On its own, it's
   * dragged with ⌃⌘, held while macOS switches, as a user would drag it.
   */
  async carryWindow(id: number, to: SpaceRef): Promise<void> {
    const target = findDesktop(to);
    if (!target) throw new Error(`no desktop ${to}`);
    if (target.isCurrent) {
      await this.moveWindow(id, to);
      return;
    }
    const number = target.desktopNumber;
    if (number === null || number > 9) {
      throw new Error(`desktop ${to} has no Switch to Desktop shortcut`);
    }
    if (!hs.permissions.checkEventPosting()) {
      throw new Error("Hammerspoon isn't allowed to post events");
    }
    const from = screenOfWindow(id);
    const toScreen = target.screen;
    if (!from || !toScreen) {
      throw new Error(`window ${String(id)} isn't on a showing desktop`);
    }

    if (from.uuid !== toScreen.uuid) {
      hs.eventtap.keyStroke(this.switchMods, String(number));
      if (!(await waitFor(() => isCurrent(to), CARRY_SWITCH_MS))) {
        throw new Error(`macOS didn't switch to desktop ${to}`);
      }
      await this.moveWindow(id, to);
      return;
    }

    const frame = this.driver.getFrame(id);
    if (!frame) throw new Error(`no window ${String(id)}`);
    await this.drag(id, grabPoint(frame, plainRect(from.frame)), number, () =>
      isCurrent(to),
    );
    if (!isCurrent(to)) throw new Error(`macOS didn't switch to desktop ${to}`);
    if (!(await waitFor(() => isOnlyOn(id, to), LAND_MS))) {
      throw new Error(`macOS didn't take window ${String(id)} along`);
    }
  }

  /**
   * Posts macOS's own "Switch to Desktop N" shortcut, which is quick and has
   * no animation. If that can't be posted, or hasn't switched in time, clicks
   * the desktop in Mission Control instead.
   */
  activate(ref: SpaceRef): void {
    const space = findDesktop(ref);
    if (!space || space.isCurrent) return;

    const number = space.desktopNumber;
    if (number === null || number > 9 || !hs.permissions.checkEventPosting()) {
      gotoDesktop(ref);
      return;
    }

    hs.eventtap.keyStroke(this.switchMods, String(number));
    hs.timer.doAfter(SWITCH_FALLBACK_S, () => {
      if (findDesktop(ref)?.isCurrent === false) gotoDesktop(ref);
    });
  }

  /**
   * Shows a desktop with its "Switch to Desktop N" shortcut, and resolves once
   * it's showing. If the shortcut can't be posted or doesn't switch in time,
   * clicks the desktop in Mission Control instead.
   */
  private async switchTo(space: HSSpace): Promise<void> {
    const number = space.desktopNumber;
    if (number !== null && number <= 9 && hs.permissions.checkEventPosting()) {
      hs.eventtap.keyStroke(this.switchMods, String(number));
      if (await waitFor(() => space.isCurrent, CARRY_SWITCH_MS)) return;
    }
    await space.goto();
  }

  /**
   * Holds the left button down on a window with ⌃⌘, switches to the desktop
   * with a number, and lets go once `switched`, or once it hasn't in time.
   * Puts the pointer back after.
   */
  private async drag(
    id: number,
    { x, y }: { x: number; y: number },
    number: number,
    switched: () => boolean,
  ): Promise<void> {
    if (hs.eventtap.checkMouseButtons().left) {
      throw new Error("the mouse button is down");
    }

    await withOwnMouseEvents(async () => {
      const pointer = hs.mouse.absolutePosition();
      this.driver.raise(id);
      try {
        // The command's keys may still be down, but the event's flags win.
        postMouse("leftMouseDown", x, y);
        await sleep(HOLD_MS);
        postMouse("leftMouseDragged", x, y);
        hs.eventtap.keyStroke(this.switchMods, String(number));
        await waitFor(switched, CARRY_SWITCH_MS);
        await sleep(HOLD_MS);
      } finally {
        postMouse("leftMouseUp", x, y);
        hs.mouse.setAbsolutePosition(pointer.x, pointer.y);
      }
    });
  }

  /** Frames set on windows of hidden desktops stick. */
  canPlaceWindowsOn(): boolean {
    return true;
  }
}

/** Posts a left button event with ⌃⌘, and no other modifier. */
function postMouse(type: string, x: number, y: number): void {
  const event = hs.eventtap.makeMouseEvent(
    hs.eventtap.eventTypes[type],
    x,
    y,
    0,
  );
  if (!event) throw new Error(`couldn't create a ${type} event`);
  event.flags = DRAG_MODS;
  event.post();
}

/** Whether a window is on that desktop, and only that one. */
function isOnlyOn(id: number, ref: SpaceRef): boolean {
  const spaces = hs.window.spacesForID(id);
  return spaces.length === 1 && desktopRef(spaces[0]) === ref;
}

function isCurrent(ref: SpaceRef): boolean {
  return findDesktop(ref)?.isCurrent === true;
}

/** The display of the showing desktop that a window is on, if it's on one. */
function screenOfWindow(id: number): HSScreen | null {
  const spaces = hs.window.spacesForID(id);
  const space = spaces.length === 1 ? spaces[0] : undefined;
  return space?.isCurrent ? space.screen : null;
}

/**
 * Checks `check` until it passes or `ms` have gone by. Resolves with whether
 * it passed.
 */
async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  for (let waited = 0; ; waited += POLL_MS) {
    if (check()) return true;
    if (waited >= ms) return false;
    await sleep(POLL_MS);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    hs.timer.doAfter(ms / 1000, resolve);
  });
}

function findDesktop(ref: SpaceRef): HSSpace | undefined {
  return hs.screen
    .allSpaces()
    .find((candidate) => desktopRef(candidate) === ref);
}

/** Switches through Mission Control. Its Promise resolves too late to wait on. */
function gotoDesktop(ref: SpaceRef): void {
  findDesktop(ref)
    ?.goto()
    .catch((error: unknown) => {
      console.error(`TWM: couldn't switch to desktop ${ref}: ${String(error)}`);
    });
}

/**
 * Null if it isn't a desktop. A new account's first desktop can have no UUID,
 * so use its ID, which at least lasts until logout.
 */
function desktopRef(space: HSSpace | null): SpaceRef | null {
  if (space?.type !== "desktop") return null;
  return space.uuid ?? String(space.id);
}
