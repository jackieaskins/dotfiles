// Puts windows where a layout wants them, with as few writes as it can: each
// one blocks for a noticeable time, and makes macOS report a move.

import type { SpaceArrangement } from "./commands";
import type { WindowDriver } from "./driver";
import { FRAME_TOLERANCE, sameRect, shiftInside } from "./geometry";
import type { Rect, Size } from "./types";

/** How long after a pass its moves are still being reported. */
const ECHO_MS = 1000;

/** How many times a pass can write a window's frame; see `write`. */
const MAX_WRITES = 3;

/** How long to wait before believing that a window won't get smaller. */
const SETTLE_MS = 300;

const SIDES = ["w", "h"] as const;

/**
 * The time between raises. Each app raises its own window, after `raise`
 * returns, so without a gap they can end up in any order.
 */
const RAISE_GAP_MS = 50;

/** A space's arrangement. */
export interface PlacedArrangement extends SpaceArrangement {
  /** The rect that its windows were arranged in. */
  bounds: Rect;
  /** Hidden spaces' windows are placed, but not raised until they're shown. */
  isShowing: boolean;
}

interface WindowFrames {
  /** What we last asked for. Undefined if something else moved it since. */
  requested?: Rect;
  /** What it got, which can differ, for example if it has a minimum size. */
  actual: Rect;
  /** Where it is has been accepted; see `accept`. */
  accepted?: boolean;
}

export class FrameApplier {
  private readonly windows = new Map<number, WindowFrames>();
  /** The smallest windows will get, as far as we know. */
  private readonly minSizes = new Map<number, Partial<Size>>();
  /**
   * The same, but only ones we're sure of. A window that's slow to get smaller
   * looks like one that won't, and if the layout went by that, it would never
   * ask again and find out.
   */
  readonly settledMinSizes = new Map<number, Partial<Size>>();
  /** Called after `settledMinSizes` gains something. */
  onMinSize?: () => void;
  private waitingToSettle = false;
  /** Windows whose place in the stacking order we know, bottom to top. */
  private stacking: number[] = [];
  private raiseQueue: number[] = [];
  private waitingToRaise = false;
  private passEnd = -Infinity;

  /** `now` gives the time, and `delay` waits before a call, in milliseconds. */
  constructor(
    private readonly driver: WindowDriver,
    private readonly now: () => number,
    private readonly delay: (ms: number, callback: () => void) => void,
  ) {}

  /**
   * Moves windows to match the arrangements of every space, and starts raising
   * those on showing ones. Hidden spaces come last, so that what's on screen
   * doesn't wait for them.
   */
  apply(arrangements: PlacedArrangement[]): void {
    const showing = arrangements.filter(({ isShowing }) => isShowing);
    const hidden = arrangements.filter(({ isShowing }) => !isShowing);
    this.placeAll(showing);
    this.raise(
      showing.flatMap(({ raiseOrders }) => raiseOrders),
      hidden.flatMap(({ raiseOrders }) => raiseOrders),
    );
    this.placeAll(hidden);
    this.passEnd = this.now();
    this.settleMinSizes();
  }

  /** Whether a window reported at `frame` is only there because of us. */
  isEcho(id: number, frame: Rect): boolean {
    const actual = this.windows.get(id)?.actual;
    return (
      actual !== undefined &&
      isSameFrame(actual, frame) &&
      this.now() - this.passEnd < ECHO_MS
    );
  }

  /** Where a window was when last seen, or null if it hasn't been. */
  actualFrame(id: number): Rect | null {
    return this.windows.get(id)?.actual ?? null;
  }

  /** Records that something else moved a window, so it gets moved back. */
  noteMoved(id: number, frame: Rect): void {
    this.windows.set(id, { actual: frame });
    this.dropMinSizes(id, frame);
  }

  /** Leaves a window at `frame` until it's to go somewhere else than before. */
  accept(id: number, frame: Rect): void {
    const requested = this.windows.get(id)?.requested;
    this.windows.set(id, { requested, actual: frame, accepted: true });
  }

  isAccepted(id: number): boolean {
    return this.windows.get(id)?.accepted ?? false;
  }

