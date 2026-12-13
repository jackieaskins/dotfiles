import { describe, expect, it } from "vitest";

import { grid, mainStack, stack } from "../config/helpers";
import type { LayoutConfig } from "../config/schema";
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
import { layouts } from "./layouts/registry";
import {
  appendWindow,
  checkInvariants,
  createSpace,
  floatWindow,
  recordFocus,
  setHidden,
  type SpaceState,
} from "./space";
import type { LayoutKind } from "./types";

const rect = { x: 0, y: 0, w: 610, h: 410 };
const settings = { gap: 10, peek: 32, minSize: 48 };
const cycle: LayoutKind[] = ["main-stack", "grid", "stack"];

function spaceWith(layout: LayoutConfig, ...ids: number[]): SpaceState {
  const space = createSpace(layout);
  for (const id of ids) appendWindow(space, id);
  return space;
}

/** A copy to compare with later; spaces are plain JSON. */
const copy = (space: SpaceState): SpaceState =>
  JSON.parse(JSON.stringify(space)) as SpaceState;

/** Each window's [id, x, y, w, h]. */
const frames = (space: SpaceState): number[][] =>
  [...arrangeSpace(space, rect, settings).frames].map(
    ([id, { x, y, w, h }]) => [id, x, y, w, h],
  );

describe("arrangeSpace", () => {
  it("maps frames and the raise orders to window IDs", () => {
    const space = spaceWith(stack(), 11, 12, 13);
    recordFocus(space, 11);
    recordFocus(space, 12);
    const { raiseOrders } = arrangeSpace(space, rect, settings);
    expect(raiseOrders).toEqual([
      [11, 12],
      [13, 12],
    ]);
    expect(frames(space)).toEqual([
      [11, 0, 0, 546, 410],
      [12, 32, 0, 546, 410],
      [13, 64, 0, 546, 410],
    ]);
  });

  it("skips hidden and floating windows", () => {
    const space = spaceWith(grid(), 11, 12, 13, 14);
    setHidden(space, 11, "minimized");
    floatWindow(space, 13);
    expect(frames(space)).toEqual([
      [12, 0, 0, 300, 410],
      [14, 310, 0, 300, 410],
    ]);
  });

  it("returns nothing for an empty space", () => {
    expect(arrangeSpace(spaceWith(grid()), rect, settings)).toEqual({
      frames: new Map(),
      raiseOrders: [],
    });
  });

  it("arranges a main-stack space after growing its main window", () => {
    const space = spaceWith(mainStack(), 11, 12, 13);
    recordFocus(space, 11);
    growWindow(space, 11, 60, rect, settings);
    expect(frames(space)).toEqual([
      [11, 0, 0, 360, 410],
      [12, 370, 0, 240, 378],
      [13, 370, 32, 240, 378],
    ]);
    expect(checkInvariants(space)).toEqual([]);
  });
});

describe("neighborWindow", () => {
  const space = spaceWith(grid(), 11, 12, 13, 14);
  setHidden(space, 12, "minimized");
  floatWindow(space, 14);

  it("finds the next visible window in a direction", () => {
    expect(neighborWindow(space, 11, "right", rect, settings)).toBe(13);
    expect(neighborWindow(space, 13, "left", rect, settings)).toBe(11);
  });

  it("returns null if there's none", () => {
    expect(neighborWindow(space, 11, "left", rect, settings)).toBeNull();
    expect(neighborWindow(space, 13, "right", rect, settings)).toBeNull();
    expect(neighborWindow(space, 11, "down", rect, settings)).toBeNull();
  });

  it("returns null for a hidden, floating or missing window", () => {
    for (const id of [12, 14, 99]) {
      expect(neighborWindow(space, id, "left", rect, settings)).toBeNull();
    }
  });
});

