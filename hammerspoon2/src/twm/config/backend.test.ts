import { describe, expect, it } from "vitest";

import { resolveBackend, virtualScreens } from "./backend";
import { defineConfig, grid, space } from "./helpers";
import type { BackendConfig } from "./schema";

const configWith = (backend?: BackendConfig) =>
  defineConfig({ backend, displays: {}, profiles: [] });

const SEPARATE = { spacesAvailable: true, separateSpaces: true };
const SHARED = { spacesAvailable: true, separateSpaces: false };
const NONE = { spacesAvailable: false, separateSpaces: false };

describe("resolveBackend", () => {
  it.each([
    [undefined, SEPARATE, "native"],
    [undefined, SHARED, "virtual"],
    [undefined, NONE, "virtual"],
    ["auto", SEPARATE, "native"],
    ["auto", SHARED, "virtual"],
    ["auto", NONE, "virtual"],
    ["virtual", SEPARATE, "virtual"],
    ["virtual", SHARED, "virtual"],
    ["virtual", NONE, "virtual"],
    ["native", SEPARATE, "native"],
  ] as const)("picks %s with %o: %s", (backend, support, kind) => {
    expect(resolveBackend(configWith(backend), support)).toEqual({ kind });
  });

  it("refuses a forced native backend without Spaces", () => {
    expect(resolveBackend(configWith("native"), NONE)).toEqual({
      error: "Spaces aren't available",
    });
  });

  it("refuses a forced native backend without separate Spaces", () => {
    expect(resolveBackend(configWith("native"), SHARED)).toEqual({
      error: expect.stringContaining(
        '"Displays have separate Spaces"',
      ) as string,
    });
  });
});

const spaces = (count: number) =>
  Array.from({ length: count }, () => space(grid()));

const config = defineConfig({
  displays: {
    laptop: { uuid: "LAPTOP" },
    desk: { uuid: "DESK" },
    side: { uuid: "SIDE" },
  },
  profiles: [
    {
      name: "all",
      screens: {
        desk: { spaces: spaces(3) },
        laptop: { spaces: spaces(2) },
        side: { spaces: [] },
      },
    },
  ],
});

describe("virtualScreens", () => {
  it("orders a profile's displays as listed, with as many spaces as each lists, and at least one", () => {
    expect(virtualScreens(config, ["LAPTOP", "SIDE", "DESK"])).toEqual([
      { uuid: "DESK", spaces: 3 },
      { uuid: "LAPTOP", spaces: 2 },
      { uuid: "SIDE", spaces: 1 },
    ]);
  });

  it("keeps the given order, with one space each, if no profile matches", () => {
    expect(virtualScreens(config, ["SIDE", "LAPTOP"])).toEqual([
      { uuid: "SIDE", spaces: 1 },
      { uuid: "LAPTOP", spaces: 1 },
    ]);
  });
});
