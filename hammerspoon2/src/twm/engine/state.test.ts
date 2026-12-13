import { beforeEach, describe, expect, it } from "vitest";

import { grid, stack } from "../config/helpers";
import {
  appendWindow,
  floatWindow,
  promote,
  recordFocus,
  type SpaceState,
  unfloatWindow,
} from "./space";
import {
  checkStateInvariants,
  createState,
  displaySet,
  displayUuids,
  dropSpace,
  ensureSpace,
  exchangeWindows,
  findWindow,
  removeFromAll,
  switchDisplays,
  transferWindow,
  type TwmState,
} from "./state";

const FRAME = { x: 1, y: 2, w: 3, h: 4 };

let state: TwmState;
let a: SpaceState;
let b: SpaceState;

beforeEach(() => {
  state = createState("A");
  a = ensureSpace(state, "a", grid());
  b = ensureSpace(state, "b", stack());
  for (const id of [1, 2, 3]) appendWindow(a, id);
  appendWindow(b, 4);
});

describe("ensureSpace", () => {
  it("only creates a space once", () => {
    expect(ensureSpace(state, "a", stack())).toBe(a);
    expect(a.layout).toBe("grid");
  });
});

describe("dropSpace", () => {
  it("drops the space and returns all its windows", () => {
    floatWindow(a, 1);
    expect(dropSpace(state, "a")).toEqual([2, 3, 1]);
    expect(Object.keys(state.spaces)).toEqual(["b"]);
  });
});

describe("findWindow", () => {
  it("finds tiled and floating windows", () => {
    floatWindow(a, 1);
    expect(findWindow(state, 1)).toBe("a");
    expect(findWindow(state, 2)).toBe("a");
    expect(findWindow(state, 4)).toBe("b");
    expect(findWindow(state, 9)).toBeUndefined();
  });
});

describe("transferWindow", () => {
  /** Adds the window at the start of the list. */
  const transfer = (id: number, to: string) => {
    transferWindow(state, id, to, (space) => {
      appendWindow(space, id);
      promote(space, id);
    });
  };
  const listed = (space: SpaceState) =>
    space.windows.map(({ windowId }) => windowId);

  it("moves a tiled window to where it's placed", () => {
    recordFocus(a, 2);
    transfer(2, "b");
    expect(listed(a)).toEqual([1, 3]);
    expect(listed(b)).toEqual([2, 4]);
    expect(checkStateInvariants(state)).toEqual([]);
  });

  it("keeps a floating window floating, without its old place", () => {
    floatWindow(a, 2);
    unfloatWindow(a, 2, FRAME, () => undefined);
    floatWindow(a, 2);
    transfer(2, "b");
    expect(a.floating).toEqual([]);
    expect(listed(b)).toEqual([4]);
    expect(b.floating).toEqual([{ windowId: 2 }]);
    expect(checkStateInvariants(state)).toEqual([]);
  });

  it("does nothing for a window that's already there, or unknown", () => {
    const before = JSON.stringify(state);
    transfer(2, "a");
    transfer(9, "b");
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe("exchangeWindows", () => {
  const listed = (space: SpaceState) =>
    space.windows.map(({ windowId }) => windowId);

  it("puts each window in the other's place", () => {
    recordFocus(a, 2);
    exchangeWindows(state, 2, 4);
    expect(listed(a)).toEqual([1, 4, 3]);
    expect(listed(b)).toEqual([2]);
    expect(a.focusHistory).toEqual([]);
    expect(checkStateInvariants(state)).toEqual([]);
  });

  it("does nothing on one space, or for a floating or unknown window", () => {
    floatWindow(b, 4);
    const before = JSON.stringify(state);
    exchangeWindows(state, 1, 2);
    exchangeWindows(state, 1, 4);
    exchangeWindows(state, 1, 9);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe("checkStateInvariants", () => {
  it("finds a window on several spaces", () => {
    appendWindow(b, 1);
    expect(checkStateInvariants(state)).toEqual([
      "a window is on several spaces",
    ]);
  });

  it("checks each set of displays on its own", () => {
    switchDisplays(state, "B");
    appendWindow(ensureSpace(state, "a", grid()), 1);
    expect(checkStateInvariants(state)).toEqual([]);

    appendWindow(b, 1);
    expect(checkStateInvariants(state)).toEqual([
      "a window is on several spaces",
    ]);
  });
});

describe("displaySet", () => {
  const screen = (uuid: string) => ({
    uuid,
    name: uuid,
    frame: FRAME,
    fullFrame: FRAME,
    desktops: [],
    showing: null,
  });

  it("is the same whatever order displays are in", () => {
    expect(displaySet([screen("X"), screen("Y")])).toBe(
      displaySet([screen("Y"), screen("X")]),
    );
    expect(displaySet([screen("X")])).not.toBe(displaySet([screen("Y")]));
  });

  it.each([[[]], [["X"]], [["X", "Y"]]])(
    "can be turned back into the UUIDs %j",
    (uuids) => {
      expect(displayUuids(displaySet(uuids.map(screen)))).toEqual(uuids);
    },
  );
});

describe("switchDisplays", () => {
  it("starts with no spaces, and brings back those it left", () => {
    const { spaces } = state;
    switchDisplays(state, "B");
    expect(state).toEqual({ displays: "B", spaces: {}, saved: { A: spaces } });

    const other = ensureSpace(state, "a", stack());
    switchDisplays(state, "A");
    expect(state).toEqual({
      displays: "A",
      spaces,
      saved: { B: { a: other } },
    });
  });

  it("does nothing if they're the same", () => {
    const { spaces } = state;
    switchDisplays(state, "A");
    expect(state).toEqual({ displays: "A", spaces, saved: {} });
  });
});

describe("removeFromAll", () => {
  it("removes a window from every set of displays", () => {
    switchDisplays(state, "B");
    appendWindow(ensureSpace(state, "a", stack()), 1);
    removeFromAll(state, 1);
    expect(findWindow(state, 1)).toBeUndefined();
    switchDisplays(state, "A");
    expect(findWindow(state, 1)).toBeUndefined();
    expect(findWindow(state, 2)).toBe("a");
  });
});