  /** Drops a window that has closed. */
  forget(id: number): void {
    this.windows.delete(id);
    this.minSizes.delete(id);
    this.settledMinSizes.delete(id);
    this.stacking = this.stacking.filter((other) => other !== id);
    this.raiseQueue = this.raiseQueue.filter((other) => other !== id);
  }

  /**
   * Drops where a window is and where it is in the stacking order, after
   * something else has moved it. Its minimum size still holds.
   */
  forgetPlace(id: number): void {
    this.windows.delete(id);
    this.stacking = this.stacking.filter((other) => other !== id);
    this.raiseQueue = this.raiseQueue.filter((other) => other !== id);
  }

  /**
   * Drops everything about where windows are, after something has moved them
   * all. Their minimum sizes still hold.
   */
  forgetPlaces(): void {
    this.windows.clear();
    this.stacking = [];
    this.raiseQueue = [];
  }

  /**
   * Notes which windows something else has moved. The rest aren't placed or
   * raised again, which could make them flash.
   */
  refreshPlaces(): void {
    for (const [id, { actual }] of [...this.windows]) {
      const frame = this.driver.getFrame(id);
      if (frame && !isSameFrame(frame, actual)) this.noteMoved(id, frame);
    }
  }

  private placeAll(arrangements: PlacedArrangement[]): void {
    for (const { frames, bounds } of arrangements) {
      for (const [id, frame] of frames) this.place(id, frame, bounds);
    }
  }

  private place(id: number, target: Rect, bounds: Rect): void {
    const known = this.windows.get(id);
    const actual = known?.actual ?? this.driver.getFrame(id);
    if (!actual) return; // It's gone.

    // Compare with what we asked for, not with what it got: asking again for a
    // frame it has refused would only be refused again, on every pass.
    if (isSameFrame(known?.requested ?? actual, target)) {
      if (!known) this.windows.set(id, { requested: target, actual });
      return;
    }

    const result = this.write(id, target, actual, bounds);
    if (result) this.windows.set(id, { requested: target, actual: result });
    else this.windows.delete(id);
  }

  /**
   * Moves a window to `target`, and returns where it ended up, which can be
   * somewhere else. If it won't get small enough, it's moved back inside
   * `bounds`: one that's mostly past the edge of the screen would end up on the
   * next display. Even a moment there shows, so the first write goes by the
   * size it's expected to get. Null if it's gone.
   */
  private write(
    id: number,
    target: Rect,
    current: Rect,
    bounds: Rect,
  ): Rect | null {
    const expected = this.expectedSize(id, target, current, bounds);
    let frame = shiftInside(target, expected, bounds);
    let result: Rect | null = null;
    for (let writes = 0; writes < MAX_WRITES; writes++) {
      this.driver.setFrame(id, frame);
      result = this.driver.getFrame(id);
      if (!result) return null;
      this.learnMinSize(id, target, result);

      // Checked after each write, in case it was only slow to get smaller.
      const fitted = shiftInside(target, result, bounds);
      if (isSameFrame(fitted, frame)) break;
      frame = fitted;
    }
    return result;
  }

  /**
   * The size a window will get if it's moved to `target`. It's a guess that
   * only matters near the end of `bounds`, so it assumes that a window will get
   * as small as it's asked to, unless it's known not to, or being wrong would
   * leave most of it outside.
   */
  private expectedSize(
    id: number,
    target: Rect,
    current: Rect,
    bounds: Rect,
  ): Size {
    const min = this.minSizes.get(id);
    const right = bounds.x + bounds.w;
    const bottom = bounds.y + bounds.h;
    const isRisky = {
      w: right - target.x < current.w / 2,
      h: bottom - target.y < current.h / 2,
    };
    const expect = (side: "w" | "h") =>
      Math.max(
        target[side],
        min?.[side] ?? (isRisky[side] ? current[side] : 0),
      );
    return { w: expect("w"), h: expect("h") };
  }

  /** Updates a window's minimum size, after asking for `target`'s size. */
  private learnMinSize(id: number, target: Rect, result: Rect): void {
    this.dropMinSizes(id, result);
    for (const side of SIDES) {
      if (result[side] <= target[side] + FRAME_TOLERANCE) continue;
      this.minSizes.set(id, {
        ...this.minSizes.get(id),
        [side]: result[side],
      });
    }
  }

