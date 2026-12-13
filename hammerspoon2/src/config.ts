import { MEH } from "./constants";
import { loadConfig, startTwm } from "./twm";

// ------------------------------------------------------------------ //
//                               Reload                               //
// ------------------------------------------------------------------//

// Reloads when a .js file in the config directory changes, such as on a
// rebuild. `npm run build` deletes compiled/ first, so only reload once the entry
// point exists.
const entryPoint = `${hs.appinfo.configDir}/compiled/config.js`;
hs.spoons
  .use("ConfigReloader", {
    source: "cmsj/Spoons2",
    start: true,
    config: { debounce: 0.5, onReload: () => hs.fs.exists(entryPoint) },
  })
  // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call
  .then((reloader) => reloader?.whilePaused(() => hs.spoons.updateAll()))
  .catch((err: unknown) => {
    console.error("Could not start ConfigReloader:", err);
  });

hs.hotkey.bind(MEH, "r", () => {
  hs.reload();
});

// ---------------------------------------------------------------- //
//                            Dark Mode                             //
// ---------------------------------------------------------------- //

function handleDarkModeChange(interfaceStyle: "light" | "dark") {
  hs.fs.write("~/.appearance", interfaceStyle, true);
  hs.task
    .shell("/bin/zsh -lc 'tmux source ~/.tmux.conf'", {})
    .catch(() => null);
}

handleDarkModeChange(hs.hostinfo.interfaceStyle());
hs.hostinfo.on("interfaceStyle", (value) => {
  if (value === "dark" || value === "light") {
    handleDarkModeChange(value);
  }
});

// ------------------------------------------------------------------ //
//                           Window Manager                           //
// ------------------------------------------------------------------ //

// Usually a symlink to this device's own config. Reload (Meh R) after editing it.
const twmConfig = loadConfig(`${hs.appinfo.configDir}/twm.jsonc`);

// Called before every reload, and before quitting.
hs.onShutdown = startTwm(twmConfig.config, {
  useSavedState: twmConfig.loaded,
});

// ------------------------------------------------------------------ //
//                                Misc                                //
// ------------------------------------------------------------------ //

hs.ipc.start();
hs.ui.alert("Hammerspoon2 loaded!").show();
