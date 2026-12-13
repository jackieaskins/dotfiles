import { describe, expect, it } from "vitest";

import { defineConfig, grid, mainStack, space, stack } from "./helpers";
import {
  displayAlias,
  matchProfile,
  resolveDesktops,
  resolveScreen,
  resolveSpace,
} from "./profiles";

const config = defineConfig({
  gaps: { inner: 1 },
  defaultLayout: grid({ columns: 2 }),
  displays: {
    laptop: { uuid: "LAPTOP" },
    desk: { uuid: "DESK" },
    unused: { uuid: "UNUSED" },
  },
  profiles: [
    {
      name: "laptop-only",
      gaps: { inner: 2 },
      screens: {
        laptop: {
          spaces: [
            space(stack(), [{ app: "a" }]),
            space(mainStack(), [{ app: "b" }]),
          ],
        },
      },
    },
    {
      name: "both",
      gaps: { inner: 3 },
      screens: {
        laptop: { spaces: [space(grid())] },
        desk: {
          gaps: { inner: 4 },
          defaultLayout: stack(),
          spaces: [space(mainStack())],
        },
      },
    },
    {
      name: "both-again",
      screens: { desk: { spaces: [] }, laptop: { spaces: [] } },
    },
  ],
});
const [laptopOnly, both] = config.profiles;

describe("matchProfile", () => {
  it.each([
    ["one display", ["LAPTOP"], "laptop-only"],
    ["two displays", ["LAPTOP", "DESK"], "both"],
    ["displays in another order", ["DESK", "LAPTOP"], "both"],
  ])("matches %s", (_, uuids, name) => {
    expect(matchProfile(config, uuids)?.name).toBe(name);
  });

  it("uses the first of two profiles with the same displays", () => {
    const reversed = { ...config, profiles: config.profiles.toReversed() };
    expect(matchProfile(reversed, ["LAPTOP", "DESK"])?.name).toBe("both-again");
  });

  it.each([
    ["a display no profile has is connected", ["LAPTOP", "OTHER"]],
    ["a display that only has an alias is connected", ["LAPTOP", "UNUSED"]],
    ["one of a profile's displays isn't connected", ["DESK"]],
    ["no displays are connected", []],
  ])("matches nothing if %s", (_, uuids) => {
    expect(matchProfile(config, uuids)).toBeUndefined();
  });
});

describe("displayAlias", () => {
  it("finds a display's alias, even outside the matched profile", () => {
    expect(displayAlias(config, "DESK")).toBe("desk");
    expect(displayAlias(config, "UNUSED")).toBe("unused");
  });

  it("is undefined for a display without one", () => {
    expect(displayAlias(config, "OTHER")).toBeUndefined();
  });
});

describe("resolveScreen", () => {
  it("finds a display's config in the given profile", () => {
    const alone = resolveScreen(config, laptopOnly, "LAPTOP");
    expect(alone).toMatchObject({ alias: "laptop", settings: { gap: 2 } });
    expect(alone.screen).toBe(laptopOnly.screens.laptop);

    const docked = resolveScreen(config, both, "LAPTOP");
    expect(docked).toMatchObject({ alias: "laptop", settings: { gap: 3 } });
    expect(docked.screen).toBe(both.screens.laptop);
  });

  it("uses the screen's own settings", () => {
    expect(resolveScreen(config, both, "DESK")).toMatchObject({
      alias: "desk",
      settings: { gap: 4, defaultLayout: stack() },
    });
  });

  it.each([
    ["has an alias", "LAPTOP"],
    ["isn't in the config", "OTHER"],
  ])(
    "uses the global settings if no profile matched and the display %s",
    (_, uuid) => {
      const resolved = resolveScreen(config, undefined, uuid);
      expect(resolved.alias).toBeUndefined();
      expect(resolved.screen).toBeUndefined();
      expect(resolved.settings).toMatchObject({
        gap: 1,
        defaultLayout: grid({ columns: 2 }),
      });
    },
  );
});

describe("resolveSpace", () => {
  it("uses the layout at the desktop's index", () => {
    const screen = resolveScreen(config, laptopOnly, "LAPTOP");
    expect(resolveSpace(screen, 0)).toEqual(stack());
    expect(resolveSpace(screen, 1)).toEqual(mainStack());
  });

  it("uses the default layout past the end of the config's spaces", () => {
    const desk = resolveScreen(config, both, "DESK");
    expect(resolveSpace(desk, 1)).toEqual(stack());
  });

  it("uses the default layout on an unrecognized display", () => {
    const other = resolveScreen(config, undefined, "OTHER");
    expect(resolveSpace(other, 0)).toEqual(grid({ columns: 2 }));
  });
});

describe("resolveDesktops", () => {
  const screen = (uuid: string, ...refs: string[]) => ({
    uuid,
    name: uuid,
    frame: { x: 0, y: 0, w: 1, h: 1 },
    fullFrame: { x: 0, y: 0, w: 1, h: 1 },
    desktops: refs.map((ref, i) => ({ ref, number: i + 1 })),
    showing: null,
  });
  const apps = (claims?: { matcher: { app: string } }[]) =>
    claims?.map(({ matcher }) => matcher.app);

  it("finds each desktop's layout, settings and claims by position", () => {
    const { desktops } = resolveDesktops(config, [
      screen("LAPTOP", "x", "y", "z"),
    ]);
    expect(desktops.get("x")).toMatchObject({
      layout: stack(),
      settings: { gap: 2 },
    });
    expect(desktops.get("y")?.layout).toEqual(mainStack());
    expect(desktops.get("z")?.layout).toEqual(grid({ columns: 2 }));
    expect(
      ["x", "y", "z"].map((ref) => apps(desktops.get(ref)?.claims)),
    ).toEqual([["a"], ["b"], []]);
  });

  it("uses the profile for all the displays", () => {
    const { desktops } = resolveDesktops(config, [
      screen("DESK", "x"),
      screen("LAPTOP", "y"),
    ]);
    expect(desktops.get("x")?.settings.gap).toBe(4);
    expect(desktops.get("y")).toMatchObject({ layout: grid(), claims: [] });
  });

  it("uses the global settings if no profile matches", () => {
    const { desktops } = resolveDesktops(config, [
      screen("LAPTOP", "x"),
      screen("OTHER", "y"),
    ]);
    for (const ref of ["x", "y"]) {
      expect(desktops.get(ref)).toMatchObject({
        layout: grid({ columns: 2 }),
        settings: { gap: 1 },
        claims: [],
      });
    }
  });

  it("has the profile's claims, even for desktops that don't exist", () => {
    const { claims } = resolveDesktops(config, [screen("LAPTOP", "x")]);
    expect(apps(claims)).toEqual(["a", "b"]);
    expect(resolveDesktops(config, [screen("OTHER", "x")]).claims).toEqual([]);
  });
});
