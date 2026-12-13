// What the spaces menu bar item shows. It works from the backend's screens, so
// it shows native and virtual desktops alike. `adapters/menubar.ts` draws it.

import type { ScreenInfo, SpaceRef } from "./backend";
import type { WindowInfo } from "./match";
import { allWindows, type HiddenReason, type SpaceState } from "./space";

/** Longer window labels are cut short, with the whole one as a tooltip. */
export const MAX_WINDOW_LABEL = 50;

export interface WindowItem {
  id: number;
  label: string;
  /** The whole label, if it was cut short. */
  tooltip?: string;
}

export type MenuEntry =
  | { kind: "header"; title: string }
  | { kind: "separator" }
  | {
      kind: "desktop";
      ref: SpaceRef;
      /** E.g. `Desktop 2`. */
      name: string;
      /** The name, with the layout and number of windows if it has any. */
      title: string;
      isShowing: boolean;
      /** Whether it's the space with keyboard focus, and so gets `*`. */
      isFocused: boolean;
      /** The ⌃ N shortcut that switches to it, if it has one. */
      shortcut?: string;
      /** Its windows in layout order, tiled then floating. None if it's empty. */
      windows?: WindowItem[];
    };

/**
 * Marks the space with keyboard focus, even when it's the only display's.
 */
export const FOCUS_MARK = "*";

/** One desktop, or a fullscreen app, in the menu bar title. */
export interface TitleItem {
  /** The desktop's number, or `F` for a fullscreen app. */
  label: string;
  /** `focused` is the space with keyboard focus, which is also showing. */
  state: "hidden" | "showing" | "focused";
}

/**
 * What the menu bar title shows, one group per display: its desktops, then an
 * `F` if it's showing a fullscreen app.
 */
export function titleGroups(
  screens: readonly ScreenInfo[],
  focusedSpace: SpaceRef | null = null,
): TitleItem[][] {
  const shown = screens.filter(
    ({ desktops, showing }) => desktops.length > 0 || showing === null,
  );
  return shown.map(({ desktops, showing }) => {
    const items = desktops.map(({ ref, number }): TitleItem => ({
      label: String(number),
      state:
        ref === focusedSpace
          ? "focused"
          : ref === showing
            ? "showing"
            : "hidden",
    }));
    if (showing === null) items.push({ label: "F", state: "showing" });
    return items;
  });
}

/**
 * The menu bar title as text: each display's desktops, with the one it's
 * showing in brackets, and the displays apart, e.g. `1 [2] 3 │ [4*] 5`. The
 * space with keyboard focus gets `*`, and a display showing a fullscreen app
 * gets `[F]` after its desktops.
 */
export function menuTitle(
  screens: readonly ScreenInfo[],
  focusedSpace: SpaceRef | null = null,
): string {
  const groups = titleGroups(screens, focusedSpace).map((items) =>
    items.map(textLabel).join(" "),
  );
  return groups.length > 0 ? groups.join(" │ ") : "-";
}

function textLabel({ label, state }: TitleItem): string {
  if (state === "hidden") return label;
  // The focused space is always showing, so its mark goes in the brackets.
  return state === "focused" ? `[${label}${FOCUS_MARK}]` : `[${label}]`;
}

/** SF Symbols only has numbered squares up to 50. */
const MAX_SYMBOL_NUMBER = 50;

/** How an item looks when the title is drawn as icons. */
export interface TitleIcon {
  /** The SF Symbol's name: a numbered or lettered square, outlined. */
  symbol: string;
  /** Filled in, with the number cut out of it, for the focused space. */
  filled: boolean;
  /** Drawn faintly, for a desktop that isn't showing. */
  faint: boolean;
}

/**
 * How an item looks when the title is drawn as icons: a numbered square, faint
 * if it isn't showing, outlined if it is, and filled for the focused space.
 * Null if there's no symbol for its number, so the title has to be text.
 */
