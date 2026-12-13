import { beforeEach, describe, expect, it } from "vitest";

import { grid, mainStack, stack } from "../config/helpers";
import { parseState, type SavedState, serializeState } from "./saved-state";
import {
  addFloating,
  appendWindow,
  floatWindow,
  recordFocus,
  setHidden,
  setParams,
  type SpaceState,
  unfloatWindow,
} from "./space";
import {
  createState,
  ensureSpace,
  switchDisplays,
  type TwmState,
} from "./state";
import type { VirtualState } from "./virtual-spaces";

const SESSION = "session";
const FRAME = { x: 1, y: 2, w: 3, h: 4 };

const configFor = (displays: string) => `config of ${displays}`;

/** Like `configFor`, but with a changed config for one set of displays. */
const changedFor = (changed: string) => (displays: string) =>
  displays === changed ? "changed" : configFor(displays);

/** Connected to B, with the spaces of A and C saved. */
let state: TwmState;

beforeEach(() => {
  state = createState("A");
  const a = ensureSpace(state, "1", mainStack({ ratio: 0.6, mainCount: 2 }));
  for (const id of [1, 2, 3, 4]) appendWindow(a, id);
  a.windows[0].claimId = "Profile/screen/0/0";
  setHidden(a, 2, "minimized");
  floatWindow(a, 3);
  unfloatWindow(a, 3, FRAME, () => undefined);
  floatWindow(a, 4);
  addFloating(a, 5);
  recordFocus(a, 1);
  recordFocus(a, 5);

  switchDisplays(state, "C");
  ensureSpace(state, "1", grid({ columns: 3 }));

  switchDisplays(state, "B");
  const b = ensureSpace(state, "1", grid());
  for (const id of [2, 1]) appendWindow(b, id);
  b.previousLayout = "grid";
  b.layout = "stack";
  setParams(b, "stack", { orientation: "vertical" });
  ensureSpace(state, "2", stack());
});

const serialize = () => serializeState(state, SESSION, configFor);

