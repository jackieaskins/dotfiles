// Types of the TWM's config, as the rest of the TWM takes it. The loader
// (`from-json.ts`) builds it from `twm.jsonc`, whose own types are in
// `json.ts`. Pure data: nothing here may reference `hs`, so the config can be
// built and tested in Node.

import type {
  Command,
  LayoutKind,
  LayoutParamsByKind,
  Padding,
  Rect,
} from "../engine/types";

export type {
  Command,
  LayoutKind,
  MainPosition,
  Orientation,
  Padding,
} from "../engine/types";

// ------------------------------------------------------------------ //
//                         Windows and Rules                          //
// ------------------------------------------------------------------ //

export type TitlePattern = string | RegExp;

/**
 * Matches a window for `floatByDefault` and a space's claims. `app` is a bundle
 * ID, falling back to the app name when the bundle ID is `null`. A string
 * `title` is an exact match; a RegExp matches partially.
 */
export interface WindowMatcher {
  app: string;
  title?: TitlePattern;
}

// `P` is how title patterns are written: the JSON config has no RegExp.
/** Conditions of an `hs.windowfilter` rule; all present ones must hold. */
export interface WindowFilterConditions<P = TitlePattern> {
  visible?: boolean;
  currentSpace?: boolean;
  fullscreen?: boolean;
  focused?: boolean;
  hasTitlebar?: boolean;
  activeApplication?: boolean;
  /** Minimum title length, or titles to allow. */
  allowTitles?: number | P | P[];
  rejectTitles?: P | P[];
  allowRegions?: Rect | Rect[];
  rejectRegions?: Rect | Rect[];
  /** Screen names or UUIDs. */
  allowScreens?: string | string[];
  rejectScreens?: string | string[];
  /** Window subroles, or `"*"` for any. */
  allowRoles?: string | string[];
}

/**
 * `false` = no windows, `{}` = all of them. `hs.windowfilter` also takes
 * `true`, but that means visible windows only, so minimizing a window would
 * make the filter reject it and the TWM lose its place.
 */
export type WindowFilterRule<P = TitlePattern> =
  false | WindowFilterConditions<P>;

/** Rules for `hs.windowfilter.create()`. A missing `default` is `{}`. */
export interface WindowFilterRules<P = TitlePattern> {
  override?: WindowFilterRule<P>;
  default?: WindowFilterRule<P>;
  /** Keyed by bundle ID or app name. */
  apps?: Record<string, WindowFilterRule<P>>;
}

// ------------------------------------------------------------------ //
//                              Layouts                               //
// ------------------------------------------------------------------ //

/** Layout `K` and its initial params, built by its constructor. */
export interface LayoutConfigOf<K extends LayoutKind> {
  layout: K;
  params: LayoutParamsByKind[K];
}

/** Any layout and its initial params, built by `stack()`, `grid()` and so on. */
export type LayoutConfig = { [K in LayoutKind]: LayoutConfigOf<K> }[LayoutKind];

/** A space's initial layout and its claims, in rank order. */
export interface SpaceConfig {
  layout: LayoutConfig;
  /** Standing claims: matching windows, now or later, go to the space. */
  windows: WindowMatcher[];
}

// ------------------------------------------------------------------ //
//                         Screens and Spaces                         //
// ------------------------------------------------------------------ //

export interface Gaps {
  /**
   * Space between neighboring windows.
   * @minimum 0
   */
  inner: number;
}

export interface StackSettings {
  /**
   * Width of the strip each covered window of a stack shows.
   * @minimum 0
   */
  peek: number;
}

// `L` is how layouts are written: the JSON config writes them differently.
/** Settings that resolve screen → profile → global. */
export interface LayoutSettings<L = LayoutConfig> {
  gaps?: Gaps;
  padding?: Padding;
  // Settings for the stack layout. Shares its name with the `stack()` helper,
  // which builds a layout rather than settings.
  stack?: StackSettings;
  /** Layout for spaces with no config entry. */
  defaultLayout?: L;
}

export interface ScreenConfig extends LayoutSettings {
  /** Space N is the Nth entry. */
  spaces: SpaceConfig[];
}

/** How a display alias finds its display. v1 matches by UUID only. */
export interface DisplayMatch {
  uuid: string;
}

// ------------------------------------------------------------------ //
//                              Keybinds                              //
// ------------------------------------------------------------------ //

/** A hotkey, as `hs.hotkey.bind()` takes it. */
export interface Keybind {
  mods: string[];
  key: string;
}

/** Commands left out keep their default key; `false` unbinds one. */
export type KeybindsConfig = Partial<Record<Command, Keybind | false>>;

// ------------------------------------------------------------------ //
//                               Config                               //
// ------------------------------------------------------------------ //

/** `D` is the set of display aliases defined in `displays`. */
export interface ProfileConfig<
  D extends string = string,
> extends LayoutSettings {
  name: string;
  /** The profile's display set is these keys. */
  screens: Partial<Record<D, ScreenConfig>>;
}

/**
 * Where spaces come from. `"native"` uses macOS's Spaces, which needs
 * "Displays have separate Spaces" on. `"virtual"` keeps one desktop per display
 * and makes its spaces by parking hidden windows off-screen. `"auto"` uses
 * native Spaces when it can, and virtual ones otherwise.
 */
export type BackendConfig = (typeof BACKEND_CONFIGS)[number];
/** Every `BackendConfig`, for the loader to check against. */
export const BACKEND_CONFIGS = ["auto", "native", "virtual"] as const;

export interface TwmConfig<D extends string = string> extends LayoutSettings {
  /** Where spaces come from. Global only; defaults to `"auto"`. */
  backend?: BackendConfig;
  /**
   * The modifiers of macOS's "Switch to Desktop N" shortcuts, in System
   * Settings → Keyboard → Keyboard Shortcuts → Mission Control. The native
   * backend presses them with a digit to switch desktops, which leaves ⌃ N to
   * the TWM. Global only; defaults to ⌃⌥⌘, which never types a character.
   */
  switchDesktopMods?: string[];
  /** Order of the cycle-layout command. Global only. */
  layoutCycle?: LayoutKind[];
  /** Changes to the default keybinds. Global only. */
  keybinds?: KeybindsConfig;
  /** Rejected windows are never managed. */
  windowFilter?: WindowFilterRules;
  floatByDefault?: WindowMatcher[];
  /** Display aliases, defined once and shared by every profile. */
  displays: Record<D, DisplayMatch>;
  // NoInfer: aliases come only from `displays`, so an unknown key under a
  // profile's `screens` is an error instead of widening D.
  profiles: ProfileConfig<NoInfer<D>>[];
}
