import { beforeEach, describe, expect, it } from "vitest";

import { Saver } from "./saver";

let state: string;
let written: string[];
let errors: string[];
/** If set, writing fails with it. */
let writeError: Error | null;
let time: number;
let timers: { at: number; callback: () => void }[];
let saver: Saver;

beforeEach(() => {
  state = "a";
  written = [];
  errors = [];
  writeError = null;
  time = 0;
  timers = [];
  saver = new Saver({
    serialize: () => state,
    write: (json) => {
      if (writeError) throw writeError;
      written.push(json);
    },
    delay: (ms, callback) => timers.push({ at: time + ms, callback }),
    logError: (message) => errors.push(message),
  });
});

/** Lets time pass, and runs the calls that were delayed until then. */
function wait(ms: number): void {
  time += ms;
  const ready = timers.filter(({ at }) => at <= time);
  timers = timers.filter(({ at }) => at > time);
  for (const { callback } of ready) callback();
}

function change(to: string): void {
  state = to;
  saver.changed();
}

describe("Saver", () => {
  it("saves a second after the first change, as it is by then", () => {
    change("b");
    wait(600);
    change("c");
    wait(399);
    expect(written).toEqual([]);
    wait(1);
    expect(written).toEqual(["c"]);
  });

  it("saves once a second while changes keep coming", () => {
    for (let i = 1; i <= 30; i++) {
      change(String(i));
      wait(100);
    }
    expect(written).toEqual(["10", "20", "30"]);
  });

  it("saves nothing without a change", () => {
    wait(5000);
    expect(written).toEqual([]);
  });

  it("skips a state that's the same as last time", () => {
    change("b");
    wait(1000);
    change("b");
    wait(1000);
    saver.flush();
    expect(written).toEqual(["b"]);

    change("a");
    wait(1000);
    expect(written).toEqual(["b", "a"]);
  });

  describe("flush", () => {
    it("saves now, even if no change was reported", () => {
      saver.flush();
      expect(written).toEqual(["a"]);
    });

    it("replaces the save that was due", () => {
      change("b");
      wait(900);
      saver.flush();
      change("c");
      wait(999);
      expect(written).toEqual(["b"]);
      wait(1);
      expect(written).toEqual(["b", "c"]);
    });
  });

  it("logs a failed write, and tries again at the next change", () => {
    writeError = new Error("Full");
    change("b");
    wait(1000);
    expect(errors).toEqual(["couldn't save the state: Error: Full"]);

    writeError = null;
    change("b");
    wait(1000);
    expect(written).toEqual(["b"]);
    expect(errors).toHaveLength(1);
  });
});
