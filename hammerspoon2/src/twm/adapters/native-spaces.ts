// The space backend for macOS's own Spaces.

import type { ScreenInfo, SpaceBackend, SpaceRef } from "../engine/backend";
import { plainRect } from "../engine/geometry";

/**
 * How long a posted "Switch to Desktop N" shortcut gets to switch before
 * falling back to Mission Control. It lands in 280–380 ms (see "Space
 * backends" in docs/twm.md).
 */
const SWITCH_FALLBACK_S = 0.6;

export class NativeSpaces implements SpaceBackend {
  /**
   * `switchMods` are the modifiers of macOS's "Switch to Desktop N" shortcuts,
   * which `activate` presses with a digit.
   */
  constructor(private readonly switchMods: string[]) {}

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

  async ensureSpaces(screenUuid: string, count: number): Promise<void> {
    const screen = hs.screen.all().find(({ uuid }) => uuid === screenUuid);
    if (!screen) throw new Error(`no display ${screenUuid}`);

    const desktops = screen.spaces.filter(({ type }) => type === "desktop");
    const missing = count - desktops.length;
    if (missing <= 0) return;

    // Holding Mission Control open is faster, and avoids a flash for each one.
    try {
      await hs.screen.openMissionControl();
      for (let added = 0; added < missing; added++) await screen.addSpace();
    } finally {
      await hs.screen.closeMissionControl();
    }
  }

  async moveWindow(id: number, to: SpaceRef): Promise<void> {
    const space = findDesktop(to);
    if (!space) throw new Error(`no desktop ${to}`);
    await hs.window.moveToSpaceForID(id, space);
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

  /** Frames set on windows of hidden desktops stick. */
  canPlaceWindowsOn(): boolean {
    return true;
  }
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
