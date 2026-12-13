// Resolves settings that can be set at several levels of the config.

import { MIN_SIZE } from "../engine/geometry";
import type { LayoutSettings as EngineSettings } from "../engine/layouts/layout";
import { mainStack } from "./helpers";
import type {
  LayoutConfig,
  LayoutKind,
  LayoutSettings,
  Padding,
  ProfileConfig,
  ScreenConfig,
  TwmConfig,
  WindowFilterRule,
  WindowFilterRules,
} from "./schema";

/**
 * Apps whose windows are never managed unless the config gives them a rule of
 * its own: system windows you don't see, such as the one behind notifications,
 * and ones that shouldn't be tiled.
 */
export const DEFAULT_WINDOW_FILTER_APPS: Readonly<
  Record<string, WindowFilterRule>
> = {
  "com.apple.MenuBarAgent": false,
  "com.apple.notificationcenterui": false,
  "com.apple.systempreferences": false,
  "com.vorssaint.utils": false,
  "net.tenshu.Hammerspoon-2": false,
};

/** A screen's settings. The engine takes these as its layout settings. */
export interface ResolvedSettings extends EngineSettings {
  padding: Padding;
  /** Layout for spaces with no config entry. */
  defaultLayout: LayoutConfig;
}

/**
 * Each setting from the first of screen, profile and config that has it, else
 * a built-in default. Leave out `screen` for an unrecognized display, and
 * `profile` too if no profile matches.
 */
export function resolveSettings(
  config: TwmConfig,
  profile?: ProfileConfig,
  screen?: ScreenConfig,
): ResolvedSettings {
  function resolve<K extends keyof LayoutSettings>(key: K): LayoutSettings[K] {
    return screen?.[key] ?? profile?.[key] ?? config[key];
  }

  return {
    gap: resolve("gaps")?.inner ?? 14,
    peek: resolve("stack")?.peek ?? 20,
    minSize: MIN_SIZE,
    padding: resolve("padding") ?? { top: 14, right: 14, bottom: 14, left: 14 },
    defaultLayout: resolve("defaultLayout") ?? mainStack(),
  };
}

/** The order of the cycle-layout command. */
export function resolveLayoutCycle(config: TwmConfig): LayoutKind[] {
  return config.layoutCycle ?? ["main-stack", "grid", "stack"];
}

/**
 * The config's window filter on top of the built-in app rules: an app's rule
 * in the config replaces its default one. A missing `default` is `{}`.
 */
export function resolveWindowFilter(config: TwmConfig): WindowFilterRules {
  const { apps, ...rest } = config.windowFilter ?? {};
  return {
    default: {},
    ...rest,
    apps: { ...DEFAULT_WINDOW_FILTER_APPS, ...apps },
  };
}
