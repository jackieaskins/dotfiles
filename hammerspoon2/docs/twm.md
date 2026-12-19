# TWM: Tiling Window Manager for Hammerspoon 2

A tiling window manager written in TypeScript and run by Hammerspoon 2 (built against 1.0.0-beta.9, needs at least 1.0.0-beta.7). It lives in `src/twm/` of this config repo. This doc covers how it's set up, why it works the way it does, and what's left to do.

Status: milestones 1-10 are done (see [History](#history)). The TWM tiles every desktop on every display, with native macOS Spaces or with spaces of its own, keeps its state across reloads, and is configured per device in `twm.jsonc`.

## Contents

- [Getting started](#getting-started)
- [Key decisions](#key-decisions)
- [Architecture](#architecture)
- [Config](#config)
- [Data model](#data-model)
- [Layouts](#layouts)
- [Behaviors](#behaviors)
- [Space backends](#space-backends)
- [Persistence](#persistence)
- [Keybinds](#keybinds)
- [Platform facts](#platform-facts)
- [Known limits](#known-limits)
- [Debugging](#debugging)
- [History](#history)
- [Future work](#future-work)

## Getting started

**Build and run.** `CLAUDE.md` has the full toolchain (npm, `tsc` to `compiled/`, Vitest, ESLint, Prettier, the checks to run before committing). In short:

- `npm run watch` compiles on save; ConfigReloader reloads Hammerspoon after each rebuild. Meh R (⌃⌥⇧ R) reloads by hand.
- `npm run test`, `npm run check-types` and `npm run lint` must pass before a commit.
- `npm run gen-schema` after changing `src/twm/config/json.ts` or a type it uses.

**Config.** Write `twm.jsonc` in the repo root (gitignored, usually a home-manager symlink to the device's own file). Nothing watches it: reload after editing. If it's missing or invalid, every error goes to the Console with its path, an alert says so, and the TWM runs with an empty config without touching the saved state.

**macOS setup** for the native backend (the default when available):

- System Settings → Desktop & Dock → Mission Control: "Displays have separate Spaces" on (or the `auto` backend falls back to virtual spaces), and "Automatically rearrange Spaces based on most recent use" off (it would change which config space each desktop gets).
- Keyboard Shortcuts → Mission Control: move every "Switch to Desktop N" shortcut to ⌃⌥⌘ N (or whatever `switchDesktopMods` says) and turn each one on. macOS adds a new desktop's shortcut turned off, including desktops the TWM creates.
- Desktop & Dock → Windows: "Drag windows using ⌃⌘ and click" on (`NSGlobalDomain.NSWindowShouldDragOnGesture`, set in `nix/configuration/default.nix`). Moving a window to a hidden desktop on its own display drags it with ⌃⌘; without the setting, that move fails and is logged. Apps pick the setting up when they next start.
- Hammerspoon 2 needs Accessibility, and event posting (`hs.permissions.checkEventPosting()`); without the latter, switching falls back to clicking through Mission Control, and windows can't be moved to hidden desktops.

For the virtual backend on a Mac with Spaces, the "Switch to Desktop N" shortcuts must not be on ⌃ N, or they take the keys before the TWM.

**Where to look first.** `src/twm/index.ts` (wiring), `src/twm/engine/manager.ts` (every decision about windows), `src/twm/engine/layouts/` (arrangement), and `src/twm/config/from-json.ts` (what the config means).

## Key decisions

| Topic             | Decision                                                                                                                                                                                  | Why                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Build             | `tsc` file by file to CommonJS, no bundler; `init.js` requires `compiled/config.js`                                                                                                       | Simplest thing Hammerspoon's `require` loads                                                                               |
| Testability       | All decisions live in `engine/` and `config/`, which never touch `hs` at runtime (ESLint enforces it); `adapters/` are thin                                                               | Vitest runs in Node, so only `hs`-free code can be tested                                                                  |
| Space model       | Each space is an ordered list of windows plus one layout that arranges the whole list. No trees, no nesting                                                                               | Replaced an earlier tree design (`tile`/`accordion` containers) in milestone 3: simpler, and every behavior is a list edit |
| Layouts           | `main-stack` (default), `grid`, `stack`, behind one `Layout` interface in a registry                                                                                                      | Layouts own arrangement, neighbors and resize math; the engine never inspects their params                                 |
| Params per layout | A space keeps params for every layout it has used                                                                                                                                         | Cycling away and back keeps a ratio or orientation                                                                         |
| Config            | `twm.jsonc` read at startup, validated by the loader, with a generated JSON Schema for the editor                                                                                         | Each device has its own file outside the repo, and a `.ts` file there couldn't import the types (milestone 10)             |
| Profiles          | A profile matches when its display set equals the connected set exactly, by display UUID                                                                                                  | Predictable; match rules (builtin, name, size) are future work                                                             |
| Claims            | A space's config `windows` are standing claims, ranked by position; a matching window is inserted after the last window there of lower or equal rank. An unfilled claim reserves nothing  | Windows land in a stable order without empty slots                                                                         |
| New windows       | Unclaimed ones go after the most recently focused window of the space they opened on                                                                                                      | Matches where attention is                                                                                                 |
| Space count       | Each display of the matching profile gets exactly as many desktops (native) or spaces (virtual) as it lists, at least one; native adds or removes desktops at startup and display changes | The config says what a display has; an extra desktop would be one the keybinds and claims know nothing about               |
| Native Spaces     | Config space N = desktop N on that display. A display no profile matches keeps its desktops, each managed with the default layout                                                         | No config to go by                                                                                                         |
| Space numbering   | Global across displays, matching Mission Control's "Desktop N". The TWM binds ⌃ 1-9 on both backends; on native it switches by posting macOS's own shortcuts, moved to ⌃⌥⌘ N              | macOS's switch is the only smooth one; `space.goto()` visibly opens Mission Control                                        |
| Virtual backend   | One real desktop per display; hidden spaces' windows are "parked" just past a bottom corner of their display                                                                              | For Macs without separate Spaces, or by choice. Bottom corners are the only ones macOS lets windows go past                |
| State ownership   | State belongs to a desktop (by UUID); config belongs to a position, looked up on every pass                                                                                               | Reordering desktops in Mission Control keeps each one's windows, with no event to detect                                   |
| Persistence       | Whole state saved to `hs.userdefaults` (debounced, and on shutdown); valid for the login session; each display set's state is dropped when its config changes                             | Window IDs mean nothing after logout; a config edit should take effect                                                     |
| Display sets      | Each set of connected displays keeps its own live state                                                                                                                                   | Re-plugging a monitor restores its layout                                                                                  |
| Window events     | `hs.windowfilter`, not `hs.ax` observers                                                                                                                                                  | One `windowMoved` per resize instead of a dozen raw events, and `windowDestroyed` carries the ID                           |
| Frame writes      | Always `moveAndResize(frame, 0)`; read the frame back after every write                                                                                                                   | Since beta.6 writes animate by default; apps adjust frames and still return `true`                                         |
| Mouse resize      | Only a dragged edge resizes, and only where the layout has a `resize` rule; everything else snaps back                                                                                    | Self-resizing apps or title-bar zooms would otherwise squash neighbors                                                     |
| Animation         | None                                                                                                                                                                                      | Hammerspoon animates in blocking steps, which looks choppy                                                                 |

## Architecture

```
 hs.windowfilter, hs.screen ──► adapters/events.ts ──┐
 hs.hotkey                  ──► adapters/hotkeys.ts ─┤
 hs.eventtap (left mouse)   ──► adapters/mouse.ts ───┼──► engine/manager.ts (Manager)
 menu bar clicks            ──► adapters/menubar.ts ─┘        │          │
                                                              │          ▼
                          SpaceBackend ◄──────────────────────┘   arrangeSpace + layouts/
                   (adapters/native-spaces.ts | engine/virtual-spaces.ts)  │
                                                                           ▼
                                                engine/applier.ts (FrameApplier)
                                                                           │
                                                                           ▼
                                          WindowDriver (adapters/window-driver.ts) ──► hs.window
```

Only `WindowDriver` and `SpaceBackend` call macOS-facing APIs, so the engine is tested against `engine/fake-driver.ts` and `engine/fake-backend.ts`.

### Code map

All under `src/twm/`.

| Path                                                | Role                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                                          | `startTwm` and `loadConfig`: checks the version, picks the backend, loads saved state, creates desktops, builds the `Manager`, wires events and hotkeys |
| `config/json.ts`                                    | Types of the JSON file (`TwmJson`); source of `twm.schema.json`                                                                                         |
| `config/jsonc.ts`                                   | JSONC parser with line/column errors; rejects duplicate keys                                                                                            |
| `config/from-json.ts`                               | Validates the parsed file, reports every error with its path, expands window aliases, converts to `TwmConfig`                                           |
| `config/schema.ts`                                  | `TwmConfig`, the shape the rest of the TWM takes                                                                                                        |
| `config/helpers.ts`                                 | Layout constructors (`stack`, `grid`, `mainStack`), where defaults live                                                                                 |
| `config/profiles.ts`                                | Profile matching, display aliases, per-desktop config (`resolveDesktops`)                                                                               |
| `config/resolve.ts`                                 | Settings resolution (screen → profile → global), window filter with built-in rules, layout cycle                                                        |
| `config/keybinds.ts`                                | Default keybinds, overrides, conflicts, keys reserved by `switchDesktopMods`                                                                            |
| `config/backend.ts`                                 | `resolveBackend`, `virtualScreens` (space counts on the virtual backend)                                                                                |
| `config/desktops.ts`                                | `fitDesktops`: adds or removes native desktops to match the profile                                                                                     |
| `config/fingerprint.ts`                             | The config that a display set's saved state depends on                                                                                                  |
| `engine/types.ts`                                   | Types shared by `engine/` and `config/` (`Rect`, `Direction`, layout params, `BackendKind`)                                                             |
| `engine/manager.ts`                                 | `Manager`: windows appearing, closing, moving, focus, commands, drags, display changes, locking, passes                                                 |
| `engine/space.ts`, `state.ts`                       | `SpaceState`, `TwmState` and the list operations on them                                                                                                |
| `engine/claims.ts`, `match.ts`                      | Claims, window matching, insertion by rank                                                                                                              |
| `engine/commands.ts`                                | Layout commands and `arrangeSpace`                                                                                                                      |
| `engine/layouts/`                                   | `Layout` interface, registry, `stack`, `grid`, `main-stack`                                                                                             |
| `engine/geometry.ts`                                | Rect helpers, weighted split                                                                                                                            |
| `engine/applier.ts`                                 | `FrameApplier`: writes frames, reads them back, recognizes echoes, raises in order, remembers refused sizes                                             |
| `engine/drag.ts`                                    | `draggedEdges`: which edges the user dragged                                                                                                            |
| `engine/backend.ts`, `driver.ts`                    | `SpaceBackend`, `Parking` and `WindowDriver` interfaces                                                                                                 |
| `engine/virtual-spaces.ts`, `parking.ts`            | Virtual backend and where to park a window                                                                                                              |
| `engine/saved-state.ts`, `saver.ts`, `shutdown.ts`  | Saved format and validation, debounced saving, what happens on reload and quit                                                                          |
| `engine/space-menu.ts`                              | What the spaces menu bar item shows                                                                                                                     |
| `adapters/window-driver.ts`                         | `HsWindowDriver` over `HSWindow`                                                                                                                        |
| `adapters/native-spaces.ts`                         | `NativeSpaces` over `hs.screen` / `HSSpace`                                                                                                             |
| `adapters/events.ts`, `hotkeys.ts`, `mouse.ts`      | Event sources into the `Manager`; `mouse.ts` also hides the TWM's own clicks from it (`withOwnMouseEvents`)                                             |
| `adapters/menubar.ts`, `title-icons.ts`, `alert.ts` | Spaces menu bar item (SF Symbols drawn into a template image), alerts                                                                                   |
| `adapters/store.ts`, `session.ts`, `config-file.ts` | `hs.userdefaults` storage, login session and screen lock (via shell), reading `twm.jsonc`                                                               |

### How it runs

1. `src/config.ts` calls `loadConfig("twm.jsonc")`, then `startTwm(config, { useSavedState: loaded })`, and assigns the returned function to `hs.onShutdown`.
2. `startTwm` refuses to start (logging why) below beta.7 or when a forced `"native"` backend can't run, and sets `hs.accessibilityTimeout = 1`.
3. Asynchronously: read the session, load saved state if its session matches, build the backend (virtual: load its saved state), add or remove native desktops to fit the profile, read whether the screen is locked, then `run`.
4. `run` creates the window filter, the `Saver`, the `Manager`, the menu, events, the mouse watcher and hotkeys, and calls `manager.start()`.

**A pass.** Every change ends in a coalesced pass (`schedule`, ~16 ms). A pass reads the screens once (`backend.screens()` costs ~14 ms with five desktops), freezes if the displays changed, checks which desktop each window is really on and transfers it if needed, removes windows that are gone, sends newly claimed windows to their spaces, then `arrangeSpace` for each placeable desktop and `FrameApplier.apply`. After the pass, `changed` saves (debounced) and updates the menu.

**Freezing.** While displays change, while the screen is locked, and for 500 ms after either settles, the manager runs no passes or commands and keeps its lists, except for removing closed windows. Thawing switches to the new display set's state.

## Config

`twm.jsonc` lives in `hs.appinfo.configDir`. `twm.schema.json` (generated, committed) gives completion, hover docs from the types' JSDoc, and errors for unknown keys, wrong types and ranges. The schema declares `allowComments` and `allowTrailingCommas` so VS Code's JSON server (and Neovim's `jsonls`) accept JSONC. A test regenerates it and compares, so forgetting `npm run gen-schema` fails `npm run test`.

```jsonc
{
  "$schema": "/Users/jackie/.config/Hammerspoon2/twm.schema.json",
  "backend": "auto", // "auto" | "native" | "virtual"
  "gaps": { "inner": 8 },
  "padding": { "top": 8, "right": 8, "bottom": 8, "left": 8 },
  "stack": { "peek": 32 },
  "defaultLayout": "main-stack",
  "layoutCycle": ["main-stack", "grid", "stack"],
  "switchDesktopMods": ["ctrl", "alt", "cmd"],
  "keybinds": {
    "promote": { "mods": ["hyper"], "key": "return" }, // rebind
    "stack-toggle": false, // unbind
  },
  "windowFilter": {
    "apps": { "com.hnc.Discord": { "rejectTitles": "Discord Updater" } },
  },
  "floatByDefault": [
    { "app": "com.apple.finder", "title": { "regex": "^Copy" } },
  ],
  "displays": {
    "laptop": { "uuid": "37D8832A-2D66-02CA-B9F7-8F30A301B230" },
    "ultrawide": { "uuid": "9F1C2A44-..." },
  },
  "windows": {
    "vscode": { "app": "com.microsoft.VSCode" },
    "ghostty": { "app": "com.mitchellh.ghostty" },
    "dev": ["vscode", "ghostty"],
  },
  "profiles": [
    {
      "name": "desk",
      "screens": {
        "ultrawide": {
          "padding": { "top": 12, "right": 24, "bottom": 12, "left": 24 },
          "spaces": [
            {
              "layout": { "layout": "main-stack", "ratio": 0.67 },
              "windows": ["dev"],
            },
            { "layout": "grid" },
          ],
        },
        "laptop": { "spaces": [{ "layout": "stack" }] },
      },
    },
  ],
}
```

**Loading.** `loadConfig` (`adapters/config-file.ts`) → `parseJsonc` → `fromJson` → `TwmConfig`. The parser is our own because JavaScriptCore's `JSON.parse` errors don't say where. `fromJson` checks everything (the schema only helps in the editor) and reports all errors at once, each with a path like `profiles[0].screens.laptop.spaces[1].layout.ratio: must be a number between 0 and 1, not 1.5`. It rejects duplicate profile names (claims are identified by them) and two aliases for one UUID.

**Rules:**

- **Layouts** are `{ "layout": kind, ...params }` or the kind alone. Missing params take the constructors' defaults; a param the layout doesn't take is an error. Params: `stack` (`orientation`, default `"horizontal"`), `grid` (`columns`, default ⌈√n⌉), `main-stack` (`orientation: "horizontal"`, `mainPosition: "start"`, `ratio: 0.5`, `mainCount: 1`). They're initial values; runtime changes persist until the config changes or the space is reset.
- **Profiles.** A profile's display set is the keys of its `screens`, which must be aliases from `displays`. It matches only if the set equals the connected set; the first match wins. With no match, every display is unrecognized (even aliased ones): each existing desktop is an empty space with the default layout, and no desktops are created.
- **Spaces** are `{ "layout", "windows"? }`, numbered by position. `windows` lists claims; their order is their rank.
- **Window matchers** are `{ "app", "title"? }`. `app` is a bundle ID (falling back to the app name when `bundleID` is null). `title` is an exact string or `{ "regex", "flags"? }`; flags may only be `i`, `m`, `s`, `u` (`g` and `y` make `test()` stateful). The first matching claim in config order wins.
- **Window aliases** (top-level `windows`) name a matcher or a list of matchers and aliases, expanded recursively in place. Cycles and unknown aliases are errors; unused aliases are checked but allowed, so devices can share lists. Aliases are expanded before fingerprinting, so renaming one keeps saved state.
- **`windowFilter`** is an `hs.windowfilter` rules object: `default` (defaults to `{}`) and `apps` keyed by bundle ID or name, each `false` or a rule such as `{}` or `{ "rejectTitles": ... }`. Config `apps` add to `DEFAULT_WINDOW_FILTER_APPS` in `config/resolve.ts` (invisible system windows, System Settings, Hammerspoon 2 itself, `net.tenshu.Hammerspoon-2`); an app's rule replaces its built-in one. `true` isn't allowed: it means visible windows only, so minimizing would lose a window's place. Since beta.6 apps without a Dock icon (like Siri) reach the filter too and may need `false`. `hs.canvas` windows never reach it.
- **Modifiers** (`keybinds`, `switchDesktopMods`) are `hs.hotkey` names plus `"meh"` (⌃⌥⇧) and `"hyper"` (⌃⌥⇧⌘).
- **`keybinds`** maps command names to `{ mods, key }` or `false`. Misspelled names are errors; shared keys are logged.
- **Overrides**: `gaps`, `padding`, `stack.peek` and `defaultLayout` resolve screen → profile → global. `layoutCycle`, `backend`, `switchDesktopMods` are global. Built-in defaults: gap 14, padding 14, peek 20, `defaultLayout` `"main-stack"`, cycle `["main-stack", "grid", "stack"]`.
- **Ranges**: `ratio` from 0 to 1, `mainCount` and `columns` whole numbers ≥ 1, gaps, padding and `peek` ≥ 0.
- **`backend`**: `"auto"` uses native if `hs.screen.spacesAvailable()` and `screensHaveSeparateSpaces()`, else virtual. A forced `"native"` that can't run doesn't start, rather than silently going virtual.

## Data model

All state is plain JSON so it can be saved as is. Windows are identified by `HSWindow.id` (the macOS window number, stable for the window's life and across reloads, not across logout).

```typescript
interface WindowEntry {
  windowId: number;
  claimId?: string; // "<profile>/<screen>/<space>/<rank>"
  hidden?: "minimized" | "fullscreen" | "app-hidden"; // keeps its index; layout skips it
  floatFrame?: Rect; // for the next time it floats
}

interface FloatingEntry {
  windowId: number;
  claimId?: string;
  returnIndex?: number; // where to unfloat into; unset if never tiled
  frame?: Rect;
}

interface SpaceState {
  windows: WindowEntry[];
  layout: LayoutKind; // "stack" | "grid" | "main-stack"
  params: Partial<LayoutParamsByKind>; // per kind, filled from defaults on first use
  previousLayout?: LayoutKind; // set by the stack toggle
  focusHistory: number[]; // most recent first, only windows on this space
  floating: FloatingEntry[];
}

interface TwmState {
  displays: string; // connected displays' UUIDs, sorted
  spaces: Record<SpaceRef, SpaceState>; // theirs
  saved: Record<string, Record<SpaceRef, SpaceState>>; // other display sets', by `displays`
}
```

- `SpaceRef` is the native desktop's UUID (its ID for a new account's first desktop, which may lack one), or `"<screen uuid>:<n>"` on the virtual backend.
- Engine functions mutate `SpaceState` in place but replace params objects, since they can be shared with a layout's defaults.
- **Invariants** after every mutation: a window ID is in at most one space of a display set, in `windows` or `floating`; `focusHistory` only holds that space's windows; `mainCount` ≥ 1. Ratios are clamped at layout time so no window drops below the 48 pt minimum.
- **Changing the shape of `TwmState` or `SpaceState` means bumping the key** (`twm.state.v1` in `adapters/store.ts`) and the shape check in `engine/saved-state.ts`, since the next reload reads what the old code saved.

## Layouts

```typescript
interface LayoutContext<P> {
  ids: number[]; // visible windows in list order
  rect: Rect; // usable rect: screen.frame (no menu bar/Dock) minus padding
  params: P;
  focusRank: number[]; // per index: position in focusHistory (Infinity = never)
  settings: { gap: number; peek: number; minSize: number };
}

interface Layout<P> {
  defaults: P;
  arrange(ctx): { frames: Rect[]; raiseOrders: number[][] }; // raise orders bottom to top
  neighbor(ctx, i, dir): number | null;
  resize?(ctx, i, edge, delta): P; // absent: snap back
  grow?(ctx, i, step): P; // absent: no-op
  flipOrientation?(params: P): P; // absent: no-op
}
```

`resize`'s `delta` is in screen points (positive right/down); `grow`'s `step` is points (negative shrinks). Both return the same object when nothing changes.

- **Weighted split** (shared): along length L with n parts and gap g, part i gets (L − g(n − 1)) · wᵢ / Σw. Edges are rounded to whole points, the last part takes the remainder, and weights are clamped so each part gets the minimum (even split if there's no room).
- **`stack`**: an accordion. All n windows are the same size (length − (n − 1) · peek), window i starts i · peek along the axis. The front window (focused, else best `focusRank`, else first) covers all but a strip of the others. Frames don't depend on which is in front, so focusing moves nothing; only raise order changes (two raise orders, one per side). No gaps inside; strips shrink if windows would go under the minimum. Neighbors are previous/next along the axis only.
- **`grid`**: c = `columns` ?? ⌈√n⌉, r = ⌈n / c⌉, rows split evenly, each row split among its windows in list order (a short last row has wider windows). Up/down go to the adjacent row's window with the closest horizontal center. No resize.
- **`main-stack`**: with n ≤ `mainCount`, an even split across. Otherwise a main area of `ratio` · (L − g) and a side area with the rest, `mainPosition` choosing which comes first; main windows split their area evenly, side windows are stacked (front window picked like `stack`). Cross-axis neighbors are within an area; across the main axis it's the other area's most recently focused window. `resize` on the dividing edge changes `ratio` by Δ / (L − g); `grow` moves the same edge so the focused window's area grows. Once a window has stayed too big for 300 ms, neither area goes below the largest minimum size of its windows (unless both can't fit).

**Applying frames** (`engine/applier.ts`). `moveAndResize` returns `true` even when the app or macOS adjusts the frame, so the applier reads the frame back after each write and keeps the **requested** and **actual** frame per window. It writes only if the layout's frame differs from both by more than 1 pt, and never repeats its last request unless the window moved since, so a window refusing its frame isn't rewritten every pass. It remembers refused sizes, and moves a window that won't shrink back inside the usable rect (otherwise a window mostly past the edge lands on the next display). A `windowMoved` within 1 pt of the actual frame within 1 s of the pass's end is an echo and ignored.

**Raising.** Only stacks need it. The applier raises to match `raiseOrders`, skipping windows already in order (raising in-order windows makes them flash), reading the real order with `hs.window.orderedWindows()` (~9 ms) when it doesn't know it, such as after a reload. Raises are sent 50 ms apart because each app raises asynchronously and simultaneous raises race; a new order replaces pending ones. `raise()` never lifts above the focused window, so floating windows can end up behind tiles.

## Behaviors

**New windows** (`windowCreated` / `windowAllowed`):

1. Windows the filter rejects never arrive. If a title change makes the filter reject a managed window, it's removed.
2. Float it if it matches `floatByDefault`, isn't a standard window (sheets, dialogs, panels) or is fixed-size (its `AXSize` can't be set, such as Xcode's welcome window). The window driver asks once per window and caches the answer; if the check fails it counts as resizable and asks again next time.
3. If it matches a claim in the active profile, insert it by rank on the claim's space. If that's not where it opened, a pass moves it there with the backend, once the mouse button is up (it might be a tab being dragged out). On the native backend, if the claimed desktop is hidden, or the window opened on a hidden desktop, it goes in the carry queue (below). Claims apply only when a window first appears (or on Reset profile); if the claimed desktop doesn't exist, it's unclaimed. A window that floats by default (`floatByDefault`) is sent the same way and keeps floating there, its frame moved along if the display changes; windows that float because they aren't standard (dialogs, sheets) or are fixed-size aren't sent anywhere, so they stay where they opened.
4. Otherwise insert it after the most recently focused window on the space where it opened, or at the end.

Short-lived launch windows (Discord's "Discord Updater", ~1.5 s) are too long to wait out, so they need a `rejectTitles` rule.

**Closed and hidden windows.** `windowDestroyed` (only `id` is readable) removes the entry and prunes `focusHistory`. Since beta.5 the filter also reports windows that vanish silently, within about a minute. Minimized, fullscreen and ⌘H-hidden windows get `hidden` set, keep their index, and come back to it.

**Windows changing desktop.** The filter only rechecks on desktop switches, so every pass checks each window's desktop (0.2 ms per window) and transfers it: to the end of the list, or by rank if a claim there matches. Floating stays floating. Hidden windows are skipped (macOS counts minimized and ⌘H-hidden windows as on every space). Windows assigned to all desktops aren't managed. Nothing transfers while the mouse is down.

**When commands work.** On the space with keyboard focus, on whichever display. Not on a fullscreen app's space, not while frozen, and window commands do nothing for unmanaged windows (or floating ones, for tiled-only commands).

**Float / unfloat.** Float moves the entry to `floating` with `returnIndex`, raises it and gives it its last floating frame or 60% of the usable rect, centered. Unfloat saves the frame and reinserts at `returnIndex` (clamped), or places it as a new window if it never was tiled. Dialogs, sheets and fixed-size windows can't be unfloated (checked at keypress, so a misjudged dialog can be). A floating window moved to another space stays floating but loses its return index and frame.

**Layout commands** (an alert shows the new layout or orientation for a second):

- Cycle: next/previous kind in `layoutCycle`, keeping each kind's params, clearing `previousLayout`. A layout not in the cycle goes to its first.
- Stack toggle: to `stack`, remembering the layout in `previousLayout`, and back. The list is untouched, so toggling back is exact. Survives reloads.
- Flip orientation; flip main (`mainPosition`, `main-stack` only); main count ±1 (`main-stack` only).
- Promote: swap the focused window with the first visible one (with the second if it's already first).
- Reset sizes: put back the config's `ratio` (or 0.5 if the config has another layout). `main-stack` only.

**Mouse resize.** `windowMoved` covers moves, resizes and fullscreen, fires 60-220 ms after release, and also mid-drag whenever the window pauses. So a listen-only `hs.eventtap` watches the left button: from button down until 100 ms after it's up (the app may not have finished its own resize), moved windows are only noted, then handled together. An edge counts as dragged only if the button went down within 20 pt of it (5 pt inside the top edge, since dragging a title bar can resize a tiled window), the mouse moved within the last second before release, and the size changed in that direction. Each drag applies to one window. Dragged edges go to the layout's `resize`, measured from where the layout wanted the edge (not where it was, since an app may have refused). Everything else snaps back. Grow/shrink use a 50 pt step and repeat while held (the only repeating command).

**Snap-back limit.** A window snapped back 3 times within 5 s is logged and left alone until the layout wants a different frame or the user drags it. User drags don't count.

**Moving between spaces and focus.**

- Move to space N (global number, can be on another display): inserted after the target's most recently focused window, claims ignored. If the backend can reach the target (`canMoveWindowTo`: virtual always, native only if it's showing elsewhere), it's moved with `backend.moveWindow` and the view never switches: focus stays with the window if the target is showing elsewhere, else goes to the most recently focused tile left behind. Otherwise (a hidden native desktop) it's carried with `backend.carryWindow`, which shows the target, and the window keeps focus. Passes leave the window alone until the move finishes or 1 s passes (2.5 s for a carry). One carry at a time: move commands do nothing while one is going on, or while the carry queue has windows waiting.

**Carry queue** (native only). When a claimed window (new, or sent by Reset profile or a start from config) or a window being moved back after a display change can't be moved without a switch, it's listed on its target space at once and queued. Passes leave queued windows alone. Starting 200 ms after the first is queued, they're taken one at a time, 200 ms apart: windows on a showing desktop first (so it needs fewer switches), and the window that was focused when the queue started last. If a window's own desktop is hidden, that's shown first (and if it doesn't show within 1.5 s, the window is skipped and that's logged). Then it's moved if the target is showing, or carried. Before a carry it's focused, and the queue waits up to 1 s for that (then tries anyway): the carry presses the mouse on it, so any window in front of it would be dragged instead. Nothing starts while the mouse button is down. A window that closed, hid or got there by itself is dropped, and one whose move fails is logged; either way the next pass lists it where it is. Once the queue is empty, each display goes back to the desktop it was showing and the window that was focused gets focus back, unless that window was carried: then its display stays on its new desktop and it keeps focus, so a new claimed window you just opened takes you with it. Displays changing drop the queue.

- Directional focus and swap use the layout's `neighbor`. With no neighbor that way, both cross to the nearest display in that direction (its showing desktop, the first window reached going that way, nearest across). Swap across displays exchanges list places and desktops. Neither acts on a fullscreen space or an empty desktop (swap would strand a window).
- If the focused window isn't tiled here, directional focus goes to the most recently focused tile, whatever the direction.
- For 300 ms after a command focuses a window, commands treat it as focused (`focus()` settles late, and apps sometimes bring another window forward).
- Every `windowFocused` moves the window to the front of its space's `focusHistory` and schedules a pass (cheap when the layout doesn't depend on focus).
- Dragging a tiled window without resizing snaps it back once the button is up.

**Monitor changes.** The manager freezes when the display set changes, or a pass sees changed displays, or one with no desktops, or a `spaceChange` with a `null` screen (it comes ~150 ms before a display appears). After 500 ms of quiet it matches a profile and adds or removes native desktops to fit it (if the set changed), uses the set's saved spaces or builds them from config, moves windows back to their listed desktops if macOS hasn't (through the carry queue for hidden native desktops; windows whose desktop is gone stay put), treats unlisted windows as new, and runs a pass. If the same displays are still connected (resolution or arrangement change), a pass is enough. A change midway starts over.

**Locking the screen.** Windows can't be read while locked, and after ~30 s the filter reports them all destroyed. The manager freezes from lock until 500 ms after unlock and ignores destroyed/rejected events meanwhile. After unlock it only moves windows that aren't where they were, raises nothing, and removes only windows that are truly gone (not in the filter, on no desktop, unreadable). Every pass checks for those too.

**Spaces menu bar item.** Shows each display's desktops as SF Symbols (numbered squares: faint when hidden, outlined when showing, filled for keyboard focus), with a faint line between displays. Past desktop 50, which has no symbol, it uses text instead (`ICONS_FROM_DESKTOPS` in `adapters/menubar.ts` can raise the threshold for icons): `1 [2] 3 │ [4*] 5`, `[F]` for fullscreen, `*` for focus. The dropdown shows the matched profile, each display's alias and name, and each desktop's layout and window count; a desktop's submenu switches to it or focuses one of its windows (`Manager.showWindow`). It reads only `Manager.displays()`, updated after each pass.

## Space backends

```typescript
interface ScreenInfo {
  uuid: string;
  name: string;
  frame: Rect; // without menu bar and Dock
  fullFrame: Rect;
  desktops: { ref: SpaceRef; number: number }[]; // in order, no fullscreen spaces
  showing: SpaceRef | null; // null for a fullscreen app
}

interface SpaceBackend {
  screens(): ScreenInfo[];
  focusedSpace(): SpaceRef | null;
  desktopsOfWindow(id: number): SpaceRef[];
  fitSpaces?(screenUuid: string, count: number): Promise<void>; // native: adds or removes desktops at the end
  moveWindow(id: number, to: SpaceRef): Promise<void>; // never switches
  canMoveWindowTo(ref: SpaceRef): boolean; // native: if showing; virtual: always
  carryWindow?(id: number, to: SpaceRef): Promise<void>; // native: switches to it
  activate(ref: SpaceRef): void; // starts a switch; the next pass sees it
  canPlaceWindowsOn(ref: SpaceRef): boolean; // native: always; virtual: if showing
}

interface Parking {
  // virtual only
  restoreAll(): void;
  isParkedByMinimizing(id: number): boolean;
  recover(spaces: Record<SpaceRef, SpaceState>, windows: number[]): void;
}
```

### Native (`adapters/native-spaces.ts`)

- **Mapping.** Config space N = the Nth `"desktop"` entry of `screen.spaces` (fullscreen spaces have `desktopNumber: null` and are skipped). Global number = `desktopNumber`, running across displays in `hs.screen.all()` order. Spaces are identified by UUID; IDs can change on reconnect.
- **Reordering** in Mission Control keeps `uuid`, renumbers `desktopNumber` and the shortcuts, and fires no event. Nothing needs to detect it since config is looked up by position each pass.
- **Fitting.** Each display of the matching profile gets as many desktops as it lists spaces (at least one); fullscreen spaces don't count. Open Mission Control once, `await screen.addSpace()` per missing desktop and `space.remove()` per extra one (the last ones), close it: ~50 ms each instead of ~650 ms, no flashing. macOS won't remove the showing desktop, so if an extra one is showing, the last one kept is shown first, with its switch shortcut (`goto()` would open and close Mission Control an extra time, which flashes; it's only the fallback). macOS moves a removed desktop's windows to another desktop of that display, and the next pass transfers them like any moved window. New desktops go at the end (after fullscreen spaces) and renumber later displays, so numbers are re-read. Displays no profile matches are left alone. Only done at startup and on display changes, so a desktop added or deleted in Mission Control stays that way until then.
- **Switching.** `activate` posts the "Switch to Desktop N" shortcut with exactly `switchDesktopMods` via `hs.eventtap` (works with other modifiers held). It lands in 280-380 ms; if no `spaceChange` arrives in ~600 ms, or event posting isn't permitted, it falls back to `space.goto()`, which visibly opens Mission Control (its `spaceChange` comes in ~150-210 ms but its Promise only resolves when Mission Control closes, up to ~1.1 s, so nothing waits on it). The manager reacts to `spaceChange`, which fires exactly once per switch of any kind, and not for switching to a desktop already showing. TWM keybinds that collide with the switch shortcuts aren't bound (`reserved`).
- **Focus on switch.** The shortcut focuses the target's front window, even on another display, but an empty target leaves focus where it was. `windowFocused` and `spaceChange` come in no fixed order, so handlers read `hs.screen.focusedSpace()`. After ⌘-Tab across desktops macOS may refocus another window, so focus settles on the last `windowFocused`.
- **Moving windows.** Since macOS 27.3 apps can't move other apps' windows between desktops, and Hammerspoon 2 dropped `moveToSpace()` and `hs.window.moveToSpaceForID()` after beta.9. So:
  - `moveWindow` only reaches a desktop showing on another display: it sets the window's frame onto that display (`moveBetween` from the display it's on), macOS puts it on the desktop showing there, and the promise resolves once `spacesForID` says so (rejects after 1 s). The move fires `windowMoved`, which the transit ignores.
  - `carryWindow` reaches a hidden desktop, for move-to-N and the carry queue. On another display, it posts that desktop's "Switch to Desktop N" shortcut, waits for it to show, then moves the window by frame. On the window's own display, it drags the window: refuses if the left button is down, raises the window, posts a ⌃⌘ left mouse down in the middle of its visible part (`grabPoint`), waits 50 ms, posts a drag event and the switch shortcut, waits for the switch (up to 1 s) plus 50 ms, posts the mouse up and puts the pointer back. It doesn't wait for the command's keys (MEH) to be let go: the posted events' flags win over keys held down. Holding a window while switching takes it along, as when the user drags it. It rejects if the switch or the window's arrival (1 s) doesn't happen.
  - The mouse watcher (`adapters/mouse.ts`) ignores the left button while a carry posts its events, and for 200 ms after (`withOwnMouseEvents`), so they don't count as the user's drags.
  - Claims and restoring after a display change skip hidden desktops; a pass then lists the window where it is.
- **Focus after a move.** Moving the focused window off a showing desktop can leave focus on Finder's desktop (`focusedWindow()` returns ID 0), so the manager refocuses the moved window unless the user focused something else. A carried window is always focused again, since the switch may have focused the target's front window.
- **Hidden desktops.** A window on a hidden desktop is reachable (`forID`, `allWindows`, `windowsForApp` agree) once an accessibility client has seen it since it opened; frames set on it stick. Cold (e.g. after login), only each app's main/focused window is reachable. So passes lay out hidden desktops too, without raising, retry unreachable windows each pass, and add never-seen windows when their desktop shows. `spacesForID` and `HSSpace.windowIDs()` see every window. `windowIDs()` also lists non-app windows (JankyBorders overlays), which is why only windows the filter reports are managed.

### Virtual (`engine/virtual-spaces.ts`)

Needs only the window driver and the real screens, so it lives in `engine/` and is tested in Node. The manager gets it as both `backend` and `parking`.

- **Spaces.** Ref `"<uuid>:<n>"` from 1. A profile's display has as many spaces as it lists (at least one), an unrecognized one has one, never more or fewer, so there's nothing to fit (no `fitSpaces`). A space the config drops is gone at the next start, and `recover` shows its windows. Global numbers follow the profile's `screens` order, else `hs.screen.all()`.
- **Which window is where** is tracked by the backend: an unseen window goes to the space showing on the display that has most of it (unless parked); one dragged to another display goes to the space showing there.
- **Parking** (`engine/parking.ts`): hidden spaces' windows move past the bottom-right, else bottom-left corner of their display, same size, 1 pt left on it, choosing the first corner no other display would show them on (or the least overlapping), allowing for macOS pulling windows up by up to 64 pt. Frames are remembered and restored on show (inside the display if the original one is gone). `isParked` recognizes a parked frame from geometry alone (no more than a 2 pt sliver on any display), so startup and the native backend can find parked windows without knowing who parked them.
- **Windows that won't park** are minimized instead (logged once per app), and unminimized on show. They keep their layout place. Minimized and ⌘H-hidden windows aren't parked.
- **Switching.** `activate` parks the outgoing space, restores the incoming one and calls `onSwitch` (no `spaceChange` comes); the applier forgets frames and stacking of affected windows; focus goes to the incoming space's most recent window, or to Finder's desktop (`WindowDriver.focusDesktop`) if the space is empty and the focused window was just parked.
- **Commands** act on `focusedSpace()`: the focused window's space if showing, else the showing space where the focused window is, else where the last switch was, else the first display. Hyper R (`restore-all`) shows every parked window on its display's showing space.
- **Focusing a parked window** (⌘-Tab, Dock, menu) shows its space. A focus within 300 ms of a switch hiding its space is ignored (focus catching up). A window shown while its space is hidden is parked again unless it's focused.
- **Forced on a Mac with Spaces**, it uses whichever native desktop each display shows and ignores windows on other native desktops (`spacesForID`), and ignores `spaceChange` except the freeze before a display appears. Don't switch native desktops while using it. Fullscreen apps still get native Spaces.
- **Safety.** Reload leaves windows parked (the next start knows where they belong, so nothing flashes). Quit shows them all, after saving. Startup and thaw park or show windows per their spaces and show any other parked window on its nearest display (`recover`), which covers crashes and configs that dropped a space. The native backend shows every parked window at startup.

**Window driver.** A thin `WindowDriver` over `HSWindow` (`frame`, `moveAndResize`, `focus`, `raise`, `focusDesktop`). It never sets `frame` and always passes duration 0, since since beta.6 both otherwise animate over `hs.window.animationDuration`.

## Persistence

- **What.** One JSON string under `twm.state.v1` in `hs.userdefaults`: the whole `TwmState` (all display sets), the session key, each set's config fingerprint, and on the virtual backend its own `VirtualState` (showing space per display per set, parked frames, windows minimized instead of parked). The virtual state is optional, so either backend loads the other's saved state.
- **When.** `Saver` saves 1 s after the first change since the last save (steady changes can't postpone it), skips identical strings, and doesn't save while frozen. `hs.onShutdown` (the function `startTwm` returns) saves synchronously on every reload path and quit; on `"quit"` it then shows every parked window (`engine/shutdown.ts`). It does nothing until startup has finished, so a quick double reload can't save an empty state. Only a crash loses the last second.
- **Session.** `kern.bootsessionuuid` plus the WindowServer's PID (logout restarts the WindowServer and its window IDs, not the boot). Another session's state is dropped with a log line. If the session can't be read, or the config failed to load, it neither uses nor saves state.
- **Config fingerprint** (`config/fingerprint.ts`): the matching profile's name, each display's alias, spaces' layouts and claims, default layout, plus `floatByDefault` and the window filter with built-in rules. RegExps are written as source and flags. A set whose fingerprint changed starts from config; others keep theirs. Gaps, padding, `peek`, `layoutCycle` and keybinds aren't in it, so changing them keeps state.
- **Starting from saved state.** The lists are kept; everything else is taken from macOS: hidden flags updated, unlisted windows added as new (claims included), the first pass removes gone windows, transfers moved ones and drops spaces of vanished desktops. Windows moved while it wasn't running aren't moved back. Only the currently focused window enters focus history. Different or unsettled displays freeze and thaw as usual; a locked screen (`IOConsoleLocked` in `ioreg -n Root -d1`) starts as if just locked.
- **Validation.** Invalid JSON, wrong shape, unknown layouts or broken invariants drop the state with a Console error, never a crash.
- **Resets.** Reset space (Meh T) restores the focused space's layout and params from config, clears `previousLayout`, and re-places its windows as new (claimed ones by rank, then the rest, oldest first); no window changes space. Reset profile (Hyper T) does that to every space of the connected displays, then sends claimed windows to their spaces, floating-by-default ones included. Both keep hidden flags and `focusHistory`.

## Keybinds

Meh = ⌃⌥⇧, Hyper = ⌃⌥⇧⌘ (`src/constants.ts`). Every named command can be rebound or unbound under `keybinds`. Meh R is taken (reload). Hyper , never reaches Hammerspoon though binding it succeeds.

| Keys                | Command                                | Does                                                  |
| ------------------- | -------------------------------------- | ----------------------------------------------------- |
| Meh H / J / K / L   | `focus-left`, `-down`, `-up`, `-right` | Focus the neighbor, even on another display           |
| Hyper H / J / K / L | `swap-left`, `-down`, `-up`, `-right`  | Swap with the neighbor, even on another display       |
| ⌃ 1-9               | `go-to-space-1` to `-9`                | Go to space N (global numbering)                      |
| Meh 1-9             | `move-to-space-1` to `-9`              | Move the focused window to space N                    |
| Meh F               | `float-toggle`                         | Float / unfloat                                       |
| Meh S               | `stack-toggle`                         | Toggle the stack layout                               |
| Meh , / Meh .       | `layout-previous`, `layout-next`       | Cycle layouts                                         |
| Meh /               | `flip-orientation`                     | Flip orientation                                      |
| Meh M               | `flip-main`                            | Main area to the other side (`main-stack`)            |
| Meh Return          | `promote`                              | Promote to the front of the list                      |
| Meh [ / Meh ]       | `main-count-down`, `main-count-up`     | Fewer / more main windows (`main-stack`)              |
| Meh = / Meh -       | `grow`, `shrink`                       | Grow / shrink the focused window (repeats while held) |
| Meh 0               | `reset-sizes`                          | Back to the config's ratio (`main-stack`)             |
| Meh T               | `reset-space`                          | Reset this space to config                            |
| Hyper T             | `reset-profile`                        | Reset every space of the connected displays           |
| Hyper R             | `restore-all` (virtual only)           | Show every parked window                              |

## Platform facts

Measured during milestones 2, 7 and 9 (macOS 27.0.1, Hammerspoon 2 beta.5 to beta.9, built-in display plus a Sidecar iPad). Worth rechecking after a Hammerspoon update.

- **Typings.** `hammerspoon.d.ts` (symlink into the app bundle) is the most reliable API reference; grep it before trusting the online docs.
- **`windowMoved`** fires ~210 ms after a window's last change; rapid writes coalesce into one event with the final frame; in a pass, all echoes arrive ~210 ms after the last write (up to 445 ms after the first write). It fires mid-drag on pauses and not at all for plain clicks.
- **`moveAndResize`** blocks 30-170 ms per call; returns `true` even when the frame was adjusted (minimum sizes, usable area). Since beta.6 a fixed-size window is moved but not resized.
- **`spaceChange`** fires exactly once per switch (typed, posted, swipe, Mission Control, ⌘-Tab, `goto()`), never when opening Mission Control without switching.
- **Display disconnect**: the display's first desktop disappears and its windows go to the laptop's first; its other desktops move to the end of the laptop's, keeping UUIDs (so a desktop can belong to several sets). Reconnect restores desktops (same UUIDs, the first gets a new ID), windows and frames. `"change"` fires twice, 160-380 ms apart. Rearranging also fires `"change"` twice.
- **Sleep / lock**: every window's frame reads `null` until unlock, with no window events; the filter later reports windows destroyed.
- **Parking**: past left/right edges macOS lets windows go fully; past the bottom it keeps the title bar on screen (31-52 pt; Safari stays put); past the top never works. The read-back frame is already the adjusted one. `windowMoved` fires once per park. No tested app refused (Finder, Safari, Chrome, Discord, Firefox, kitty, WhatsApp, Messages).
- **`hs.onShutdown`** runs with `"reload"` or `"quit"` for every reload path (ConfigReloader, Meh R, `hs2`'s `hs.reload()`, the Console's button) and quit; a `hs.userdefaults.set()` in it reaches disk. Saving 1 MB takes under 3 ms.
- **A build can reload twice**: the freshly loaded config may pick up the build's last file events. Restoring tolerates it.
- **Windowfilter listeners crashed beta.5 while Discord ran**; fixed by beta.7. Discord opens a short-lived updater window on launch.
- **Finder's desktop** can't be focused through Accessibility (its `AXFocused` can't be set), hence `focusDesktop` activates Finder.
- **Carrying a window** (beta.9, macOS 27.0.1, two displays): a ⌃⌘ drag held through a "Switch to Desktop N" shortcut takes the window along, even with MEH still held (Finder, kitty and others alike). The switch lands 275-330 ms after it's posted, and the window is on the new desktop within 10 ms of the mouse up. Waiting for MEH to be let go cost up to 1.2 s, so the TWM doesn't. Across displays, switch then frame move: 360-460 ms in all, and `spacesForID` shows the new desktop within ~110 ms of the frame write.
- **Carrying a window that isn't in front** (beta.9, macOS 27.0.1): raising it just before the press isn't enough. Right after a switch, with other windows over it, the desktop switches but the window stays behind ("macOS didn't take window … along"), seen with Discord and kitty; a later try works if it happens to be in front. Focusing it and waiting for that first is what the carry queue does.
- **Moving other apps' windows between desktops** is refused since macOS 27.3 (`SLSBridgedMoveWindowsToManagedSpaceOperation`; the plain SkyLight calls have ignored other apps' windows since 14.5), per Hammerspoon 2's commit removing `moveToSpace()` (ea55af1). Not measured here: this Mac was on 27.0.1.
- **Removing desktops** (beta.9, macOS 27.0): `space.remove()` works with Mission Control held open by `openMissionControl()`, as `addSpace()` does, so several go in one opening. Switching off a desktop with `goto()` first opens and closes Mission Control separately, which visibly flashes; the switch shortcut doesn't.
- **Fixed-size windows** (beta.9, macOS 27.0.1): `win.axElement().isAttributeSettable("AXSize")` is `false` for Xcode's "Welcome to Xcode" window (a standard window) and for Notification Center widgets, `true` for Firefox, kitty, Messages, Discord and WhatsApp. Some apps might report it settable while refusing every size; not seen yet.
- **"Switch to Desktop N" settings** live in `com.apple.symbolichotkeys` (`AppleSymbolicHotKeys` 118-126, ⌃⌥⌘ mask 1835008) once changed from the default, but whether they're on can't be checked reliably, so the TWM doesn't read them.

## Known limits

- The switch shortcuts cover desktops 1-16 and must each be turned on. ⌃ N without its shortcut, and desktops past 9, fall back to Mission Control.
- A cold window on a hidden native desktop (typically right after login) can't be reached until that desktop shows, so it reflows briefly on switch.
- Apps with minimum sizes or size steps refuse exact frames. Only `main-stack` adapts its split; other layouts let such windows overlap neighbors.
- A layout pass over many windows takes a noticeable fraction of a second (each write blocks).
- Accessibility-disabled apps never reach the filter and stay unmanaged.
- A hung app blocks each Accessibility call for up to `hs.accessibilityTimeout` (set to 1 s); a timed-out write is treated as refused.
- Floating windows can end up behind tiles (`raise()` never lifts above the focused window).
- What the applier learns (refused sizes) isn't saved across reloads.
- Virtual backend: displays stacked vertically weren't tested for parking.
- Native backend: windows reach a hidden desktop only through move-to-N, which shows it. Claims for a hidden desktop don't apply.
- Carrying a window clicks it: an always-on-top window over its middle would be dragged instead, and apps that ignore the ⌃⌘ gesture (it's AppKit's) can't be carried. It also moves the pointer for a moment, and a click of the user's own during it is ignored.

## Debugging

- **Logs**: the Hammerspoon 2 Console, lines prefixed `TWM:` (backend, profile, each display's desktops and layouts, state decisions, conflicts).
- **CLI**: `hs.ipc.start()` is on, so `hs2` can evaluate JS in the running config (`echo 'hs.reload()' | hs2 --no-prompt`).
- **Saved state**: `defaults read hs.userdefaults twm.state.v1`. To clear a bad one, quit Hammerspoon 2, then `defaults delete hs.userdefaults twm.state.v1`.
- **Lost windows on the virtual backend**: Hyper R, or switch `backend` to `"native"` and reload (shows every parked window), or quit Hammerspoon.
- **Tests**: `engine/fake-driver.ts` and `engine/fake-backend.ts` model macOS well enough for most manager behavior; `manager.test.ts` and `manager-virtual.test.ts` are the places to add a regression test.

## History

Each milestone built on the last, engine first because it's testable without Hammerspoon.

1. **Scaffold**: Vitest, separate build tsconfig, ESLint rule keeping `hs` out of `engine/` and `config/`.
2. **API spike**: throwaway probes of the assumptions above on beta.5 (results now in [Platform facts](#platform-facts)).
3. **Pure engine**: replaced a tree-based design with lists and layouts; geometry, layouts, claims, commands, all unit-tested.
4. **Tiling one space**: window driver, frame applier, `Manager`, windowfilter events, snap-back.
5. **Commands**: keybinds and hotkeys, directional focus and swap, float.
6. **Mouse resize**: drag detection and layout `resize`. Removed a `tiles` layout and `main-stack`'s tiled side.
7. **Native Spaces and profiles**: `SpaceBackend`, every desktop on every display, desktop creation, moving windows, display changes, lock handling.
8. **Persistence**: saved state, fingerprint, session, reset commands. Later additions: spaces menu, cross-display focus and swap, flip main.
9. **Virtual backend**: parking, `VirtualSpaces`, recovery, ⌃ 1-9 bound by the TWM on both backends.
10. **JSON config**: `twm.jsonc`, JSONC parser, loader, window aliases, generated schema.

After milestone 10: renamed `wm` to `twm`, made claims plain matchers, and replaced the custom reload watcher with the ConfigReloader Spoon.

## Future work

Planned:

- **Display match rules**: let a `displays` alias be a rule (`{ "builtin": true }`, `{ "name": "LG", "minWidth": 3440 }`) rather than only `{ uuid }`. Only `config/` (aliases and profile matching) should need to change.
- **Drag-to-swap**: dropping a dragged tiled window on another swaps them, instead of snapping back.
- **More layouts**, e.g. spiral or centered main: add to `engine/layouts/` and the registry, a constructor in `config/helpers.ts`, the JSON types (then `npm run gen-schema`), and the fingerprint.

Ideas, not committed to:

- Resizing neighbors live during a drag (today they move on release).
- `resize` rules for `grid` and `stack`.
- Sharing settings between devices' files (home-manager can merge them before writing JSON for now).
- Remembering refused sizes across reloads.

There are no open questions. When a new milestone starts, add any questions that need the user's answer here before breaking it down.
