// Where the virtual backend parks the windows of hidden spaces: almost entirely
// past a bottom corner of their display, where no other display shows them.
// See "Platform facts" in docs/twm.md for what macOS allows.

import type { WindowDriver } from "./driver";
import { intersection, overlapArea, sameRect, shiftInside } from "./geometry";
import type { Rect } from "./types";

/**
 * How thin a strip of a parked window may still be on a display, in points.
 * Parking leaves 1 pt across; the rest is slack for rounding.
 */
const PARKED_SLIVER = 2;

/**
 * How much of a window's top macOS may keep on screen when it's parked past
 * the bottom of a display: about its title bar, 32–52 pt in testing. Parking
 * makes sure no other display shows this much either.
 */
const KEPT_ON_SCREEN = 64;

/**
 * Corners to try, in order. Only the bottom ones: macOS never puts a window
 * above the menu bar, so parking past the top leaves it in full view.
 */
const CORNERS = [{ right: true }, { right: false }] as const;

/**
 * Where to put a window to hide it: the same size, past the bottom-right or
 * else bottom-left corner of `screen` (its full frame), with 1 pt of it left on
 * the display. macOS moves most windows up until their title bar shows, so
 * that 1 pt across can be some 50 pt tall. A corner is used if, even then, the
 * window doesn't overlap any of the other displays in `screens` (full frames,
 * which may include `screen`). If both do, the one that overlaps least.
 */
export function parkedFrame(frame: Rect, screen: Rect, screens: Rect[]): Rect {
  const others = screens.filter((other) => !sameRect(other, screen));
  const bottom = screen.y + screen.h;
  const candidates = CORNERS.map(({ right }) => {
    const rect = {
      x: right ? screen.x + screen.w - 1 : screen.x - frame.w + 1,
      y: bottom - 1,
      w: frame.w,
      h: frame.h,
    };
    // Where it may end up once macOS moves it up.
    const reach = { ...rect, y: bottom - KEPT_ON_SCREEN };
    const overlap = others.reduce(
      (sum, other) => sum + overlapArea(reach, other),
      0,
    );
    return { rect, overlap };
  });
  const [first, second] = candidates;
  return second.overlap < first.overlap ? second.rect : first.rect;
}

/**
 * Whether a frame is parked, from geometry alone: on each display in `screens`
 * (full frames), none of it shows, or only a sliver no more than a couple of
 * points across. So startup, a display change or the native backend can find
 * parked windows without knowing who parked them.
 */
export function isParked(frame: Rect, screens: Rect[]): boolean {
  return screens.every((screen) => {
    const { w, h } = intersection(frame, screen);
    return w <= PARKED_SLIVER || h <= PARKED_SLIVER;
  });
}

/**
 * Shows every window in `ids` that's parked, inside the display it's parked
 * at. For the native backend, after the virtual one: nothing else would ever
 * show them. Returns how many it showed.
 */
export function showParkedWindows(
  driver: WindowDriver,
  screens: { frame: Rect; fullFrame: Rect }[],
  ids: number[],
): number {
  const fullFrames = screens.map(({ fullFrame }) => fullFrame);
  let shown = 0;
  for (const id of ids) {
    const frame = driver.getFrame(id);
    if (!frame || !isParked(frame, fullFrames)) continue;
    const screen = nearestScreen(frame, screens);
    if (!screen) continue;
    driver.setFrame(id, shiftInside(frame, frame, screen.frame));
    shown++;
  }
  return shown;
}

/** The screen whose full frame is closest to a frame's middle. */
export function nearestScreen<S extends { fullFrame: Rect }>(
  frame: Rect,
  screens: S[],
): S | undefined {
  const x = frame.x + frame.w / 2;
  const y = frame.y + frame.h / 2;
  let best: { screen: S; distance: number } | undefined;
  for (const screen of screens) {
    const { x: left, y: top, w, h } = screen.fullFrame;
    const distance = Math.hypot(
      Math.max(left - x, 0, x - (left + w)),
      Math.max(top - y, 0, y - (top + h)),
    );
    if (!best || distance < best.distance) best = { screen, distance };
  }
  return best?.screen;
}
