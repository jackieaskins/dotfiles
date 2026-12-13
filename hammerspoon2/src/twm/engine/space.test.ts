import { describe, expect, it } from "vitest";

import {
  defineConfig,
  grid,
  mainStack,
  space as spaceConfig,
  stack,
} from "../config/helpers";
import { buildClaims, type Claim } from "./claims";
import {
  addFloating,
  appendWindow,
  checkInvariants,
  createSpace,
  floatWindow,
  insertAfterRecentFocus,
  insertByClaim,
  promote,
  recordFocus,
  removeWindow,
  resetSpace,
  setHidden,
  setParams,
  type SpaceState,
  swapWindows,
  unfloatWindow,
  visibleWindows,
} from "./space";

/** For `unfloatWindow`, with windows that have been tiled before. */
const placeNew = () => {
  throw new Error("Already has a place");
};

const frame = { x: 1, y: 2, w: 300, h: 200 };

/** A grid space with the given windows. */
function spaceWith(...ids: number[]): SpaceState {
  const space = createSpace(grid());
  for (const id of ids) appendWindow(space, id);
  return space;
}

const list = (space: SpaceState): number[] =>
  space.windows.map((entry) => entry.windowId);

/** Checks the space's list, and that nothing is wrong with the space. */
function expectList(space: SpaceState, ids: number[]): void {
  expect(list(space)).toEqual(ids);
  expect(checkInvariants(space)).toEqual([]);
}

describe("createSpace", () => {
  it("starts empty with the config's layout and only its params", () => {
    const space = createSpace(
      spaceConfig(mainStack({ ratio: 0.7 }), [{ app: "a" }]),
    );
    expect(space).toEqual({
      windows: [],
      layout: "main-stack",
      params: {
        "main-stack": {
          orientation: "horizontal",
          ratio: 0.7,
          mainPosition: "start",
          mainCount: 1,
        },
      },
      focusHistory: [],
      floating: [],
    });
    expect(checkInvariants(space)).toEqual([]);
  });

  it("takes a default layout too", () => {
    expect(createSpace(mainStack({ orientation: "vertical" }))).toMatchObject({
      layout: "main-stack",
      params: { "main-stack": { orientation: "vertical" } },
    });
    expect(createSpace(stack()).params).toEqual({
      stack: { orientation: "horizontal" },
    });
    expect(createSpace(grid()).params).toEqual({ grid: {} });
  });
});

describe("insertByClaim", () => {
  const claims = buildClaims(
    defineConfig({
      displays: { d: { uuid: "1" } },
      profiles: [
        {
          name: "p",
          screens: {
            d: {
              spaces: [
                spaceConfig(grid(), [{ app: "a" }, { app: "b" }, { app: "c" }]),
                spaceConfig(grid(), [{ app: "z" }]),
              ],
            },
          },
        },
      ],
    }),
  );
  const [a, b, c, elsewhere] = claims as [Claim, Claim, Claim, Claim];

  it("orders windows by rank, whichever opens first", () => {
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const space = spaceWith();
      for (const claim of order) {
        insertByClaim(space, claim.rank, claim, claims);
      }
      expectList(space, [0, 1]);
    }
  });

  it("goes between a lower and a higher rank", () => {
    const space = spaceWith();
    insertByClaim(space, 1, a, claims);
    insertByClaim(space, 3, c, claims);
    insertByClaim(space, 2, b, claims);
    expectList(space, [1, 2, 3]);
  });

  it("keeps several windows of one claim together", () => {
    const space = spaceWith();
    insertByClaim(space, 1, a, claims);
    insertByClaim(space, 5, b, claims);
    insertByClaim(space, 2, a, claims);
    expectList(space, [1, 2, 5]);
  });

  it("ignores windows without a claim on this space", () => {
    const space = spaceWith(90);
    insertByClaim(space, 2, b, claims);
    expectList(space, [2, 90]);
    insertByClaim(space, 3, c, claims);
    expectList(space, [2, 3, 90]);

    const other = spaceWith(90);
    Object.assign(other.windows[0] ?? {}, { claimId: elsewhere.id });
    insertByClaim(other, 2, b, claims);
    expectList(other, [2, 90]);
  });

  it("records the claim", () => {
    const space = spaceWith();
    insertByClaim(space, 1, a, claims);
    expect(space.windows).toMatchObject([{ windowId: 1, claimId: "p/d/0/0" }]);
  });

  it("doesn't undo reordering by hand", () => {
    const space = spaceWith();
    insertByClaim(space, 1, a, claims);
    insertByClaim(space, 2, b, claims);
    swapWindows(space, 1, 2);
    insertByClaim(space, 3, c, claims);
    expectList(space, [2, 1, 3]);
  });

  it("keeps its claim through floating", () => {
    const space = spaceWith();
    insertByClaim(space, 1, a, claims);
    floatWindow(space, 1);
    unfloatWindow(space, 1, frame, placeNew);
    expect(space.windows).toMatchObject([{ windowId: 1, claimId: "p/d/0/0" }]);
  });
});