describe("growWindow", () => {
  it("finds the window's place among visible windows", () => {
    const space = spaceWith(mainStack(), 11, 12, 13);
    setHidden(space, 11, "minimized");
    growWindow(space, 12, 60, rect, settings);
    expect(frames(space)).toEqual([
      [12, 0, 0, 360, 410],
      [13, 370, 0, 240, 410],
    ]);
    expect(checkInvariants(space)).toEqual([]);
  });

  it("does nothing for a hidden or missing window", () => {
    const space = spaceWith(mainStack(), 11, 12, 13);
    setHidden(space, 11, "minimized");
    const before = copy(space);
    growWindow(space, 11, 60, rect, settings);
    growWindow(space, 99, 60, rect, settings);
    expect(space).toEqual(before);
  });

  it("does nothing when the layout can't grow windows", () => {
    for (const layout of [grid(), stack()]) {
      const space = spaceWith(layout, 11, 12);
      const before = copy(space);
      growWindow(space, 11, 60, rect, settings);
      expect(space).toEqual(before);
    }
  });

  it("leaves the layout's defaults alone", () => {
    const space = spaceWith(mainStack(), 11, 12);
    growWindow(space, 11, 60, rect, settings);
    expect(layouts["main-stack"].defaults.ratio).toBe(0.5);
  });
});

describe("resizeWindow", () => {
  it("moves the dragged edge", () => {
    const space = spaceWith(mainStack(), 11, 12);
    resizeWindow(space, 12, "left", -60, rect, settings);
    expect(frames(space)).toEqual([
      [11, 0, 0, 240, 410],
      [12, 250, 0, 360, 410],
    ]);
  });

  it("does nothing when it can't", () => {
    const space = spaceWith(mainStack(), 11, 12);
    const before = copy(space);
    resizeWindow(space, 99, "left", -60, rect, settings);
    resizeWindow(space, 11, "left", -60, rect, settings);
    expect(space).toEqual(before);

    const gridSpace = spaceWith(grid(), 11, 12);
    const gridBefore = copy(gridSpace);
    resizeWindow(gridSpace, 11, "right", 60, rect, settings);
    expect(gridSpace).toEqual(gridBefore);
  });
});

describe("resetSizes", () => {
  it("puts back the config's ratio, and keeps the rest", () => {
    const config = mainStack({ ratio: 0.7 });
    const space = spaceWith(config, 11, 12, 13);
    flipOrientation(space);
    changeMainCount(space, 1);
    const before = copy(space);
    growWindow(space, 11, 60, rect, settings);
    expect(space).not.toEqual(before);
    resetSizes(space, config);
    expect(space).toEqual(before);
  });

  it("puts back the default ratio if the config has another layout", () => {
    const space = spaceWith(stack(), 11, 12);
    cycleLayout(space, cycle, 1);
    growWindow(space, 11, 60, rect, settings);
    resetSizes(space, stack());
    expect(space.params["main-stack"]?.ratio).toBe(0.5);
  });

  it("does nothing outside main-stack", () => {
    const config = mainStack();
    const space = spaceWith(config, 11, 12);
    growWindow(space, 11, 60, rect, settings);
    cycleLayout(space, cycle, 1);
    const before = copy(space);
    resetSizes(space, config);
    expect(space).toEqual(before);
  });
});

describe("cycleLayout", () => {
  it("goes forward and back, wrapping around", () => {
    const space = spaceWith(mainStack());
    const visit = (dir: 1 | -1): LayoutKind[] =>
      cycle.map(() => {
        cycleLayout(space, cycle, dir);
        expect(checkInvariants(space)).toEqual([]);
        return space.layout;
      });
    expect(visit(1)).toEqual(["grid", "stack", "main-stack"]);
    expect(visit(-1)).toEqual(["stack", "grid", "main-stack"]);
  });

  it("keeps each layout's params across a round trip", () => {
    const space = spaceWith(mainStack(), 11, 12);
    growWindow(space, 11, 60, rect, settings);
    const params = space.params["main-stack"];
    expect(params?.ratio).toBeCloseTo(0.6);
    cycleLayout(space, cycle, 1);
    cycleLayout(space, cycle, -1);
    expect(space.params["main-stack"]).toEqual(params);
  });

  it("goes to the first layout from one that isn't in the cycle", () => {
    for (const dir of [1, -1] as const) {
      const space = spaceWith(stack());
      cycleLayout(space, ["grid", "main-stack"], dir);
      expect(space.layout).toBe("grid");
    }
  });

  it("does nothing with an empty cycle", () => {
    const space = spaceWith(stack());
    cycleLayout(space, [], 1);
    expect(space.layout).toBe("stack");
  });
});

