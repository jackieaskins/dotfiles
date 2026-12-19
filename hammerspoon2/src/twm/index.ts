// Public entry point of the window manager.

import { showAlert } from "./adapters/alert";
import { watchEvents } from "./adapters/events";
import { bindHotkeys } from "./adapters/hotkeys";
import { createSpacesMenu } from "./adapters/menubar";
import { watchMouse } from "./adapters/mouse";
import { NativeSpaces } from "./adapters/native-spaces";
import { isScreenLocked, readSession } from "./adapters/session";
import { loadSaved, save } from "./adapters/store";
import { HsWindowDriver } from "./adapters/window-driver";
import { resolveBackend, virtualScreens } from "./config/backend";
import { createMissingDesktops } from "./config/desktops";
import { fingerprint } from "./config/fingerprint";
import { resolveKeybinds, resolveSwitchDesktopMods } from "./config/keybinds";
import {
  displayAlias,
  matchProfile,
  resolveDesktops,
  resolveScreen,
  resolveSpace,
} from "./config/profiles";
import { resolveLayoutCycle, resolveWindowFilter } from "./config/resolve";
import type { TwmConfig } from "./config/schema";
import { FrameApplier } from "./engine/applier";
import type { ScreenInfo, SpaceBackend } from "./engine/backend";
import { plainRect } from "./engine/geometry";
import { Manager } from "./engine/manager";
import { parseState, serializeState } from "./engine/saved-state";
import { Saver } from "./engine/saver";
import { type Running, shutDown, type ShutdownReason } from "./engine/shutdown";
import type { TwmState } from "./engine/state";
import type { BackendKind } from "./engine/types";
import {
  type RealScreen,
  VirtualSpaces,
  type VirtualState,
} from "./engine/virtual-spaces";

export { loadConfig } from "./adapters/config-file";

const MIN_VERSION = "1.0.0-beta.7";

/** How long to wait before a layout pass, so a burst of changes share one. */
const PASS_DELAY_MS = 16;

export interface StartOptions {
  /**
   * False to neither start from the saved state nor save it, such as when the
   * config couldn't be loaded: started from another config, the TWM would save
   * over the state of every display set. Defaults to true.
   */
  useSavedState?: boolean;
}

/**
 * Tiles every desktop on every display, and keeps them tiled. Returns a function
 * for `hs.onShutdown`, which saves the state, and on quitting, shows every
 * parked window.
 */
export function startTwm(
  config: TwmConfig,
  { useSavedState = true }: StartOptions = {},
): (reason: ShutdownReason) => void {
  // Only set once it has started. Until then, saving would replace the state
  // it's about to start from.
  let running: Running = {};
  const stop = (reason: ShutdownReason) => {
    shutDown(reason, running);
  };
  const kind = canStart(config);
  if (kind === null) return stop;

  // Seconds to wait for a hung app, instead of macOS's 6 or so.
  hs.accessibilityTimeout = 1;

  start(config, kind, useSavedState)
    .then((started) => {
      running = started;
    })
    .catch((error: unknown) => {
      logError(`couldn't start: ${String(error)}`);
    });
  return stop;
}

function log(message: string): void {
  console.log(`TWM: ${message}`);
}

function logError(message: string): void {
  console.error(`TWM: ${message}`);
}

/**
 * Starts from the saved state if it can. Returns what saves it from now on, and
 * restores windows on quitting.
 */