describe("parseState", () => {
  it("returns the state that was saved", () => {
    expect(parseState(serialize(), SESSION, configFor)).toEqual({ state });
  });

  it("returns a state with no spaces", () => {
    state = createState("");
    expect(parseState(serialize(), SESSION, configFor)).toEqual({ state });
  });

  it("leaves the spaces empty if the current set's config has changed", () => {
    expect(parseState(serialize(), SESSION, changedFor("B"))).toEqual({
      state: { ...state, spaces: {} },
    });
  });

  it("drops another set whose config has changed", () => {
    expect(parseState(serialize(), SESSION, changedFor("A"))).toEqual({
      state: { ...state, saved: { C: state.saved.C } },
    });
  });

  describe("with the virtual backend's state", () => {
    const virtual: VirtualState = {
      showing: { A: { X: 2 }, B: { Y: 3, Z: 1 } },
      frames: { "7": FRAME },
      minimized: [8],
    };
    const withVirtual = () =>
      serializeState(state, SESSION, configFor, virtual);

    it("returns it too", () => {
      expect(parseState(withVirtual(), SESSION, configFor)).toEqual({
        state,
        virtual,
      });
    });

    it("drops what's showing on a set whose config has changed, but not the frames", () => {
      expect(parseState(withVirtual(), SESSION, changedFor("A"))).toEqual({
        state: { ...state, saved: { C: state.saved.C } },
        virtual: { ...virtual, showing: { B: virtual.showing.B } },
      });
    });

    it("leaves it out of a state saved without it", () => {
      expect(serialize()).not.toContain("virtual");
    });

    it.each<[string, (saved: VirtualState) => void]>([
      [
        "a position that isn't a number",
        (saved) => {
          Object.assign(saved.showing.A, { X: "2" });
        },
      ],
      [
        "half a frame",
        (saved) => {
          Object.assign(saved.frames, { "7": { x: 1 } });
        },
      ],
      [
        "no minimized windows",
        (saved) => {
          Reflect.deleteProperty(saved, "minimized");
        },
      ],
    ])("rejects %s", (_, change) => {
      const saved = JSON.parse(withVirtual()) as SavedState;
      if (saved.virtual) change(saved.virtual);
      expect(parseState(JSON.stringify(saved), SESSION, configFor)).toEqual({
        reason: "it has the wrong shape",
        invalid: true,
      });
    });
  });

  it("rejects another session's state, whatever's in it", () => {
    const result = {
      reason: "it's from another session",
      invalid: false,
    };
    expect(parseState(serialize(), "other", configFor)).toEqual(result);
    expect(parseState('{"session":"old"}', SESSION, configFor)).toEqual(result);
  });

  it("rejects JSON that doesn't parse", () => {
    for (const json of ["", "nonsense", serialize().slice(0, -1)]) {
      expect(parseState(json, SESSION, configFor)).toEqual({
        reason: "it isn't valid JSON",
        invalid: true,
      });
    }
  });

  describe("with an invalid state", () => {
    /** Parses the saved state after `change`, and returns why it's invalid. */
    const reasonAfter = (
      change: (saved: SavedState, space: SpaceState) => void,
    ) => {
      const saved = JSON.parse(serialize()) as SavedState;
      change(saved, saved.state.spaces["1"]);
      const result = parseState(JSON.stringify(saved), SESSION, configFor);
      return "invalid" in result && result.invalid ? result.reason : undefined;
    };

    it.each(["null", "1", '"text"', "[]", "{}", `{"session":"${SESSION}"}`])(
      "rejects %s",
      (json) => {
        expect(parseState(json, SESSION, configFor)).toEqual({
          reason: "it has the wrong shape",
          invalid: true,
        });
      },
    );

    it.each<[string, (saved: SavedState, space: SpaceState) => void]>([
      ["no configs", (saved) => Reflect.deleteProperty(saved, "configs")],
      ["no state", (saved) => Reflect.deleteProperty(saved, "state")],
      [
        "spaces in a list",
        (saved) => Object.assign(saved.state, { spaces: [] }),
      ],
      [
        "no focus history",
        (_, space) => Reflect.deleteProperty(space, "focusHistory"),
      ],
      [
        "a window ID that isn't a number",
        (_, space) => Object.assign(space.windows[0], { windowId: "2" }),
      ],
      [
        "an unknown reason for hiding",
        (_, space) => Object.assign(space.windows[0], { hidden: "other" }),
      ],
      [
        "half a frame",
        (_, space) => Object.assign(space.windows[0], { floatFrame: { x: 1 } }),
      ],
      [
        "a param of the wrong type",
        (_, space) =>
          Object.assign(space.params, { stack: { orientation: "diagonal" } }),
      ],
      [
        "a layout that no longer exists",
        (_, space) =>
          Object.assign(space, { layout: "spiral", params: { spiral: {} } }),
      ],
      [
        "a layout with the name of an object's method",
        (_, space) => Object.assign(space, { layout: "toString" }),
      ],
      [
        "a previous layout that no longer exists",
        (_, space) => Object.assign(space, { previousLayout: "spiral" }),
      ],
      [
        "a problem in another set",
        (saved) =>
          Object.assign(saved.state.saved.A["1"], { layout: "spiral" }),
      ],
    ])("rejects %s", (_, change) => {
      expect(reasonAfter(change)).toBe("it has the wrong shape");
    });

    it("rejects spaces that fail their invariants, in any set", () => {
      expect(
        reasonAfter((_, space) => {
          space.focusHistory = [9];
        }),
      ).toBe("focusHistory has unknown window 9");
      expect(
        reasonAfter(({ state: { saved } }) => {
          saved.C["2"] = saved.C["1"];
          appendWindow(saved.C["1"], 1);
        }),
      ).toBe("a window is on several spaces");
    });

    it("rejects them even if the set's config has changed", () => {
      state.spaces["1"].focusHistory = [9];
      expect(parseState(serialize(), SESSION, changedFor("B"))).toEqual({
        reason: "focusHistory has unknown window 9",
        invalid: true,
      });
    });
  });
});
