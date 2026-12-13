import { describe, expect, it } from "vitest";

import { HYPER, MEH } from "../../constants";
import { fingerprint } from "./fingerprint";
import { fromJson } from "./from-json";
import { defineConfig, grid, mainStack, space, stack } from "./helpers";
import type { TwmJson } from "./json";
import type { TwmConfig } from "./schema";

const config = (value: unknown): TwmConfig => {
  const result = fromJson(value);
  if ("errors" in result) throw new Error(result.errors.join("\n"));
  return result.config;
};

const errors = (value: unknown): string[] => {
  const result = fromJson(value);
  return "errors" in result ? result.errors : [];
};

/** The least config there is, with `extra` added at the top level. */
const minimal = (extra: object): unknown => ({
  displays: {},
  profiles: [],
  ...extra,
});

/** A config with one space, `entry`, on the laptop. */
const withSpace = (entry: unknown): unknown => ({
  displays: { laptop: { uuid: "LAPTOP" } },
  profiles: [{ name: "p", screens: { laptop: { spaces: [entry] } } }],
});

/** The first space's layout, from `withSpace`. */
const layoutOf = (layout: unknown) =>
  config(withSpace({ layout })).profiles[0].screens.laptop?.spaces[0].layout;

// The same config, written in JSON and with the helpers.
const json: TwmJson = {
  $schema: "./twm.schema.json",
  backend: "virtual",
  switchDesktopMods: ["ctrl", "alt", "cmd"],
  layoutCycle: ["grid", "stack"],
  keybinds: {
    "focus-left": { mods: ["meh"], key: "a" },
    "go-to-space-1": false,
  },
  windowFilter: {
    default: { visible: true },
    apps: {
      "com.hnc.Discord": { rejectTitles: "Discord Updater" },
      Safari: false,
      Finder: { allowTitles: [{ regex: "^Info", flags: "i" }, "Exact"] },
    },
  },
  windows: {
    firefox: { app: "org.mozilla.firefox" },
    terminals: [{ app: "net.kovidgoyal.kitty", title: "kitty" }],
    float: { app: "f", title: { regex: "x" } },
  },
  floatByDefault: ["float"],
  gaps: { inner: 8 },
  padding: { top: 1, right: 2, bottom: 3, left: 4 },
  stack: { peek: 20 },
  defaultLayout: "grid",
  displays: {
    laptop: { uuid: "LAPTOP" },
    desk: { uuid: "DESK" },
  },
  profiles: [
    {
      name: "alone",
      gaps: { inner: 4 },
      screens: {
        laptop: {
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          defaultLayout: { layout: "main-stack", ratio: 0.6 },
          spaces: [
            { layout: { layout: "stack", orientation: "vertical" } },
            {
              layout: "main-stack",
              windows: ["firefox", "terminals"],
            },
            {
              layout: { layout: "grid", columns: 2 },
              windows: [
                { app: "a", title: { regex: "local\\/host", flags: "is" } },
              ],
            },
          ],
        },
      },
    },
    {
      name: "docked",
      screens: {
        desk: { spaces: [{ layout: "stack", windows: [] }] },
        laptop: { spaces: [] },
      },
    },
  ],
};

