import { describe, expect, it } from "vitest";

import { grid, mainStack, stack } from "./helpers";
import {
  DEFAULT_WINDOW_FILTER_APPS,
  resolveLayoutCycle,
  resolveSettings,
  resolveWindowFilter,
} from "./resolve";
import type { LayoutSettings, TwmConfig } from "./schema";

const padding = (size: number): LayoutSettings["padding"] => ({
  top: size,
  right: size,
  bottom: size,
  left: size,
});

const bare: TwmConfig = { displays: {}, profiles: [] };
const config: TwmConfig = {
  ...bare,
  gaps: { inner: 1 },
  padding: padding(1),
  stack: { peek: 1 },
  defaultLayout: grid(),
};
const profile = {
  name: "desk",
  screens: {},
  gaps: { inner: 2 },
  padding: padding(2),
  stack: { peek: 2 },
  defaultLayout: grid({ columns: 2 }),
};
const screen = {
  spaces: [],
  gaps: { inner: 3 },
  padding: padding(3),
  stack: { peek: 3 },
  defaultLayout: stack(),
};

describe("resolveSettings", () => {
  it("falls back to built-in defaults", () => {
    expect(resolveSettings(bare)).toEqual({
      gap: 14,
      peek: 20,
      minSize: 48,
      padding: padding(14),
      defaultLayout: mainStack(),
    });
  });

  it("uses the global settings over the defaults", () => {
    expect(resolveSettings(config)).toEqual({
      gap: 1,
      peek: 1,
      minSize: 48,
      padding: padding(1),
      defaultLayout: grid(),
    });
  });

  it("uses the profile's settings over the global ones", () => {
    expect(resolveSettings(config, profile)).toEqual({
      gap: 2,
      peek: 2,
      minSize: 48,
      padding: padding(2),
      defaultLayout: grid({ columns: 2 }),
    });
  });

  it("uses the screen's settings over the profile's", () => {
    expect(resolveSettings(config, profile, screen)).toEqual({
      gap: 3,
      peek: 3,
      minSize: 48,
      padding: padding(3),
      defaultLayout: stack(),
    });
  });

  it("resolves each setting by itself, and keeps a 0", () => {
    const settings = resolveSettings(
      config,
      { name: "desk", screens: {}, stack: { peek: 2 } },
      { spaces: [], gaps: { inner: 0 } },
    );
    expect(settings).toMatchObject({ gap: 0, peek: 2, padding: padding(1) });
  });
});

describe("resolveLayoutCycle", () => {
  it("uses the config's cycle, or every layout by default", () => {
    expect(resolveLayoutCycle(bare)).toEqual(["main-stack", "grid", "stack"]);
    expect(resolveLayoutCycle({ ...bare, layoutCycle: ["grid"] })).toEqual([
      "grid",
    ]);
  });
});

describe("resolveWindowFilter", () => {
  it("uses the built-in app rules and allows other apps by default", () => {
    expect(resolveWindowFilter(bare)).toEqual({
      default: {},
      apps: DEFAULT_WINDOW_FILTER_APPS,
    });
  });

  it("adds the config's rules to the built-in ones", () => {
    const filter = resolveWindowFilter({
      ...bare,
      windowFilter: {
        default: false,
        override: { visible: true },
        apps: { Discord: { rejectTitles: "Updater" } },
      },
    });
    expect(filter).toEqual({
      default: false,
      override: { visible: true },
      apps: {
        ...DEFAULT_WINDOW_FILTER_APPS,
        Discord: { rejectTitles: "Updater" },
      },
    });
  });

  it("lets the config replace a built-in app rule", () => {
    const filter = resolveWindowFilter({
      ...bare,
      windowFilter: { apps: { "com.apple.systempreferences": {} } },
    });
    expect(filter.apps?.["com.apple.systempreferences"]).toEqual({});
  });
});
