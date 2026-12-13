import { describe, expect, it } from "vitest";

import { defineConfig, space, stack } from "../config/helpers";
import { buildClaims, findClaim, isFloatByDefault } from "./claims";
import type { WindowInfo } from "./match";

const config = defineConfig({
  floatByDefault: [{ app: "finder", title: /^Copy/ }, { app: "console" }],
  displays: { big: { uuid: "1" }, small: { uuid: "2" } },
  profiles: [
    {
      name: "desk",
      screens: {
        big: {
          spaces: [
            space(stack(), [
              { app: "chrome", title: /localhost/ },
              { app: "code" },
            ]),
            space(stack()),
          ],
        },
        small: {
          spaces: [
            space(stack(), [{ app: "mail" }]),
            space(stack(), [{ app: "chrome" }]),
          ],
        },
      },
    },
    {
      name: "laptop",
      screens: {
        small: { spaces: [space(stack(), [{ app: "music" }])] },
      },
    },
  ],
});

const info = (bundleID: string, title = ""): WindowInfo => ({
  bundleID,
  appName: "",
  title,
});

describe("buildClaims", () => {
  it("numbers every claim in config order", () => {
    expect(buildClaims(config).map((claim) => claim.id)).toEqual([
      "desk/big/0/0",
      "desk/big/0/1",
      "desk/small/0/0",
      "desk/small/1/0",
      "laptop/small/0/0",
    ]);
  });

  it("records where each claim is", () => {
    expect(buildClaims(config)[1]).toEqual({
      id: "desk/big/0/1",
      matcher: { app: "code" },
      profile: "desk",
      screen: "big",
      space: 0,
      rank: 1,
    });
  });
});

describe("findClaim", () => {
  const find = (win: WindowInfo): string | undefined =>
    findClaim(buildClaims(config), win)?.id;

  it("returns the first claim that matches, across spaces", () => {
    expect(find(info("chrome", "localhost"))).toBe("desk/big/0/0");
    expect(find(info("chrome", "News"))).toBe("desk/small/1/0");
    expect(find(info("other"))).toBeUndefined();
  });
});

describe("isFloatByDefault", () => {
  it("is true when any matcher matches", () => {
    expect(isFloatByDefault(config, info("console"))).toBe(true);
    expect(isFloatByDefault(config, info("finder", "Documents"))).toBe(false);
    expect(isFloatByDefault(config, info("finder", "Copying"))).toBe(true);
    expect(isFloatByDefault(config, info("code"))).toBe(false);
  });

  it("is false when the config has no matchers", () => {
    const empty = defineConfig({ displays: {}, profiles: [] });
    expect(isFloatByDefault(empty, info("console"))).toBe(false);
  });
});