describe("toggleStack", () => {
  it("goes to a stack and back, keeping windows added in between", () => {
    const space = spaceWith(mainStack({ orientation: "vertical" }), 11);
    toggleStack(space);
    expect(space).toMatchObject({
      layout: "stack",
      previousLayout: "main-stack",
    });
    expect(checkInvariants(space)).toEqual([]);

    appendWindow(space, 12);
    toggleStack(space);
    expect(space.layout).toBe("main-stack");
    expect(space).not.toHaveProperty("previousLayout");
    expect(frames(space)).toEqual([
      [11, 0, 0, 610, 200],
      [12, 0, 210, 610, 200],
    ]);
  });

  it("forgets the previous layout after a cycle", () => {
    const space = spaceWith(grid());
    toggleStack(space);
    cycleLayout(space, cycle, 1);
    expect(space.layout).toBe("main-stack");
    expect(space).not.toHaveProperty("previousLayout");

    toggleStack(space);
    toggleStack(space);
    expect(space.layout).toBe("main-stack");
  });

  it("does nothing on a space that's already a stack", () => {
    const space = spaceWith(stack());
    const before = copy(space);
    toggleStack(space);
    expect(space).toEqual(before);
  });
});

describe("flipOrientation", () => {
  it("flips the current layout", () => {
    const space = spaceWith(mainStack());
    flipOrientation(space);
    expect(space.params["main-stack"]?.orientation).toBe("vertical");
    flipOrientation(space);
    expect(space.params["main-stack"]?.orientation).toBe("horizontal");
  });

  it("does nothing on a grid", () => {
    const space = spaceWith(grid());
    const before = copy(space);
    flipOrientation(space);
    expect(space).toEqual(before);
  });
});

describe("flipMain", () => {
  it("moves the main area to the other side and back", () => {
    const space = spaceWith(mainStack(), 11, 12);
    flipMain(space);
    expect(frames(space)).toEqual([
      [11, 310, 0, 300, 410],
      [12, 0, 0, 300, 410],
    ]);
    flipMain(space);
    expect(frames(space)).toEqual([
      [11, 0, 0, 300, 410],
      [12, 310, 0, 300, 410],
    ]);
  });

  it("does nothing outside main-stack", () => {
    const space = spaceWith(mainStack());
    cycleLayout(space, cycle, 1);
    const before = copy(space);
    flipMain(space);
    expect(space).toEqual(before);
  });
});

describe("describeLayout", () => {
  it("says where the main area is", () => {
    const space = spaceWith(mainStack());
    expect(describeLayout(space)).toBe("Main stack, main on the left");
    flipMain(space);
    expect(describeLayout(space)).toBe("Main stack, main on the right");
    flipOrientation(space);
    expect(describeLayout(space)).toBe("Main stack, main at the bottom");
    flipMain(space);
    expect(describeLayout(space)).toBe("Main stack, main at the top");
  });
});

describe("changeMainCount", () => {
  it("adds and takes away main windows, down to 1", () => {
    const space = spaceWith(mainStack());
    const counts = ([1, 1, -1, -1, -1] as const).map((change) => {
      changeMainCount(space, change);
      return space.params["main-stack"]?.mainCount;
    });
    expect(counts).toEqual([2, 3, 2, 1, 1]);
  });

  it("does nothing outside main-stack", () => {
    const space = spaceWith(mainStack());
    cycleLayout(space, cycle, 1);
    changeMainCount(space, 1);
    expect(space.params["main-stack"]?.mainCount).toBe(1);
  });
});
