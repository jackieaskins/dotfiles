// Types of the JSON config file, `twm.jsonc`. `twm.schema.json` is generated
// from `TwmJson` (`npm run gen-schema`), so the JSDoc here is the editor's hover
// text. They mirror `schema.ts`, except where JSON can't say the same thing:
// no RegExp, no generics, layouts as one object or a name, claims as matchers
// or alias names, and a `windows` map of aliases. The loader turns a `TwmJson`
// into a `TwmConfig`.

import type {
  Command,
  GridParams,
  LayoutKind,
  MainStackParams,
  StackParams,
} from "../engine/types";
import type {
  BackendConfig,
  DisplayMatch,
  LayoutSettings,
  WindowFilterRules,
} from "./schema";

// ------------------------------------------------------------------ //
//                              Windows                               //
// ------------------------------------------------------------------ //

/** A regular expression, matched anywhere in the title. */
export interface RegexJson {
  /** The pattern, as `new RegExp()` takes it. */
  regex: string;
  /**
   * Any of `i` (ignore case), `m` (multiline), `s` (`.` matches newlines) and
   * `u` (unicode).
   * @pattern ^[imsu]*$
   */
  flags?: string;
}

/** A string is an exact match; `{ "regex": … }` matches partially. */
export type TitlePatternJson = string | RegexJson;

/**
 * Matches a window. `app` is a bundle ID, falling back to the app name when
 * the bundle ID is `null`.
 */
export interface WindowMatcherJson {
  app: string;
  title?: TitlePatternJson;
}

/** A window alias from the top-level `windows`, or a matcher. */
export type WindowRefJson = string | WindowMatcherJson;

/**
 * What a window alias stands for: a matcher, or a list of matchers and other
 * aliases, expanded in order.
 */
export type WindowAliasJson = WindowMatcherJson | WindowRefJson[];

// ------------------------------------------------------------------ //
//                              Layouts                               //
// ------------------------------------------------------------------ //

/** Every window in one accordion along `orientation`. */
export interface StackLayoutJson extends Partial<StackParams> {
  layout: "stack";
}

/** Rows of cells filled in list order. */
export interface GridLayoutJson extends GridParams {
  layout: "grid";
}

/**
 * The first `mainCount` windows share the main area, which takes `ratio` of
 * the main axis. The rest are stacked in the side area.
 */
export interface MainStackLayoutJson extends Partial<MainStackParams> {
  layout: "main-stack";
}

/**
 * A layout and its initial params; params left out take their defaults. A
 * layout's name alone takes all the defaults.
 */
export type LayoutJson =
  LayoutKind | StackLayoutJson | GridLayoutJson | MainStackLayoutJson;

/** A space's initial layout and its claims, in rank order. */
export interface SpaceJson {
  layout: LayoutJson;
  /**
   * Standing claims: matching windows, now or later, go to this space. Window
   * aliases or matchers; the first claim to match a window wins.
   */
  windows?: WindowRefJson[];
}

export type LayoutSettingsJson = LayoutSettings<LayoutJson>;

export interface ScreenJson extends LayoutSettingsJson {
  /** Space N is the Nth entry. */
  spaces: SpaceJson[];
}

export interface ProfileJson extends LayoutSettingsJson {
  name: string;
  /**
   * Keyed by display alias, from the top-level `displays`. The profile's
   * display set is these keys.
   */
  screens: Record<string, ScreenJson>;
}

// ------------------------------------------------------------------ //
//                              Keybinds                              //
// ------------------------------------------------------------------ //

/** Shorthand for ⌃⌥⇧: ctrl, alt and shift. */
export type MehModifier = "meh";

/** Shorthand for ⌃⌥⇧⌘: ctrl, alt, shift and cmd. */
export type HyperModifier = "hyper";

/** A modifier key, as `hs.hotkey` names it. */
export type KeyModifier =
  | "cmd"
  | "command"
  | "⌘"
  | "shift"
  | "⇧"
  | "alt"
  | "option"
  | "⌥"
  | "ctrl"
  | "control"
  | "⌃";

export type ModifierJson = MehModifier | HyperModifier | KeyModifier;

/** A hotkey. */
export interface KeybindJson {
  mods: ModifierJson[];
  /** A key name or character, such as `"a"`, `"return"` or `"f1"`. */
  key: string;
}

/** Commands left out keep their default key; `false` unbinds one. */
export type KeybindsJson = Partial<Record<Command, KeybindJson | false>>;

// ------------------------------------------------------------------ //
//                               Config                               //
// ------------------------------------------------------------------ //

/** The TWM's config, `twm.jsonc`. */
export interface TwmJson extends LayoutSettingsJson {
  /** The JSON Schema this file follows, for the editor. */
  $schema?: string;
  /**
   * Where spaces come from. `"native"` uses macOS's Spaces, which needs
   * "Displays have separate Spaces" on. `"virtual"` keeps one desktop per
   * display and makes its spaces by parking hidden windows off-screen.
   * `"auto"`, the default, uses native Spaces when it can, and virtual ones
   * otherwise.
   */
  backend?: BackendConfig;
  /**
   * The modifiers of macOS's "Switch to Desktop N" shortcuts, in System
   * Settings → Keyboard → Keyboard Shortcuts → Mission Control. The native
   * backend presses them with a digit to switch desktops, which leaves ⌃ N to
   * the TWM. Defaults to ⌃⌥⌘, which never types a character.
   */
  switchDesktopMods?: ModifierJson[];
  /** Order of the cycle-layout command. */
  layoutCycle?: LayoutKind[];
  /** Changes to the default keybinds. */
  keybinds?: KeybindsJson;
  /** `hs.windowfilter` rules: rejected windows are never managed. */
  windowFilter?: WindowFilterRules<TitlePatternJson>;
  /** Window aliases, usable wherever a matcher goes. */
  windows?: Record<string, WindowAliasJson>;
  /** Windows that float instead of tiling. Window aliases or matchers. */
  floatByDefault?: WindowRefJson[];
  /**
   * Display aliases, defined once and shared by every profile. Read UUIDs in
   * the console with `hs.screen.all().map(s => [s.name, s.uuid])`.
   */
  displays: Record<string, DisplayMatch>;
  profiles: ProfileJson[];
}
