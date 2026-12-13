import { describe, expect, it } from "vitest";

import { FakeDriver } from "./fake-driver";
import { isParked, parkedFrame, showParkedWindows } from "./parking";
import type { Rect } from "./types";

const rect = (x: number, y: number, w: number, h: number): Rect => ({
  x,
  y,
  w,
  h,
});

const MAIN = rect(0, 0, 1000, 800);
const WINDOW = rect(100, 100, 300, 200);

/** Parks `frame` on `screen`, and checks that no display shows it. */
function park(screen: Rect, screens: Rect[], frame = WINDOW): Rect {
  const parked = parkedFrame(frame, screen, screens);
  expect(isParked(parked, screens)).toBe(true);
  return parked;
}

describe("parkedFrame", () => {
  it("parks past the bottom-right corner of a lone display, 1 pt on it", () => {
    expect(park(MAIN, [MAIN])).toEqual(rect(999, 799, 300, 200));
  });

  it("keeps the window's size", () => {
    const parked = park(MAIN, [MAIN], rect(-50, 30, 640, 480));
    expect(parked).toMatchObject({ w: 640, h: 480 });
  });

  describe("with two displays side by side", () => {
    const right = rect(1000, 0, 1000, 1000);

    it("goes bottom-left when bottom-right would show on the other", () => {
      expect(park(MAIN, [MAIN, right])).toEqual(rect(-299, 799, 300, 200));
    });

    it("goes bottom-right on the other", () => {
      expect(park(right, [MAIN, right])).toEqual(rect(1999, 999, 300, 200));
    });

    it("goes bottom-right when the other is too short to show it", () => {
      const short = rect(1000, 0, 800, 600);
      expect(park(MAIN, [MAIN, short])).toEqual(rect(999, 799, 300, 200));
    });

    it("allows for the title bar that macOS keeps on screen", () => {
      const almost = rect(1000, 0, 800, 760);
      expect(park(MAIN, [MAIN, almost])).toEqual(rect(-299, 799, 300, 200));
    });
  });

  describe("with one display above the other", () => {
    const above = rect(0, -600, 1000, 600);
    const below = rect(0, 800, 1000, 600);

    it("leaves a sliver of the upper one's windows on the lower one", () => {
      expect(park(above, [MAIN, above])).toEqual(rect(999, -1, 300, 200));
    });

    it("goes bottom-right on the lower one", () => {
      expect(park(MAIN, [MAIN, above])).toEqual(rect(999, 799, 300, 200));
    });

    it("does the same with the displays listed in the other order", () => {
      expect(park(MAIN, [below, MAIN])).toEqual(rect(999, 799, 300, 200));
      expect(park(below, [below, MAIN])).toEqual(rect(999, 1399, 300, 200));
    });
  });

  it("goes bottom-left in the corner of an L of three", () => {
    const right = rect(1000, 0, 1000, 800);
    const below = rect(0, 800, 1000, 800);
    expect(park(MAIN, [MAIN, right, below])).toEqual(rect(-299, 799, 300, 200));
  });

  it("checks the whole window against displays that aren't next to it", () => {
    const diagonal = rect(1500, 900, 1000, 800);
    const big = rect(0, 0, 600, 400);
    expect(park(MAIN, [MAIN, diagonal], big)).toEqual(
      rect(-599, 799, 600, 400),
    );
  });

  it("parks a window bigger than its display", () => {
    const huge = rect(0, 0, 1200, 900);
    expect(park(MAIN, [MAIN], huge)).toEqual(rect(999, 799, 1200, 900));
  });

  it("uses the corner that overlaps least when both overlap", () => {
    const left = rect(-1000, 0, 1000, 800);
    const right = rect(1000, 0, 1000, 1000);
    // Bottom-right could cover 299 × 200 of `right`, bottom-left 299 × 64 of
    // `left`, once macOS moves the window up.
    expect(park(MAIN, [left, MAIN, right])).toEqual(rect(-299, 799, 300, 200));
  });

  it("never uses a top corner", () => {
    const left = rect(-1000, 0, 1000, 1000);
    const right = rect(1000, 0, 1000, 1000);
    expect(parkedFrame(WINDOW, MAIN, [left, MAIN, right]).y).toBe(799);
  });
});

describe("isParked", () => {
  const right = rect(1000, 0, 1000, 800);

  it.each([
    ["showing", rect(100, 100, 300, 200), false],
    ["across two displays", rect(900, 100, 300, 200), false],
    ["partly past the edge", rect(800, 700, 300, 200), false],
    ["past the edge with 3 pt across left", rect(1997, 100, 300, 200), false],
    ["parked, with 1 pt on a display", rect(1999, 799, 300, 200), true],
    ["parked, with 2 pt on a display", rect(1998, 798, 300, 200), true],
    ["parked, with a title bar kept on", rect(1999, 748, 300, 200), true],
    ["past the edge but for a 1 pt strip", rect(1999, 100, 300, 200), true],
    ["off every display", rect(5000, 5000, 300, 200), true],
    ["beside a display, off it", rect(-300, 100, 300, 200), true],
  ])("says a frame %s is parked: %s", (_, frame, parked) => {
    expect(isParked(frame, [MAIN, right])).toBe(parked);
  });
});

describe("showParkedWindows", () => {
  const screens = [
    { frame: rect(0, 25, 1000, 775), fullFrame: MAIN },
    { frame: rect(1000, 25, 1000, 775), fullFrame: rect(1000, 0, 1000, 800) },
  ];

  it("shows parked windows inside the display they're parked at", () => {
    const driver = new FakeDriver();
    driver.add(1, { frame: rect(-299, 799, 300, 200) });
    driver.add(2, { frame: rect(1999, 799, 300, 200) });
    driver.add(3, { frame: WINDOW });
    expect(showParkedWindows(driver, screens, [1, 2, 3, 4])).toBe(2);
    expect(driver.getFrame(1)).toEqual(rect(0, 600, 300, 200));
    expect(driver.getFrame(2)).toEqual(rect(1700, 600, 300, 200));
    expect(driver.getFrame(3)).toEqual(WINDOW);
  });
});