export function titleIcon({ label, state }: TitleItem): TitleIcon | null {
  const number = Number(label);
  if (label !== "F" && !(number >= 0 && number <= MAX_SYMBOL_NUMBER)) {
    return null;
  }
  return {
    symbol: `${label.toLowerCase()}.square`,
    filled: state === "focused",
    faint: state === "hidden",
  };
}

export interface MenuOptions {
  /** A display's alias, which goes before its name. */
  aliasOf?: (uuid: string) => string | undefined;
  /** Each desktop's space, for its layout and windows. */
  spaces?: Readonly<Record<SpaceRef, SpaceState>>;
  /** A window's app and title. Null if it can't be found. */
  describe?: (id: number) => WindowInfo | null;
  /** The space with keyboard focus, which gets `*`. */
  focusedSpace?: SpaceRef | null;
  /**
   * The name of the profile that matched the displays, shown first. Null if
   * none did; leave it out to show no profile line.
   */
  profile?: string | null;
}

/**
 * The dropdown: the profile, then each display's name, after its alias if it
 * has one, then its desktops, with the layout and number of windows of any
 * that aren't empty.
 */
export function menuEntries(
  screens: readonly ScreenInfo[],
  {
    aliasOf = () => undefined,
    spaces = {},
    describe = () => null,
    focusedSpace = null,
    profile,
  }: MenuOptions = {},
): MenuEntry[] {
  const entries: MenuEntry[] = [];
  if (profile !== undefined) {
    entries.push({ kind: "header", title: `Profile: ${profile ?? "none"}` });
  }
  for (const { uuid, name, desktops, showing } of screens) {
    if (entries.length > 0) entries.push({ kind: "separator" });
    const alias = aliasOf(uuid);
    entries.push({
      kind: "header",
      title: alias === undefined ? name : `${alias} - ${name}`,
    });
    for (const { ref, number } of desktops) {
      const space = ref in spaces ? spaces[ref] : undefined;
      const windows = space ? windowItems(space, describe) : [];
      entries.push({
        kind: "desktop",
        ref,
        name: `Desktop ${String(number)}`,
        title: desktopTitle(number, space),
        isShowing: ref === showing,
        isFocused: ref === focusedSpace,
        // Only desktops 1 to 9 have a ⌃ N shortcut, on either backend.
        ...(number <= 9 ? { shortcut: `⌃${String(number)}` } : {}),
        ...(windows.length > 0 ? { windows } : {}),
      });
    }
  }
  return entries;
}

/** E.g. `Desktop 2 - main-stack · 3 windows`, or just the name if it's empty. */
function desktopTitle(number: number, space: SpaceState | undefined): string {
  const name = `Desktop ${String(number)}`;
  const count = space === undefined ? 0 : allWindows(space).length;
  if (space === undefined || count === 0) return name;
  const windows = count === 1 ? "1 window" : `${String(count)} windows`;
  return `${name} - ${space.layout} · ${windows}`;
}

function windowItems(
  space: SpaceState,
  describe: (id: number) => WindowInfo | null,
): WindowItem[] {
  return [...space.windows, ...space.floating].map((entry) => {
    const hidden = "hidden" in entry ? entry.hidden : undefined;
    const label = windowLabel(describe(entry.windowId), hidden);
    if (label.length <= MAX_WINDOW_LABEL) return { id: entry.windowId, label };
    return {
      id: entry.windowId,
      label: `${label.slice(0, MAX_WINDOW_LABEL - 1).trimEnd()}…`,
      tooltip: label,
    };
  });
}

const HIDDEN_LABELS: Record<HiddenReason, string> = {
  minimized: "minimized",
  fullscreen: "fullscreen",
  "app-hidden": "hidden",
};

/** E.g. `Firefox - GitHub`, or just `Firefox` if the title adds nothing. */
function windowLabel(
  info: WindowInfo | null,
  hidden: HiddenReason | undefined,
): string {
  let label = "Unknown window";
  if (info) {
    const { appName, title } = info;
    const app = appName === "" ? "Unknown app" : appName;
    label = title === "" || title === app ? app : `${app} - ${title}`;
  }
  return hidden === undefined ? label : `${label} (${HIDDEN_LABELS[hidden]})`;
}