describe("adding windows", () => {
  it("appends to the end", () => {
    expectList(spaceWith(1, 2, 3), [1, 2, 3]);
  });

  it("does nothing for a window already on the space", () => {
    const space = spaceWith(1, 2);
    floatWindow(space, 2);
    appendWindow(space, 1);
    appendWindow(space, 2);
    insertAfterRecentFocus(space, 1);
    expectList(space, [1]);
  });

  it("inserts after the most recently focused window", () => {
    const space = spaceWith(1, 2, 3);
    recordFocus(space, 3);
    recordFocus(space, 1);
    insertAfterRecentFocus(space, 4);
    expectList(space, [1, 4, 2, 3]);
  });

  it("skips floating windows when looking for recent focus", () => {
    const space = spaceWith(1, 2, 3);
    recordFocus(space, 1);
    recordFocus(space, 3);
    floatWindow(space, 3);
    insertAfterRecentFocus(space, 4);
    expectList(space, [1, 4, 2]);
  });

  it("inserts at the end when no window has been focused", () => {
    const space = spaceWith(1, 2);
    insertAfterRecentFocus(space, 3);
    expectList(space, [1, 2, 3]);
  });
});

describe("removeWindow", () => {
  it("prunes the window from the history", () => {
    const space = spaceWith(1, 2);
    recordFocus(space, 1);
    recordFocus(space, 2);
    removeWindow(space, 1);
    expectList(space, [2]);
    expect(space.focusHistory).toEqual([2]);
  });

  it("removes a floating window", () => {
    const space = spaceWith(1, 2);
    recordFocus(space, 1);
    floatWindow(space, 1);
    removeWindow(space, 1);
    expectList(space, [2]);
    expect(space.floating).toEqual([]);
    expect(space.focusHistory).toEqual([]);
  });

  it("does nothing for a window that isn't there", () => {
    const space = spaceWith(1);
    removeWindow(space, 9);
    expectList(space, [1]);
  });
});

describe("setHidden", () => {
  it("hides a window without moving it, and shows it again", () => {
    const space = spaceWith(1, 2, 3);
    setHidden(space, 2, "minimized");
    expect(visibleWindows(space)).toEqual([1, 3]);
    expectList(space, [1, 2, 3]);

    setHidden(space, 2, undefined);
    expect(visibleWindows(space)).toEqual([1, 2, 3]);
    expect(space.windows[1]).toEqual({ windowId: 2 });
  });

  it("does nothing for a window that isn't there", () => {
    const space = spaceWith(1);
    setHidden(space, 9, "fullscreen");
    setHidden(space, 9, undefined);
    expectList(space, [1]);
  });
});

describe("recordFocus", () => {
  it("moves the window to the front of the history", () => {
    const space = spaceWith(1, 2, 3);
    for (const id of [1, 2, 3, 1]) recordFocus(space, id);
    expect(space.focusHistory).toEqual([1, 3, 2]);
    expect(checkInvariants(space)).toEqual([]);
  });

  it("ignores a window that isn't on the space", () => {
    const space = spaceWith(1);
    recordFocus(space, 9);
    expect(space.focusHistory).toEqual([]);
  });
});

