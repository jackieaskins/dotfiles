// Checks the JSON config, as `parseJsonc` read it from `twm.jsonc`, and turns it
// into the `TwmConfig` the rest of the TWM takes. The schema only helps in the
// editor, and the file may have been written by anything, so this checks
// everything and reports every mistake, each with its path in the file.

import { HYPER, MEH } from "../../constants";
import {
  LAYOUT_KINDS,
  type LayoutKind,
  MAIN_POSITIONS,
  ORIENTATIONS,
  type Padding,
  type Rect,
} from "../engine/types";
import { grid, mainStack, space, stack } from "./helpers";
import { COMMANDS, MODIFIER_NAMES } from "./keybinds";
import {
  BACKEND_CONFIGS,
  type DisplayMatch,
  type Gaps,
  type Keybind,
  type KeybindsConfig,
  type LayoutConfig,
  type LayoutSettings,
  type ProfileConfig,
  type ScreenConfig,
  type SpaceConfig,
  type StackSettings,
  type TitlePattern,
  type TwmConfig,
  type WindowFilterRule,
  type WindowFilterRules,
  type WindowMatcher,
} from "./schema";

export type FromJsonResult = { config: TwmConfig } | { errors: string[] };

/**
 * Checks `value` against the JSON config's types (`json.ts`) and the ranges
 * the engine assumes, and converts it. Every error starts with its path, such
 * as `profiles[0].screens.laptop.spaces[1].layout.ratio`.
 */
export function fromJson(value: unknown): FromJsonResult {
  const reader = new Reader();
  const config = reader.config(value, "");
  return reader.errors.length === 0 && config !== undefined
    ? { config }
    : { errors: reader.errors };
}

// ------------------------------------------------------------------ //
//                               Names                                //
// ------------------------------------------------------------------ //

/** The params each layout takes. */
const LAYOUT_PARAMS: Record<LayoutKind, readonly string[]> = {
  stack: ["orientation"],
  grid: ["columns"],
  "main-stack": ["orientation", "mainPosition", "ratio", "mainCount"],
};

/** Names for several modifiers at once, which JSON can't import. */
const MODIFIER_SHORTHANDS: Partial<Record<string, string[]>> = {
  meh: MEH,
  hyper: HYPER,
};

const SETTINGS_KEYS = ["gaps", "padding", "stack", "defaultLayout"];

const CONFIG_KEYS = [
  "$schema",
  "backend",
  "switchDesktopMods",
  "layoutCycle",
  "keybinds",
  "windowFilter",
  "windows",
  "floatByDefault",
  "displays",
  "profiles",
  ...SETTINGS_KEYS,
];

// ------------------------------------------------------------------ //
//                               Paths                                //
// ------------------------------------------------------------------ //

/** The path to `key` in what's at `path`. */
function at(path: string, key: string | number): string {
  if (typeof key === "number") return `${path}[${String(key)}]`;
  if (!/^[A-Za-z_$][\w$-]*$/.test(key))
    return `${path}[${JSON.stringify(key)}]`;
  return path === "" ? key : `${path}.${key}`;
}

/** What `value` is, for an error. */
function kindOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object") return "an object";
  if (typeof value === "boolean") return String(value);
  return `a ${typeof value}`;
}