const typescript = defineConfig({
  backend: "virtual",
  switchDesktopMods: ["ctrl", "alt", "cmd"],
  layoutCycle: ["grid", "stack"],
  keybinds: {
    "focus-left": { mods: MEH, key: "a" },
    "go-to-space-1": false,
  },
  windowFilter: {
    default: { visible: true },
    apps: {
      "com.hnc.Discord": { rejectTitles: "Discord Updater" },
      Safari: false,
      Finder: { allowTitles: [/^Info/i, "Exact"] },
    },
  },
  floatByDefault: [{ app: "f", title: /x/ }],
  gaps: { inner: 8 },
  padding: { top: 1, right: 2, bottom: 3, left: 4 },
  stack: { peek: 20 },
  defaultLayout: grid(),
  displays: {
    laptop: { uuid: "LAPTOP" },
    desk: { uuid: "DESK" },
  },
  profiles: [
    {
      name: "alone",
      gaps: { inner: 4 },
      screens: {
        laptop: {
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          defaultLayout: mainStack({ ratio: 0.6 }),
          spaces: [
            space(stack({ orientation: "vertical" })),
            space(mainStack(), [
              { app: "org.mozilla.firefox" },
              { app: "net.kovidgoyal.kitty", title: "kitty" },
            ]),
            space(grid({ columns: 2 }), [{ app: "a", title: /local\/host/is }]),
          ],
        },
      },
    },
    {
      name: "docked",
      screens: {
        desk: { spaces: [space(stack())] },
        laptop: { spaces: [] },
      },
    },
  ],
});