async function start(
  config: TwmConfig,
  kind: BackendKind,
  useSavedState: boolean,
): Promise<Running> {
  if (!useSavedState) {
    log("won't use or save the state: the config couldn't be loaded");
  }
  const session = !useSavedState
    ? null
    : await readSession().catch((error: unknown) => {
        logError(
          `won't save the state: couldn't read the session: ${String(error)}`,
        );
        return null;
      });
  const saved = session === null ? {} : loadState(config, session);

  const driver = new HsWindowDriver();
  let virtual: VirtualSpaces | undefined;
  let backend: SpaceBackend;
  if (kind === "virtual") {
    virtual = new VirtualSpaces({
      driver,
      screens: realScreens,
      counts: (uuids) => virtualScreens(config, uuids),
      ...(hs.screen.spacesAvailable() && { isOnOtherDesktop }),
      onSwitch: (ref) => {
        onSwitch?.(ref);
      },
      log,
    });
    if (saved.virtual) virtual.load(saved.virtual);
    if (hs.screen.spacesAvailable()) {
      log(
        "virtual spaces on a Mac with Spaces: don't switch native desktops, " +
          "with macOS's Switch to Desktop shortcuts or otherwise: windows on " +
          "other desktops are ignored",
      );
    }
    backend = virtual;
    // Its spaces come from the config, so there are none to create.
    logScreens(config, backend.screens());
  } else {
    backend = new NativeSpaces(resolveSwitchDesktopMods(config), driver);
    await createDesktops(config, backend);
  }

  // Last, so that it's unlikely to change before `run` listens for that.
  const locked = await readLocked();
  return run({
    config,
    driver,
    backend,
    virtual,
    session,
    saved: saved.state,
    locked,
  });
}

/** Set once the manager exists, to tell it of the virtual backend's switches. */
let onSwitch: ((ref: string) => void) | undefined;

/**
 * Whether a window is on a native desktop that no display is showing, for the
 * virtual backend when it's forced on a Mac with Spaces.
 */
function isOnOtherDesktop(id: number): boolean {
  const spaces = hs.window.spacesForID(id);
  if (spaces.length === 0) return false;
  const showing = hs.screen.all().map((screen) => screen.currentSpace?.id);
  return !spaces.some((space) => showing.includes(space.id));
}

/** The connected displays, for the virtual backend. */
function realScreens(): RealScreen[] {
  return hs.screen.all().map((screen) => ({
    uuid: screen.uuid,
    name: screen.name,
    frame: plainRect(screen.frame),
    fullFrame: plainRect(screen.fullFrame),
  }));
}

/** The saved state, if there is one that still applies. */
function loadState(
  config: TwmConfig,
  session: string,
): { state?: TwmState; virtual?: VirtualState } {
  const json = loadSaved();
  if (json === null) {
    log("no saved state, so starting from config");
    return {};
  }

  const result = parseState(json, session, (displays) =>
    fingerprint(config, displays),
  );
  if (!result.state) {
    const report = result.invalid ? logError : log;
    report(
      `can't use the saved state, so starting from config: ${result.reason}`,
    );
    return {};
  }
  const isRebuilt = Object.keys(result.state.spaces).length === 0;
  log(
    isRebuilt
      ? "the config has changed, so starting from that"
      : "starting from the saved state",
  );
  return result;
}

/** Whether the screen is locked. If that can't be read, assumes it isn't. */
function readLocked(): Promise<boolean> {
  return isScreenLocked().catch((error: unknown) => {
    logError(`couldn't read whether the screen is locked: ${String(error)}`);
    return false;
  });
}

/** Creates any missing desktops, and logs the ones there are. */
async function createDesktops(
  config: TwmConfig,
  backend: SpaceBackend,
): Promise<void> {
  await createMissingDesktops(config, backend, log);
  logScreens(config, backend.screens());
}

interface RunOptions {
  config: TwmConfig;
  driver: HsWindowDriver;
  backend: SpaceBackend;
  /** The same backend, if it's the virtual one. */
  virtual: VirtualSpaces | undefined;
  /** Null if the state isn't saved. */
  session: string | null;
  saved: TwmState | undefined;
  locked: boolean;
}

/**
 * Starts managing windows, once there are enough desktops. Returns what saves
 * the state, unless `session` is null, and what restores windows on quitting.
 */