  /** Drops a window's minimum size if it's now smaller than that. */
  private dropMinSizes(id: number, frame: Rect): void {
    for (const sizes of [this.minSizes, this.settledMinSizes]) {
      const { w, h } = sizes.get(id) ?? {};
      sizes.set(id, {
        ...(w !== undefined && frame.w >= w - FRAME_TOLERANCE && { w }),
        ...(h !== undefined && frame.h >= h - FRAME_TOLERANCE && { h }),
      });
    }
  }

  /** Soon, settles any new minimum sizes of windows that are still too big. */
  private settleMinSizes(): void {
    const isNew = [...this.minSizes].some(([id, min]) =>
      SIDES.some((side) => min[side] !== this.settledMinSizes.get(id)?.[side]),
    );
    if (!isNew || this.waitingToSettle) return;

    this.waitingToSettle = true;
    this.delay(SETTLE_MS, () => {
      this.waitingToSettle = false;
      let changed = false;
      for (const [id, min] of this.minSizes) {
        const requested = this.windows.get(id)?.requested;
        const frame = this.driver.getFrame(id);
        if (!requested || !frame) continue;

        for (const side of SIDES) {
          const size = min[side];
          const settled = this.settledMinSizes.get(id);
          if (size === undefined || size === settled?.[side]) continue;
          if (Math.abs(frame[side] - size) > FRAME_TOLERANCE) continue;
          if (size <= requested[side] + FRAME_TOLERANCE) continue;
          this.settledMinSizes.set(id, { ...settled, [side]: size });
          changed = true;
        }
      }
      if (changed) this.onMinSize?.();
    });
  }

  /**
   * Raises as few windows as it can to get each of `orders`, replacing any
   * raises still queued. The windows in `hiddenOrders` aren't raised, but keep
   * their places in the stacking order, so that they needn't all be raised
   * again once they're showing.
   */
  private raise(orders: number[][], hiddenOrders: number[][]): void {
    const ids = [...orders, ...hiddenOrders].flat();
    this.stacking = this.stacking.filter((id) => ids.includes(id));
    this.readStacking(orders.flat());

    const queue = orders.flatMap((order) => this.outOfOrder(order));
    // One that's in several lists goes above the windows of them all.
    this.raiseQueue = queue.filter((id, i) => queue.lastIndexOf(id) === i);
    if (!this.waitingToRaise) this.raiseNext();
  }

  /**
   * Finds out where windows are in the stacking order, if we don't know for some
   * of `ids`, such as after a reload. Raising ones that are already in order
   * makes them flash.
   */
  private readStacking(ids: number[]): void {
    // While raises are still happening, the order is out of date.
    if (this.waitingToRaise) return;
    if (ids.every((id) => this.stacking.includes(id))) return;
    const order = this.driver.stackingOrder().filter((id) => ids.includes(id));
    this.stacking = [
      ...this.stacking.filter((id) => !order.includes(id)),
      ...order,
    ];
  }

  /**
   * The windows to raise to get `order`. Windows at the start that are already
   * in order can stay put, since the rest get raised above them.
   */
  private outOfOrder(order: number[]): number[] {
    let highest = -1;
    const start = order.findIndex((id) => {
      const position = this.stacking.indexOf(id);
      if (position <= highest) return true;
      highest = position;
      return false;
    });
    return start === -1 ? [] : order.slice(start);
  }

  private raiseNext(): void {
    const id = this.raiseQueue.shift();
    if (id === undefined) return;

    this.driver.raise(id);
    this.stacking = [...this.stacking.filter((other) => other !== id), id];

    this.waitingToRaise = true;
    this.delay(RAISE_GAP_MS, () => {
      this.waitingToRaise = false;
      this.raiseNext();
    });
  }
}

/** Whether two frames are the same, allowing for rounding. */
function isSameFrame(a: Rect, b: Rect): boolean {
  return sameRect(a, b, FRAME_TOLERANCE);
}