describe("floating", () => {
  it("returns a window to its old place", () => {
    const space = spaceWith(1, 2, 3);
    floatWindow(space, 2);
    expectList(space, [1, 3]);
    expect(space.floating).toEqual([{ windowId: 2, returnIndex: 1 }]);
    unfloatWindow(space, 2, frame, placeNew);
    expectList(space, [1, 2, 3]);
    expect(space.floating).toEqual([]);
  });

  it("returns to the end of a list that shrank meanwhile", () => {
    const space = spaceWith(1, 2, 3);
    floatWindow(space, 3);
    removeWindow(space, 1);
    unfloatWindow(space, 3, frame, placeNew);
    expectList(space, [2, 3]);
  });

  it("places a window that has never been tiled as a new one", () => {
    const space = spaceWith();
    addFloating(space, 1);
    appendWindow(space, 2);
    expect(space.floating).toEqual([{ windowId: 1 }]);
    unfloatWindow(space, 1, frame, () => {
      appendWindow(space, 1);
    });
    expectList(space, [2, 1]);
    expect(space.floating).toEqual([]);
    expect(space.windows[1]?.floatFrame).toEqual(frame);
  });

  it("remembers its floating frame for next time", () => {
    const space = spaceWith(1);
    floatWindow(space, 1);
    unfloatWindow(space, 1, frame, placeNew);
    floatWindow(space, 1);
    expect(space.floating[0]?.frame).toEqual(frame);
  });

  it("does nothing for a window that isn't there", () => {
    const space = spaceWith(1);
    floatWindow(space, 9);
    unfloatWindow(space, 9, frame, placeNew);
    unfloatWindow(space, 1, frame, placeNew);
    expectList(space, [1]);
    expect(space.floating).toEqual([]);
  });
});

describe("swapWindows", () => {
  it("exchanges two windows", () => {
    const space = spaceWith(1, 2, 3);
    swapWindows(space, 1, 3);
    expectList(space, [3, 2, 1]);
  });

  it("does nothing if either isn't in the list", () => {
    const space = spaceWith(1, 2);
    swapWindows(space, 1, 9);
    swapWindows(space, 9, 1);
    expectList(space, [1, 2]);
  });
});

describe("promote", () => {
  it("swaps with the first window", () => {
    const space = spaceWith(1, 2, 3);
    promote(space, 3);
    expectList(space, [3, 2, 1]);
  });

  it("swaps with the second window when it's already first", () => {
    const space = spaceWith(1, 2, 3);
    promote(space, 1);
    expectList(space, [2, 1, 3]);
  });

  it("looks past hidden windows", () => {
    const space = spaceWith(1, 2, 3);
    setHidden(space, 1, "minimized");
    promote(space, 3);
    expectList(space, [1, 3, 2]);
    promote(space, 3);
    expectList(space, [1, 2, 3]);
  });

  it("does nothing for a lone or missing window", () => {
    const space = spaceWith(1);
    promote(space, 1);
    promote(space, 9);
    expectList(space, [1]);
  });
});

describe("resetSpace", () => {
  it("keeps only the windows, which are hidden, and the focus history", () => {
    const space = createSpace(grid({ columns: 2 }));
    for (const id of [3, 1, 2, 4]) appendWindow(space, id);
    setHidden(space, 3, "minimized");
    recordFocus(space, 1);
    recordFocus(space, 4);
    floatWindow(space, 1);
    space.previousLayout = "grid";
    space.layout = "stack";
    setParams(space, "stack", { orientation: "vertical" });

    const config = mainStack({ ratio: 0.6 });
    resetSpace(space, config, (id) => {
      if (id === 4) addFloating(space, id);
      else appendWindow(space, id);
    });
    expect(space).toEqual({
      ...createSpace(config),
      windows: [
        { windowId: 1 },
        { windowId: 2 },
        { windowId: 3, hidden: "minimized" },
      ],
      floating: [{ windowId: 4 }],
      focusHistory: [4, 1],
    });
    expect(space).not.toHaveProperty("previousLayout");
    expect(checkInvariants(space)).toEqual([]);
  });
});

describe("checkInvariants", () => {
  it("reports everything that's wrong", () => {
    const space = spaceWith(1);
    space.windows.push({ windowId: 1 });
    space.focusHistory = [2, 2];
    space.layout = "stack";
    setParams(space, "main-stack", {
      orientation: "horizontal",
      ratio: 0.5,
      mainPosition: "start",
      mainCount: 0,
    });
    expect(checkInvariants(space)).toEqual([
      "a window is on the space twice",
      "a window is in focusHistory twice",
      "focusHistory has unknown window 2",
      "focusHistory has unknown window 2",
      "mainCount is less than 1",
      "the layout has no params",
    ]);
  });
});