function run({
  config,
  driver,
  backend,
  virtual,
  session,
  saved,
  locked,
}: RunOptions): Running {
  const filter = hs.windowfilter.create(resolveWindowFilter(config));
  if (!filter) {
    logError("not started: couldn't create the window filter");
    return {};
  }

  const now = () => Date.now();
  const delay = (ms: number, callback: () => void) => {
    hs.timer.doAfter(ms / 1000, callback);
  };
  const saver =
    session === null
      ? undefined
      : new Saver({
          serialize: () =>
            serializeState(
              manager.state,
              session,
              (displays) => fingerprint(config, displays),
              virtual?.save(),
            ),
          write: save,
          delay,
          logError,
        });
  const manager: Manager = new Manager({
    driver,
    backend,
    ...(virtual && { parking: virtual }),
    applier: new FrameApplier(driver, now, delay),
    config,
    resolve: (screens) => resolveDesktops(config, screens),
    layoutCycle: resolveLayoutCycle(config),
    windows: () => filter.windows("created").map(({ id }) => id),
    // Already least recently focused first.
    focusOrder: () => filter.windows("focused").map(({ id }) => id),
    createDesktops: () =>
      virtual ? Promise.resolve() : createDesktops(config, backend),
    schedule: (pass) => {
      delay(PASS_DELAY_MS, pass);
    },
    delay,
    now,
    log,
    alert: showAlert,
    changed: () => {
      saver?.changed();
      menu.update();
    },
    saved,
    locked,
  });

  // Before the first pass, which is the first call to `changed`.
  const menu = createSpacesMenu(manager, {
    driver,
    aliasOf: (uuid) => displayAlias(config, uuid),
    profileOf: (uuids) => matchProfile(config, uuids)?.name ?? null,
  });
  onSwitch = (ref) => {
    manager.switched(ref);
  };
  watchEvents(filter, manager, driver, { isVirtual: virtual !== undefined });
  watchMouse(manager);

  for (const win of filter.windows("created")) driver.remember(win);
  manager.start();
  if (locked) {
    // It may have been unlocked before we were listening.
    void readLocked().then((stillLocked) => {
      if (!stillLocked) manager.unlock();
    });
  }

  const { keybinds, conflicts, reserved } = resolveKeybinds(
    config,
    virtual ? "virtual" : "native",
  );
  for (const group of conflicts) {
    const commands = group.map(({ command }) => command).join(", ");
    logError(`these commands share a key: ${commands}`);
  }
  if (reserved.length > 0) {
    const commands = reserved.map(({ command }) => command).join(", ");
    logError(
      `not bound, since their keys switch desktops (switchDesktopMods): ${commands}`,
    );
  }
  bindHotkeys(keybinds, manager);
  return { saver, ...(virtual && { parking: virtual }) };
}

/**
 * The backend to run on, or null if the TWM can't run. If it can't, logs an
 * error.
 */
function canStart(config: TwmConfig): BackendKind | null {
  if (!hs.appinfo.versionAtLeast(MIN_VERSION)) {
    logError(`not started: needs Hammerspoon ${MIN_VERSION} or later`);
    return null;
  }
  const resolved = resolveBackend(config, {
    spacesAvailable: hs.screen.spacesAvailable(),
    separateSpaces: hs.screen.screensHaveSeparateSpaces(),
  });
  if ("error" in resolved) {
    logError(`not started: ${resolved.error}`);
    return null;
  }
  log(
    `backend: ${resolved.kind}` +
      (config.backend === undefined || config.backend === "auto"
        ? " (auto)"
        : ""),
  );
  return resolved.kind;
}

function logScreens(config: TwmConfig, screens: ScreenInfo[]): void {
  const profile = matchProfile(
    config,
    screens.map(({ uuid }) => uuid),
  );
  log(`profile: ${profile?.name ?? "none"}`);
  for (const { uuid, desktops } of screens) {
    const screen = resolveScreen(config, profile, uuid);
    const layouts = desktops.map(
      ({ number }, index) =>
        `${String(number)} (${resolveSpace(screen, index).layout})`,
    );
    log(
      `${screen.alias ?? `unrecognized display ${uuid}`}: ` +
        `desktops ${layouts.join(", ")}`,
    );
  }
}
