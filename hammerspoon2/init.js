const entryPoint = `${hs.appinfo.configDir}/compiled/config.js`;

if (hs.fs.exists(entryPoint)) {
  require("./compiled/config.js");
} else {
  // Not built yet: say so, and keep the reload key so a build can be loaded
  const message =
    "Hammerspoon 2 config isn't built. Run `npm ci && npm run build` in ~/.config/Hammerspoon2, then press ⌃⌥⇧ R.";
  console.error(message);
  hs.ui.alert(message).duration(10).show();
  hs.hotkey.bind(["option", "shift", "ctrl"], "r", () => {
    hs.reload();
  });
}
