import { describe, expect, it } from "vitest";

import { shutDown, type ShutdownReason } from "./shutdown";

/** What shutting down for `reason` does, in order. */
function calls(reason: ShutdownReason, withParking = true): string[] {
  const done: string[] = [];
  shutDown(reason, {
    saver: { flush: () => done.push("save") },
    ...(withParking && {
      parking: {
        restoreAll: () => done.push("restore"),
        isParkedByMinimizing: () => false,
        recover: () => undefined,
      },
    }),
  });
  return done;
}

describe("shutDown", () => {
  it("saves, then shows every parked window, on quitting", () => {
    expect(calls("quit")).toEqual(["save", "restore"]);
  });

  it("only saves on a reload, leaving windows parked", () => {
    expect(calls("reload")).toEqual(["save"]);
  });

  it("only saves on the native backend", () => {
    expect(calls("quit", false)).toEqual(["save"]);
  });

  it("does nothing before the TWM has started", () => {
    expect(() => {
      shutDown("quit", {});
    }).not.toThrow();
  });
});
