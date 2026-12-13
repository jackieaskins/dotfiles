import { describe, expect, it } from "vitest";

import { fingerprint } from "./fingerprint";
import { grid, mainStack, space, stack } from "./helpers";
import type { ScreenConfig, TwmConfig, WindowMatcher } from "./schema";

const ALONE = "LAPTOP";
const DOCKED = "DESK,LAPTOP";
const NO_PROFILE = "LAPTOP,OTHER";
const SETS = [ALONE, DOCKED, NO_PROFILE];

/** The laptop's config when it's the only display. */
const laptop: ScreenConfig = {
  spaces: [
    space(stack(), [{ app: "a" }, { app: "b", title: /x/ }]),
    space(mainStack()),
  ],
};

const config: TwmConfig = {
  floatByDefault: [{ app: "f", title: /x/ }],
  windowFilter: { apps: { g: { rejectTitles: /x/ } } },
  displays: { laptop: { uuid: "LAPTOP" }, desk: { uuid: "DESK" } },
  profiles: [
    { name: "alone", screens: { laptop } },
    {
      name: "docked",
      screens: {
        laptop: { spaces: [space(grid())] },
        desk: { spaces: [space(stack(), [{ app: "a" }])] },
      },
    },
  ],
};
const [alone, docked] = config.profiles;

/** The sets of displays that `changed` would rebuild. */
const rebuilt = (changed: TwmConfig) =>
  SETS.filter((set) => fingerprint(changed, set) !== fingerprint(config, set));

const withLaptop = (screen: Partial<ScreenConfig>): TwmConfig => ({
  ...config,
  profiles: [
    { ...alone, screens: { laptop: { ...laptop, ...screen } } },
    docked,
  ],
});

/** Changes the claims of the laptop's first space. */
const withClaims = (...matchers: WindowMatcher[]) =>
  withLaptop({
    spaces: [space(stack(), matchers), laptop.spaces[1]],
  });

describe("fingerprint", () => {
  it("is the same for a config that's written the same", () => {
    expect(rebuilt(withClaims({ app: "a" }, { app: "b", title: /x/ }))).toEqual(
      [],
    );
  });

  it.each<[string, TwmConfig]>([
    [
      "a space's layout",
      withLaptop({ spaces: [laptop.spaces[0], space(grid())] }),
    ],
    [
      "a layout's params",
      withLaptop({
        spaces: [laptop.spaces[0], space(mainStack({ ratio: 0.6 }))],
      }),
    ],
    ["the number of spaces", withLaptop({ spaces: [laptop.spaces[0]] })],
    ["the order of spaces", withLaptop({ spaces: laptop.spaces.toReversed() })],
    [
      "a new claim",
      withClaims({ app: "a" }, { app: "b", title: /x/ }, { app: "c" }),
    ],
    ["the order of claims", withClaims({ app: "b", title: /x/ }, { app: "a" })],
    ["a claim's title", withClaims({ app: "a" }, { app: "b", title: /y/ })],
    ["its flags", withClaims({ app: "a" }, { app: "b", title: /x/i })],
    [
      "a RegExp title becoming a string",
      withClaims({ app: "a" }, { app: "b", title: "/x/" }),
    ],
    ["a screen's default layout", withLaptop({ defaultLayout: grid() })],
    [
      "a profile's default layout",
      { ...config, profiles: [{ ...alone, defaultLayout: grid() }, docked] },
    ],
    [
      "a profile's name",
      { ...config, profiles: [{ ...alone, name: "other" }, docked] },
    ],
  ])("changes with %s, only for that profile's displays", (_, changed) => {
    expect(rebuilt(changed)).toEqual([ALONE]);
  });

  it("changes with a display's alias, for every profile that uses it", () => {
    const changed: TwmConfig = {
      ...config,
      displays: { laptop: { uuid: "LAPTOP" }, monitor: { uuid: "DESK" } },
      profiles: [
        alone,
        {
          ...docked,
          screens: {
            laptop: docked.screens.laptop,
            monitor: docked.screens.desk,
          },
        },
      ],
    };
    expect(rebuilt(changed)).toEqual([DOCKED]);
  });

  it("changes when a set gets a profile, or loses it", () => {
    expect(rebuilt({ ...config, profiles: [alone] })).toEqual([DOCKED]);
    const added = {
      name: "added",
      screens: { laptop, other: { spaces: [] } },
    };
    expect(
      rebuilt({
        ...config,
        displays: { ...config.displays, other: { uuid: "OTHER" } },
        profiles: [...config.profiles, added],
      }),
    ).toEqual([NO_PROFILE]);
  });

  it.each<[string, Partial<TwmConfig>]>([
    ["default layout", { defaultLayout: grid() }],
    ["floatByDefault", { floatByDefault: [] }],
    ["title in floatByDefault", { floatByDefault: [{ app: "f", title: /y/ }] }],
    ["windowFilter", { windowFilter: { apps: { g: false } } }],
    [
      "title in windowFilter",
      { windowFilter: { apps: { g: { rejectTitles: /y/ } } } },
    ],
  ])("changes with the global %s, for every set", (_, change) => {
    expect(rebuilt({ ...config, ...change })).toEqual(SETS);
  });

  it("stays the same when settings that aren't in the state change", () => {
    const settings = {
      gaps: { inner: 9 },
      padding: { top: 9, right: 9, bottom: 9, left: 9 },
      stack: { peek: 9 },
    };
    expect(rebuilt({ ...config, ...settings })).toEqual([]);
    expect(rebuilt(withLaptop(settings))).toEqual([]);
    expect(
      rebuilt({
        ...config,
        layoutCycle: ["grid"],
        keybinds: { promote: false },
        profiles: [{ ...alone, ...settings }, docked],
      }),
    ).toEqual([]);
  });
});
