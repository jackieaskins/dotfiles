{
  config,
  lib,
  pkgs,
  ...
}:
let
  dir = "${config.home.homeDirectory}/dotfiles/hammerspoon2";
in
{
  home.file = {
    "dotfiles/hammerspoon2/hammerspoon.d.ts".source =
      config.lib.file.mkOutOfStoreSymlink "/Applications/Hammerspoon 2.app/Contents/Resources/hammerspoon.d.ts";

    "dotfiles/hammerspoon2/twm.jsonc".source =
      config.lib.custom.mkCustomSymlink "hammerspoon2/twm.jsonc";

    ".config/Hammerspoon2".source = config.lib.custom.mkDotfilesSymlink "hammerspoon2";
  };

  # Compile the TypeScript config on every switch, so new installs and updates
  # always run the current source. Hammerspoon reloads itself on a rebuild.
  home.activation.buildHammerspoon2 = lib.hm.dag.entryAfter [ "linkGeneration" ] ''
    export PATH="${pkgs.nodejs}/bin:$PATH"
    cd ${lib.escapeShellArg dir}
    # npm ci only when dependencies are missing or the lockfile changed
    if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
      run npm ci --no-audit --no-fund
    fi
    run npm run build
  '';
}
