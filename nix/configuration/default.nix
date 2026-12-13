{
  config,
  pkgs,
  inputs,
  lib,
  customLoginItems,
  ...
}:
{
  system = {

    # Used for backwards compatibility, please read the changelog before changing.
    # darwin-rebuild changelog
    stateVersion = 6;
    configurationRevision = inputs.self.rev or inputs.self.dirtyRev or null;

    defaults = {
      finder = {
        AppleShowAllFiles = true;
        # “icnv” = Icon view, “Nlsv” = List view, “clmv” = Column View, “Flwv” = Gallery View
        FXPreferredViewStyle = "Nlsv";
      };

      loginwindow.GuestEnabled = false;

      # Ctrl+Cmd drag to move a window from anywhere on it
      NSGlobalDomain.NSWindowShouldDragOnGesture = true;
    };

    keyboard = {
      enableKeyMapping = true;
      remapCapsLockToControl = true;
    };

    activationScripts.postActivation.text =
      let
        loginItems = [
          "/Applications/Firefox.app"
          "/Applications/Hammerspoon 2.app"
          "/Applications/Rocket.app"
          "/Applications/kitty.app"
          "/Applications/Vorssaint.app"
        ]
        ++ customLoginItems;
      in
      lib.strings.concatMapStringsSep "\n" (path: ''
        osascript -e '
          tell application "System Events" to make login item at end with properties { name: "${path}", path: "${path}", hidden: true }
        '
      '') loginItems;
  };

  nix = {
    settings = {
      experimental-features = "nix-command flakes";
      trusted-users = [ config.system.primaryUser ];
    };

    nixPath = [ "nixpkgs=${inputs.nixpkgs}" ];
    gc.automatic = true;

    package = pkgs.nixVersions.latest;
  };

  nixpkgs = {
    hostPlatform = "aarch64-darwin";
    config.allowUnfree = true;
  };

  programs.zsh.enable = true;

  homebrew = {
    enable = true;

    onActivation = {
      cleanup = "zap";
      autoUpdate = true;
      upgrade = true;
    };

    brews = [ "node" ];

    casks = [
      "claude-code"
      "firefox"
      "karabiner-elements"
      "kitty@nightly"
      "sf-symbols"
      "vscodium"
    ];
  };

  security.pam.services.sudo_local = {
    touchIdAuth = true;
    reattach = true;
  };

  imports = [
    ./hammerspoon2.nix
    ./nix-plist-manager.nix
    ./rocket.nix
    ./vorssaint.nix
  ];
}