/** `"a", "b" or "c"`, or with another `conjunction`. */
function orList(names: readonly string[], conjunction = "or"): string {
  const quoted = names.map((name) => JSON.stringify(name));
  const last = quoted.pop();
  return quoted.length === 0
    ? (last ?? "")
    : `${quoted.join(", ")} ${conjunction} ${last ?? ""}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `object` without its undefined values. */
function compact<T extends object>(object: T): T {
  return Object.fromEntries(
    Object.entries(object).filter(([, v]) => v !== undefined),
  ) as T;
}

/** Reads what's at `path`: its value, or `undefined` after an error. */
type Read<T> = (value: unknown, path: string) => T | undefined;

interface NumberRange {
  min?: number;
  max?: number;
  integer?: boolean;
}

// ------------------------------------------------------------------ //
//                               Reader                               //
// ------------------------------------------------------------------ //

/**
 * Its readers return what they read, converted, or `undefined` after adding an
 * error. A reader goes on after an error where it can, to find the rest.
 */
class Reader {
  readonly errors: string[] = [];

  // Typed by where it's returned, so that ESLint sees a reader's result rather
  // than a void returned by mistake (no-confusing-void-expression).
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  private error<T = never>(path: string, message: string): T | undefined {
    this.errors.push(`${path === "" ? "(top level)" : path}: ${message}`);
    return undefined;
  }

  // ----------------------------- Basics ----------------------------- //

  private readonly string: Read<string> = (value, path) =>
    typeof value === "string"
      ? value
      : this.error(path, `must be a string, not ${kindOf(value)}`);

  private readonly boolean: Read<boolean> = (value, path) =>
    typeof value === "boolean"
      ? value
      : this.error(path, `must be true or false, not ${kindOf(value)}`);

  private number(range: NumberRange): Read<number> {
    const { min, max, integer = false } = range;
    let what = integer ? "a whole number" : "a number";
    if (min !== undefined && max !== undefined) {
      what += ` between ${String(min)} and ${String(max)}`;
    } else if (min !== undefined) {
      what += ` of at least ${String(min)}`;
    }
    return (value, path) => {
      if (typeof value !== "number") {
        return this.error(path, `must be ${what}, not ${kindOf(value)}`);
      }
      const fits =
        (!integer || Number.isInteger(value)) &&
        (min === undefined || value >= min) &&
        (max === undefined || value <= max);
      return fits
        ? value
        : this.error(path, `must be ${what}, not ${String(value)}`);
    };
  }

  private oneOf<T extends string>(names: readonly T[]): Read<T> {
    return (value, path) =>
      (names as readonly unknown[]).includes(value)
        ? (value as T)
        : this.error(
            path,
            `must be ${orList(names)}, not ${
              typeof value === "string" ? JSON.stringify(value) : kindOf(value)
            }`,
          );
  }

  private list<T>(
    value: unknown,
    path: string,
    read: Read<T>,
  ): T[] | undefined {
    if (!Array.isArray(value)) {
      return this.error(path, `must be a list, not ${kindOf(value)}`);
    }
    const items = value.map((item, i) => read(item, at(path, i)));
    return items.every((item) => item !== undefined) ? items : undefined;
  }

  /** One `T` or a list of them, as `hs.windowfilter` takes them. */
  private oneOrList<T>(read: Read<T>): Read<T | T[]> {
    return (value, path) =>
      Array.isArray(value) ? this.list(value, path, read) : read(value, path);
  }

  /** An object with keys of any name, such as `displays`. */
  private map<T>(
    value: unknown,
    path: string,
    read: (value: unknown, path: string, key: string) => T | undefined,
  ): Record<string, T> | undefined {
    if (!isObject(value)) {
      return this.error(path, `must be an object, not ${kindOf(value)}`);
    }
    const entries = Object.entries(value).map(
      ([key, v]) => [key, read(v, at(path, key), key)] as const,
    );
    return entries.every(([, v]) => v !== undefined)
      ? (Object.fromEntries(entries) as Record<string, T>)
      : undefined;
  }

  /**
   * An object whose keys are all in `known`, with every key in `required`.
   * Reports the others with `unknown`'s message.
   */
  private object(
    value: unknown,
    path: string,
    known: readonly string[],
    required: readonly string[] = [],
    unknown = "unknown key",
  ): Record<string, unknown> | undefined {
    if (!isObject(value)) {
      return this.error(path, `must be an object, not ${kindOf(value)}`);
    }
    for (const key of Object.keys(value)) {
      if (!known.includes(key)) this.error(at(path, key), unknown);
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key)) this.error(at(path, key), "is required");
    }
    return value;
  }

  /** Reads `object[key]`, if it's there. */
  private field<T>(
    object: Record<string, unknown>,
    path: string,
    key: string,
    read: Read<T>,
  ): T | undefined {
    return Object.hasOwn(object, key)
      ? read(object[key], at(path, key))
      : undefined;
  }

  // ---------------------------- Windows ----------------------------- //

  private readonly titlePattern: Read<TitlePattern> = (value, path) => {
    if (typeof value === "string") return value;
    if (!isObject(value)) {
      return this.error(
        path,
        `must be a title or { "regex": … }, not ${kindOf(value)}`,
      );
    }
    const o = this.object(value, path, ["regex", "flags"], ["regex"]);
    if (!o) return undefined;
    const regex = this.field(o, path, "regex", this.string);
    const flags = this.field(o, path, "flags", this.string) ?? "";
    if (!/^[imsu]*$/.test(flags)) {
      return this.error(
        at(path, "flags"),
        `may only have the flags i, m, s and u, not ${JSON.stringify(flags)}`,
      );
    }
    if (regex === undefined) return undefined;
    try {
      return new RegExp(regex, flags);
    } catch (e) {
      const why = e instanceof Error ? `: ${e.message}` : "";
      return this.error(path, `isn't a valid regular expression${why}`);
    }
  };

  private readonly matcher: Read<WindowMatcher> = (value, path) => {
    const o = this.object(value, path, ["app", "title"], ["app"]);
    if (!o) return undefined;
    const app = this.field(o, path, "app", this.string);
    const title = this.field(o, path, "title", this.titlePattern);
    if (app === undefined) return undefined;
    return compact({ app, title });
  };

  // ------------------------- Window aliases ------------------------- //

  /** `windows`, or undefined if it isn't an object (already reported). */
  private windowAliases: Record<string, unknown> | undefined = {};
  /** Aliases expanded so far; null for one that failed (already reported). */
  private readonly expanded = new Map<string, WindowMatcher[] | null>();
  /** The aliases being expanded, outermost first, to find cycles. */
  private readonly expanding: string[] = [];
  /** Aliases in a cycle that's been reported. */
  private readonly inCycle = new Set<string>();

  /**
   * Where a matcher goes: an inline matcher, or a window alias, which stands
   * for its matchers in order.
   */
  private readonly windowRef: Read<WindowMatcher[]> = (value, path) => {
    if (isObject(value)) {
      const matcher = this.matcher(value, path);
      return matcher && [matcher];
    }
    if (typeof value !== "string") {
      return this.error(
        path,
        `must be a window alias or a matcher, not ${kindOf(value)}`,
      );
    }
    const aliases = this.windowAliases;
    if (aliases === undefined) return undefined;
    if (!Object.hasOwn(aliases, value)) {
      const names = Object.keys(aliases);
      return this.error(
        path,
        `${JSON.stringify(value)} isn't a window alias: windows has ${
          names.length === 0 ? "none" : orList(names, "and")
        }`,
      );
    }
    return this.expandAlias(value);
  };

  /** A list of window aliases and matchers, expanded in order. */
  private readonly windowRefs: Read<WindowMatcher[]> = (value, path) =>
    this.list(value, path, this.windowRef)?.flat();

  /**
   * The matchers `name` stands for, expanding the aliases it lists. Errors in
   * its definition are reported there, once.
   */
  private expandAlias(name: string): WindowMatcher[] | undefined {
    const done = this.expanded.get(name);
    if (done !== undefined) return done ?? undefined;
    const start = this.expanding.indexOf(name);
    if (start !== -1) {
      const cycle = [...this.expanding.slice(start), name];
      if (!cycle.some((alias) => this.inCycle.has(alias))) {
        const names = cycle.map((alias) => JSON.stringify(alias)).join(" → ");
        this.error(at("windows", name), `window aliases in a cycle: ${names}`);
      }
      for (const alias of cycle) this.inCycle.add(alias);
      return undefined;
    }
    const path = at("windows", name);
    const definition = this.windowAliases?.[name];
    this.expanding.push(name);
    const matchers = Array.isArray(definition)
      ? this.windowRefs(definition, path)
      : isObject(definition)
        ? this.windowRef(definition, path)
        : this.error<WindowMatcher[]>(
            path,
            `must be a matcher or a list of matchers and window aliases, not ${kindOf(definition)}`,
          );
    this.expanding.pop();
    this.expanded.set(name, matchers ?? null);
    return matchers;
  }

  /** Reads `windows`, and checks every alias, used or not. */
  private readWindowAliases(value: unknown, path: string): void {
    if (!isObject(value)) {
      this.windowAliases = undefined;
      this.error(path, `must be an object, not ${kindOf(value)}`);
      return;
    }
    this.windowAliases = value;
    for (const name of Object.keys(value)) this.expandAlias(name);
  }

  // ------------------------- Window filter -------------------------- //

  private readonly rect: Read<Rect> = (value, path) => {
    const keys = ["x", "y", "w", "h"];
    const o = this.object(value, path, keys, keys);
    if (!o) return undefined;
    const [x, y, w, h] = keys.map((key) =>
      this.field(o, path, key, this.number({})),
    );
    if (x === undefined || y === undefined) return undefined;
    if (w === undefined || h === undefined) return undefined;
    return { x, y, w, h };
  };

  private readonly titles = this.oneOrList(this.titlePattern);
  private readonly strings = this.oneOrList(this.string);
  private readonly rects = this.oneOrList(this.rect);

  /** How to read each condition. */
  private readonly conditionReaders: Record<string, Read<unknown>> = {
    visible: this.boolean,
    currentSpace: this.boolean,
    fullscreen: this.boolean,
    focused: this.boolean,
    hasTitlebar: this.boolean,
    activeApplication: this.boolean,
    allowTitles: (value, path) =>
      typeof value === "number"
        ? this.number({ min: 0, integer: true })(value, path)
        : this.titles(value, path),
    rejectTitles: this.titles,
    allowRegions: this.rects,
    rejectRegions: this.rects,
    allowScreens: this.strings,
    rejectScreens: this.strings,
    allowRoles: this.strings,
  };

  private readonly filterRule: Read<WindowFilterRule> = (value, path) => {
    if (value === false) return false;
    if (value === true) {
      return this.error(
        path,
        "true means visible windows only, so minimizing a window would unmanage it; use {} for all windows",
      );
    }
    const readers = this.conditionReaders;
    const o = this.object(value, path, Object.keys(readers));
    if (!o) return undefined;
    // In the order they're written.
    const entries = Object.keys(o)
      .filter((key) => Object.hasOwn(readers, key))
      .map((key) => [key, this.field(o, path, key, readers[key])] as const);
    return entries.every(([, v]) => v !== undefined)
      ? Object.fromEntries(entries)
      : undefined;
  };

  private readonly filterRules: Read<WindowFilterRules> = (value, path) => {
    const o = this.object(value, path, ["override", "default", "apps"]);
    if (!o) return undefined;
    return compact({
      override: this.field(o, path, "override", this.filterRule),
      default: this.field(o, path, "default", this.filterRule),
      apps: this.field(o, path, "apps", (v, p) =>
        this.map(v, p, this.filterRule),
      ),
    });
  };

  // ---------------------------- Layouts ----------------------------- //

  private readonly layoutKind = this.oneOf(LAYOUT_KINDS);
  private readonly orientation = this.oneOf(ORIENTATIONS);
  private readonly mainPosition = this.oneOf(MAIN_POSITIONS);
  private readonly ratio = this.number({ min: 0, max: 1 });
  private readonly count = this.number({ min: 1, integer: true });

  /** Built with the helpers' constructors, which fill in the defaults. */
  private readonly layout: Read<LayoutConfig> = (value, path) => {
    if (typeof value === "string") {
      const kind = this.layoutKind(value, path);
      if (kind === undefined) return undefined;
      return kind === "stack"
        ? stack()
        : kind === "grid"
          ? grid()
          : mainStack();
    }
    if (!isObject(value)) {
      return this.error(
        path,
        `must be a layout's name or an object, not ${kindOf(value)}`,
      );
    }
    if (!Object.hasOwn(value, "layout")) {
      return this.error(at(path, "layout"), "is required");
    }
    const kind = this.layoutKind(value.layout, at(path, "layout"));
    if (kind === undefined) return undefined;
    const known = ["layout", ...LAYOUT_PARAMS[kind]];
    const o = this.object(value, path, known, [], `${kind} has no such param`);
    if (!o) return undefined;
    const before = this.errors.length;
    const orientation = this.field(o, path, "orientation", this.orientation);
    let layout: LayoutConfig;
    if (kind === "stack") {
      layout = stack({ orientation });
    } else if (kind === "grid") {
      layout = grid({ columns: this.field(o, path, "columns", this.count) });
    } else {
      layout = mainStack({
        orientation,
        mainPosition: this.field(o, path, "mainPosition", this.mainPosition),
        ratio: this.field(o, path, "ratio", this.ratio),
        mainCount: this.field(o, path, "mainCount", this.count),
      });
    }
    return this.errors.length === before ? layout : undefined;
  };

  private settings(o: Record<string, unknown>, path: string): LayoutSettings {
    return compact({
      gaps: this.field(o, path, "gaps", this.gaps),
      padding: this.field(o, path, "padding", this.padding),
      stack: this.field(o, path, "stack", this.stackSettings),
      defaultLayout: this.field(o, path, "defaultLayout", this.layout),
    });
  }

  private readonly size = this.number({ min: 0 });

  private readonly gaps: Read<Gaps> = (value, path) => {
    const o = this.object(value, path, ["inner"], ["inner"]);
    const inner = o && this.field(o, path, "inner", this.size);
    return inner === undefined ? undefined : { inner };
  };

  private readonly padding: Read<Padding> = (value, path) => {
    const keys = ["top", "right", "bottom", "left"];
    const o = this.object(value, path, keys, keys);
    if (!o) return undefined;
    const [top, right, bottom, left] = keys.map((key) =>
      this.field(o, path, key, this.size),
    );
    if (top === undefined || right === undefined) return undefined;
    if (bottom === undefined || left === undefined) return undefined;
    return { top, right, bottom, left };
  };

  private readonly stackSettings: Read<StackSettings> = (value, path) => {
    const o = this.object(value, path, ["peek"], ["peek"]);
    const peek = o && this.field(o, path, "peek", this.size);
    return peek === undefined ? undefined : { peek };
  };

  // ------------------------ Screens, profiles ----------------------- //

  private readonly space: Read<SpaceConfig> = (value, path) => {
    const o = this.object(value, path, ["layout", "windows"], ["layout"]);
    if (!o) return undefined;
    const layout = this.field(o, path, "layout", this.layout);
    const windows = this.field(o, path, "windows", this.windowRefs);
    return layout && space(layout, windows);
  };

  private readonly screen: Read<ScreenConfig> = (value, path) => {
    const o = this.object(
      value,
      path,
      ["spaces", ...SETTINGS_KEYS],
      ["spaces"],
    );
    if (!o) return undefined;
    const settings = this.settings(o, path);
    const spaces = this.field(o, path, "spaces", (v, p) =>
      this.list(v, p, this.space),
    );
    return spaces && { ...settings, spaces };
  };

  /** `aliases` are `displays`' keys, or undefined if it couldn't be read. */
  private profile(aliases: string[] | undefined): Read<ProfileConfig> {
    return (value, path) => {
      const known = ["name", "screens", ...SETTINGS_KEYS];
      const o = this.object(value, path, known, ["name", "screens"]);
      if (!o) return undefined;
      const name = this.field(o, path, "name", this.string);
      const settings = this.settings(o, path);
      const screens = this.field(o, path, "screens", (v, p) =>
        this.map(v, p, (screen, screenPath, alias) =>
          this.displayAlias(alias, aliases, screenPath)
            ? this.screen(screen, screenPath)
            : undefined,
        ),
      );
      if (name === undefined || screens === undefined) return undefined;
      return { name, ...settings, screens };
    };
  }

  /** Whether `alias`, used at `path`, is one of `aliases`. */
  private displayAlias(
    alias: string,
    aliases: string[] | undefined,
    path: string,
  ): boolean {
    if (aliases === undefined || aliases.includes(alias)) return true;
    this.error(
      path,
      aliases.length === 0
        ? "isn't a display alias: displays is empty"
        : `isn't a display alias: displays has ${orList(aliases, "and")}`,
    );
    return false;
  }

  private readonly display: Read<DisplayMatch> = (value, path) => {
    const o = this.object(value, path, ["uuid"], ["uuid"]);
    const uuid = o && this.field(o, path, "uuid", this.string);
    return uuid === undefined ? undefined : { uuid };
  };

  /**
   * Reports each object in `entries` whose string `key` an earlier one already
   * has. `pathOf` gives the path to that key from the entry's own key. Values
   * of the wrong type have been reported already.
   */
  private unique<K>(
    entries: Iterable<readonly [K, unknown]>,
    pathOf: (entryKey: K) => string,
    key: string,
  ): void {
    const firstPath = new Map<string, string>();
    for (const [entryKey, entry] of entries) {
      const value = isObject(entry) ? entry[key] : undefined;
      if (typeof value !== "string") continue;
      const path = pathOf(entryKey);
      const earlier = firstPath.get(value);
      if (earlier === undefined) firstPath.set(value, path);
      else this.error(path, `${JSON.stringify(value)} is also ${earlier}`);
    }
  }

  // ---------------------------- Keybinds ---------------------------- //

  /** Expands "meh" and "hyper", and drops repeats. */
  private readonly mods: Read<string[]> = (value, path) => {
    const mods = this.list<string[]>(value, path, (mod, modPath) => {
      if (typeof mod !== "string") {
        return this.error(modPath, `must be a string, not ${kindOf(mod)}`);
      }
      const expanded = MODIFIER_SHORTHANDS[mod];
      if (expanded) return expanded;
      if (Object.hasOwn(MODIFIER_NAMES, mod)) return [mod];
      return this.error(
        modPath,
        `must be "meh", "hyper" or a modifier, such as "cmd", not ${JSON.stringify(mod)}`,
      );
    });
    return mods && [...new Set(mods.flat())];
  };

  private readonly keybind: Read<Keybind | false> = (value, path) => {
    if (value === false) return false;
    const o = this.object(value, path, ["mods", "key"], ["mods", "key"]);
    if (!o) return undefined;
    const mods = this.field(o, path, "mods", this.mods);
    const key = this.field(o, path, "key", this.string);
    return mods && key !== undefined ? { mods, key } : undefined;
  };

  private readonly keybinds: Read<KeybindsConfig> = (value, path) => {
    const o = this.object(value, path, COMMANDS, [], "isn't a command");
    if (!o) return undefined;
    const entries = COMMANDS.filter((command) => Object.hasOwn(o, command)).map(
      (command) =>
        [command, this.field(o, path, command, this.keybind)] as const,
    );
    return entries.every(([, v]) => v !== undefined)
      ? Object.fromEntries(entries)
      : undefined;
  };

  // ----------------------------- Config ----------------------------- //

  readonly config: Read<TwmConfig> = (value, path) => {
    const o = this.object(value, path, CONFIG_KEYS, ["displays", "profiles"]);
    if (!o) return undefined;
    this.field(o, path, "$schema", this.string);
    // Before anything that uses them.
    if (Object.hasOwn(o, "windows")) {
      this.readWindowAliases(o.windows, at(path, "windows"));
    }
    const displays = this.field(o, path, "displays", (v, p) =>
      this.map(v, p, this.display),
    );
    const aliases = isObject(o.displays) ? Object.keys(o.displays) : undefined;
    // Each alias's display is found by its UUID, so two can't share one.
    this.unique(
      isObject(o.displays) ? Object.entries(o.displays) : [],
      (alias) => at(at(at(path, "displays"), alias), "uuid"),
      "uuid",
    );
    const profiles = this.field(o, path, "profiles", (v, p) =>
      this.list(v, p, this.profile(aliases)),
    );
    // Claims are told apart by their profile's name.
    this.unique(
      Array.isArray(o.profiles) ? o.profiles.entries() : [],
      (i) => at(at(at(path, "profiles"), i), "name"),
      "name",
    );
    const config = compact({
      ...this.settings(o, path),
      backend: this.field(o, path, "backend", this.oneOf(BACKEND_CONFIGS)),
      switchDesktopMods: this.field(o, path, "switchDesktopMods", this.mods),
      layoutCycle: this.field(o, path, "layoutCycle", (v, p) =>
        this.list(v, p, this.layoutKind),
      ),
      keybinds: this.field(o, path, "keybinds", this.keybinds),
      windowFilter: this.field(o, path, "windowFilter", this.filterRules),
      floatByDefault: this.field(o, path, "floatByDefault", this.windowRefs),
    });
    if (displays === undefined || profiles === undefined) return undefined;
    return { ...config, displays, profiles };
  };
}