describe("fromJson", () => {
  it("converts a complete config to what the helpers build", () => {
    expect(config(json)).toEqual(typescript);
  });

  it("converts the least config there is", () => {
    expect(config(minimal({}))).toEqual({ displays: {}, profiles: [] });
  });

  it("gives the same fingerprint as the config written in TypeScript", () => {
    for (const displays of ["LAPTOP", "DESK,LAPTOP", "OTHER"]) {
      expect(fingerprint(config(json), displays)).toBe(
        fingerprint(typescript, displays),
      );
    }
  });

  it("keeps screens in the order they're written", () => {
    const docked = config(json).profiles[1].screens;
    expect(Object.keys(docked)).toEqual(["desk", "laptop"]);
  });

  describe("layouts", () => {
    it("builds each layout from its name, with the defaults", () => {
      expect(layoutOf("stack")).toEqual(stack());
      expect(layoutOf("grid")).toEqual(grid());
      expect(layoutOf("main-stack")).toEqual(mainStack());
    });

    it("builds each layout with no params", () => {
      expect(layoutOf({ layout: "stack" })).toEqual(stack());
      expect(layoutOf({ layout: "grid" })).toEqual(grid());
      expect(layoutOf({ layout: "main-stack" })).toEqual(mainStack());
    });

    it("fills in the params left out", () => {
      expect(layoutOf({ layout: "main-stack", mainCount: 2 })).toEqual(
        mainStack({ mainCount: 2 }),
      );
      expect(
        layoutOf({ layout: "main-stack", orientation: "vertical", ratio: 0.3 }),
      ).toEqual(mainStack({ orientation: "vertical", ratio: 0.3 }));
    });

    it("builds each layout with all its params", () => {
      expect(layoutOf({ layout: "stack", orientation: "vertical" })).toEqual(
        stack({ orientation: "vertical" }),
      );
      expect(layoutOf({ layout: "grid", columns: 3 })).toEqual(
        grid({ columns: 3 }),
      );
      const params = {
        orientation: "vertical",
        mainPosition: "end",
        ratio: 0.7,
        mainCount: 2,
      } as const;
      expect(layoutOf({ layout: "main-stack", ...params })).toEqual(
        mainStack(params),
      );
    });

    it("rejects a param the layout doesn't take", () => {
      expect(
        errors(withSpace({ layout: { layout: "grid", ratio: 0.5 } })),
      ).toEqual([
        "profiles[0].screens.laptop.spaces[0].layout.ratio: grid has no such param",
      ]);
    });

    it("rejects an unknown layout, by name or in an object", () => {
      const message =
        'must be "stack", "grid" or "main-stack", not "main-stak"';
      expect(errors(withSpace({ layout: "main-stak" }))).toEqual([
        `profiles[0].screens.laptop.spaces[0].layout: ${message}`,
      ]);
      expect(errors(withSpace({ layout: { layout: "main-stak" } }))).toEqual([
        `profiles[0].screens.laptop.spaces[0].layout.layout: ${message}`,
      ]);
    });

    it("needs a layout object to name its layout", () => {
      expect(errors(withSpace({ layout: { ratio: 0.5 } }))).toEqual([
        "profiles[0].screens.laptop.spaces[0].layout.layout: is required",
      ]);
    });

    it("checks the ranges the engine assumes", () => {
      const path = "profiles[0].screens.laptop.spaces[0].layout";
      expect(
        errors(
          withSpace({
            layout: { layout: "main-stack", ratio: 1.5, mainCount: 0 },
          }),
        ),
      ).toEqual([
        `${path}.ratio: must be a number between 0 and 1, not 1.5`,
        `${path}.mainCount: must be a whole number of at least 1, not 0`,
      ]);
      expect(
        errors(withSpace({ layout: { layout: "grid", columns: 1.5 } })),
      ).toEqual([
        `${path}.columns: must be a whole number of at least 1, not 1.5`,
      ]);
      expect(
        errors(minimal({ gaps: { inner: -1 }, stack: { peek: -2 } })),
      ).toEqual([
        "gaps.inner: must be a number of at least 0, not -1",
        "stack.peek: must be a number of at least 0, not -2",
      ]);
    });
  });

  describe("titles", () => {
    const titleOf = (title: unknown) =>
      config(withSpace({ layout: "grid", windows: [{ app: "a", title }] }))
        .profiles[0].screens.laptop?.spaces[0].windows[0].title;

    it("keeps a string title, for an exact match", () => {
      expect(titleOf("x")).toBe("x");
    });

    it("turns { regex, flags } into a RegExp", () => {
      expect(titleOf({ regex: "^a.b$" })).toEqual(/^a.b$/);
      expect(titleOf({ regex: "a", flags: "imsu" })).toEqual(/a/imsu);
    });

    it("turns RegExp titles in the window filter into RegExps", () => {
      const { windowFilter } = config(
        minimal({
          windowFilter: {
            override: { rejectTitles: { regex: "^$" } },
            apps: { a: { allowTitles: { regex: "b", flags: "i" } } },
          },
        }),
      );
      expect(windowFilter).toEqual({
        override: { rejectTitles: /^$/ },
        apps: { a: { allowTitles: /b/i } },
      });
    });

    it("rejects a pattern that doesn't compile", () => {
      const [error] = errors(
        minimal({ floatByDefault: [{ app: "a", title: { regex: "(" } }] }),
      );
      expect(error).toMatch(
        /^floatByDefault\[0\]\.title: isn't a valid regular expression: /,
      );
    });

    it("rejects flags that make test() stateful, or don't exist", () => {
      for (const flags of ["g", "iy", "x"]) {
        expect(
          errors(
            minimal({
              floatByDefault: [{ app: "a", title: { regex: "a", flags } }],
            }),
          ),
        ).toEqual([
          `floatByDefault[0].title.flags: may only have the flags i, m, s and u, not ${JSON.stringify(flags)}`,
        ]);
      }
    });
  });

  describe("modifiers", () => {
    const modsOf = (mods: unknown) =>
      config(minimal({ keybinds: { promote: { mods, key: "a" } } })).keybinds
        ?.promote;

    it('expands "meh" and "hyper"', () => {
      expect(modsOf(["meh"])).toEqual({ mods: MEH, key: "a" });
      expect(modsOf(["hyper"])).toEqual({ mods: HYPER, key: "a" });
    });

    it("mixes shorthands with other names, dropping repeats", () => {
      expect(modsOf(["hyper", "cmd"])).toEqual({ mods: HYPER, key: "a" });
      expect(modsOf(["cmd", "meh"])).toEqual({
        mods: ["cmd", ...MEH],
        key: "a",
      });
    });

    it("expands them in switchDesktopMods too", () => {
      expect(
        config(minimal({ switchDesktopMods: ["meh"] })).switchDesktopMods,
      ).toEqual(MEH);
    });

    it("rejects a name hs.hotkey doesn't take", () => {
      expect(errors(minimal({ switchDesktopMods: ["super"] }))).toEqual([
        'switchDesktopMods[0]: must be "meh", "hyper" or a modifier, such as "cmd", not "super"',
      ]);
    });
  });

  describe("errors", () => {
    it("rejects something that isn't an object", () => {
      expect(errors([])).toEqual([
        "(top level): must be an object, not a list",
      ]);
    });

    it("needs displays and profiles", () => {
      expect(errors({})).toEqual([
        "displays: is required",
        "profiles: is required",
      ]);
    });

    it("rejects unknown keys, and allows $schema", () => {
      expect(errors(minimal({ $schema: "x", colour: "red" }))).toEqual([
        "colour: unknown key",
      ]);
      expect(errors(withSpace({ layout: "grid", colour: "red" }))).toEqual([
        "profiles[0].screens.laptop.spaces[0].colour: unknown key",
      ]);
    });

    it("rejects the wrong types", () => {
      expect(
        errors(
          minimal({
            backend: 1,
            layoutCycle: "grid",
            padding: { top: "1", right: 0, bottom: 0, left: 0 },
            windowFilter: { default: { visible: "yes" } },
          }),
        ),
      ).toEqual([
        "padding.top: must be a number of at least 0, not a string",
        'backend: must be "auto", "native" or "virtual", not a number',
        "layoutCycle: must be a list, not a string",
        "windowFilter.default.visible: must be true or false, not a string",
      ]);
    });

    it("rejects a value that isn't one of its names", () => {
      expect(
        errors(
          minimal({
            backend: "nativ",
            layoutCycle: ["grid", "column"],
            defaultLayout: { layout: "stack", orientation: "diagonal" },
          }),
        ),
      ).toEqual([
        'defaultLayout.orientation: must be "horizontal" or "vertical", not "diagonal"',
        'backend: must be "auto", "native" or "virtual", not "nativ"',
        'layoutCycle[1]: must be "stack", "grid" or "main-stack", not "column"',
      ]);
    });

    it("rejects a missing required key", () => {
      expect(
        errors({
          displays: { laptop: {} },
          profiles: [{ screens: {} }],
        }),
      ).toEqual([
        "displays.laptop.uuid: is required",
        "profiles[0].name: is required",
      ]);
    });

    it("rejects two profiles with the same name", () => {
      expect(
        errors(
          minimal({
            profiles: [
              { name: "desk", screens: {} },
              { name: "laptop", screens: {} },
              { name: "desk", screens: {} },
            ],
          }),
        ),
      ).toEqual(['profiles[2].name: "desk" is also profiles[0].name']);
    });

    it("rejects an unknown command, and a keybind with no key", () => {
      expect(
        errors(
          minimal({ keybinds: { "focus-west": false, promote: { mods: [] } } }),
        ),
      ).toEqual([
        "keybinds.focus-west: isn't a command",
        "keybinds.promote.key: is required",
      ]);
    });

    it("rejects true as a window filter rule", () => {
      expect(errors(minimal({ windowFilter: { apps: { a: true } } }))).toEqual([
        "windowFilter.apps.a: true means visible windows only, so minimizing a window would unmanage it; use {} for all windows",
      ]);
    });

    it("quotes keys in a path that aren't names", () => {
      expect(
        errors(
          minimal({ windowFilter: { apps: { "com.a.B": { focus: true } } } }),
        ),
      ).toEqual(['windowFilter.apps["com.a.B"].focus: unknown key']);
    });

    it("reports every error at once", () => {
      expect(
        errors({
          backend: "x",
          displays: { laptop: { uuid: 1 } },
          profiles: [
            {
              name: "p",
              screens: {
                laptop: {
                  spaces: [{ layout: "grid", windows: [{ title: "t" }] }, {}],
                },
              },
            },
          ],
        }),
      ).toEqual([
        "displays.laptop.uuid: must be a string, not a number",
        "profiles[0].screens.laptop.spaces[0].windows[0].app: is required",
        "profiles[0].screens.laptop.spaces[1].layout: is required",
        'backend: must be "auto", "native" or "virtual", not "x"',
      ]);
    });
  });

  describe("window aliases", () => {
    const firefox = { app: "org.mozilla.firefox" };
    const kitty = { app: "net.kovidgoyal.kitty" };
    const messages = { app: "com.apple.MobileSMS" };
    const whatsapp = { app: "net.whatsapp.WhatsApp", title: { regex: "^W" } };
    const windows = {
      firefox,
      kitty,
      chat: [{ ...whatsapp }, "messages"],
      messages,
    };

    /** The first space's claims' matchers, with `windows` as aliases. */
    const claimed = (refs: unknown[], aliases: object = windows) => {
      const converted = config({
        ...(withSpace({ layout: "grid", windows: refs }) as object),
        windows: aliases,
      });
      return converted.profiles[0].screens.laptop?.spaces[0].windows;
    };

    it("puts an alias's matcher in its place", () => {
      expect(claimed(["firefox"])).toEqual([firefox]);
    });

    it("puts an alias's list of matchers in its place, in order", () => {
      expect(claimed(["chat"])).toEqual([
        { ...whatsapp, title: /^W/ },
        messages,
      ]);
    });

    it("expands a list that includes another list", () => {
      expect(
        claimed(["all"], {
          ...windows,
          apps: ["firefox", "chat"],
          all: ["apps", "kitty"],
        }),
      ).toEqual([firefox, { ...whatsapp, title: /^W/ }, messages, kitty]);
    });

    it("mixes inline matchers with aliases, keeping repeats", () => {
      expect(
        claimed([{ app: "x" }, "firefox", { app: "y" }, "firefox"]),
      ).toEqual([{ app: "x" }, firefox, { app: "y" }, firefox]);
    });

    it("expands aliases in floatByDefault", () => {
      expect(
        config(minimal({ windows, floatByDefault: ["kitty", { app: "z" }] }))
          .floatByDefault,
      ).toEqual([kitty, { app: "z" }]);
    });

    it("rejects an unknown alias, where it's used", () => {
      expect(
        errors({
          ...(withSpace({
            layout: "grid",
            windows: ["firefox", "chta"],
          }) as object),
          windows: { firefox, chat: [messages] },
          floatByDefault: ["kity"],
        }),
      ).toEqual([
        'profiles[0].screens.laptop.spaces[0].windows[1]: "chta" isn\'t a window alias: windows has "firefox" and "chat"',
        'floatByDefault[0]: "kity" isn\'t a window alias: windows has "firefox" and "chat"',
      ]);
      expect(errors(minimal({ floatByDefault: ["kitty"] }))).toEqual([
        'floatByDefault[0]: "kitty" isn\'t a window alias: windows has none',
      ]);
    });

    it("rejects an unknown alias in another alias's list", () => {
      expect(errors(minimal({ windows: { chat: ["whatsap"] } }))).toEqual([
        'windows.chat[0]: "whatsap" isn\'t a window alias: windows has "chat"',
      ]);
    });

    it("rejects a cycle once, naming the aliases in it", () => {
      expect(
        errors(
          minimal({
            windows: { a: ["b"], b: [firefox, "c"], c: ["a"], d: ["c"] },
            floatByDefault: ["a", "d"],
          }),
        ),
      ).toEqual([
        'windows.a: window aliases in a cycle: "a" → "b" → "c" → "a"',
      ]);
      expect(errors(minimal({ windows: { self: ["self"] } }))).toEqual([
        'windows.self: window aliases in a cycle: "self" → "self"',
      ]);
    });

    it("checks an alias that's never used", () => {
      expect(
        errors(
          minimal({
            windows: {
              unused: { app: "a", title: { regex: "(" } },
              bad: "x",
              what: [1],
            },
          }),
        ),
      ).toEqual([
        expect.stringMatching(
          /^windows\.unused\.title: isn't a valid regular expression/,
        ),
        "windows.bad: must be a matcher or a list of matchers and window aliases, not a string",
        "windows.what[0]: must be a window alias or a matcher, not a number",
      ]);
    });

    it("reports a mistake in an alias once, however often it's used", () => {
      expect(
        errors({
          ...(withSpace({ layout: "grid", windows: ["bad", "bad"] }) as object),
          windows: { bad: { title: "t" } },
          floatByDefault: ["bad"],
        }),
      ).toEqual(["windows.bad.app: is required"]);
    });

    it("rejects windows that isn't an object, without more errors", () => {
      expect(errors(minimal({ windows: [], floatByDefault: ["a"] }))).toEqual([
        "windows: must be an object, not a list",
      ]);
    });

    it("keeps the fingerprint when an alias is renamed", () => {
      const withAlias = (name: string, app: string) =>
        config({
          ...(withSpace({ layout: "grid", windows: [name] }) as object),
          windows: { [name]: { app } },
          floatByDefault: [name],
        });
      const before = fingerprint(withAlias("browser", "firefox"), "LAPTOP");
      expect(fingerprint(withAlias("web", "firefox"), "LAPTOP")).toBe(before);
      expect(fingerprint(withAlias("browser", "safari"), "LAPTOP")).not.toBe(
        before,
      );
    });
  });

  describe("display aliases", () => {
    it("rejects a screen that isn't in displays", () => {
      expect(
        errors({
          displays: { laptop: { uuid: "L" }, iPad: { uuid: "I" } },
          profiles: [{ name: "p", screens: { laptp: { spaces: [] } } }],
        }),
      ).toEqual([
        'profiles[0].screens.laptp: isn\'t a display alias: displays has "laptop" and "iPad"',
      ]);
    });

    it("rejects two aliases for the same display", () => {
      expect(
        errors({
          displays: {
            laptop: { uuid: "LAPTOP" },
            desk: { uuid: "DESK" },
            builtIn: { uuid: "LAPTOP" },
          },
          profiles: [],
        }),
      ).toEqual([
        'displays.builtIn.uuid: "LAPTOP" is also displays.laptop.uuid',
      ]);
    });

    it("says so when displays is empty", () => {
      expect(
        errors(
          minimal({
            profiles: [{ name: "p", screens: { a: { spaces: [] } } }],
          }),
        ),
      ).toEqual([
        "profiles[0].screens.a: isn't a display alias: displays is empty",
      ]);
    });

    it("doesn't let __proto__ or constructor do anything odd", () => {
      const parsed = JSON.parse(
        '{ "displays": { "__proto__": { "uuid": "A" }, "constructor": { "uuid": "B" } }, "profiles": [{ "name": "p", "screens": { "__proto__": { "spaces": [] } } }], "windowFilter": { "apps": { "constructor": false } } }',
      ) as unknown;
      const converted = config(parsed);
      expect(Object.keys(converted.displays)).toEqual([
        "__proto__",
        "constructor",
      ]);
      expect(Object.keys(converted.profiles[0].screens)).toEqual(["__proto__"]);
      expect(converted.windowFilter?.apps).toEqual(
        JSON.parse('{ "constructor": false }'),
      );
      expect(
        errors(
          JSON.parse(
            '{ "displays": {}, "profiles": [{ "name": "p", "screens": { "constructor": { "spaces": [] }, "__proto__": { "spaces": [] } } }] }',
          ),
        ),
      ).toEqual([
        "profiles[0].screens.constructor: isn't a display alias: displays is empty",
        "profiles[0].screens.__proto__: isn't a display alias: displays is empty",
      ]);
    });
  });
});
