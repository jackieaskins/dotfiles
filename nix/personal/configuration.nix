{ pkgs, ... }:
{
  environment.systemPackages = [
    pkgs.mas
    pkgs.qmk
  ];

  homebrew.casks = [
    "discord"
    "gimp"
    "iina"
    "keycastr"
    "logitune"
    "nordvpn"
    "virtualbuddy"
    "whatsapp"
  ];

  system.defaults.dock.persistent-apps = [
    "/System/Applications/Apps.app"
    "/System/Applications/Notes.app"
    "/System/Applications/FaceTime.app"
    "/Applications/WhatsApp.app"
    "/System/Applications/Messages.app"
    "/System/Applications/Music.app"
    "/Applications/kitty.app"
    "/Applications/Firefox.app"
  ];
}
