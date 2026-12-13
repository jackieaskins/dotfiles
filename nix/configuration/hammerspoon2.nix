{ lib, ... }:
let
  # macOS virtual keycodes for the number row (not sequential)
  keycodes = [
    18
    19
    20
    21
    23
    22
    26
    28
    25
  ];
  option = 524288;
  control = 262144;
  command = 1048576;
  modifiers = command + control + option;
in
{
  homebrew.casks = [ "hammerspoon/tap/hammerspoon2" ];

  system.defaults.CustomUserPreferences = {
    "com.apple.symbolichotkeys" = {
      AppleSymbolicHotKeys = lib.listToAttrs (
        lib.imap0 (i: keycode: {
          # 118-126: Switch to Desktop 1-9
          name = toString (118 + i);
          value = {
            enabled = true;
            value = {
              type = "standard";
              # [ ascii ('1'..'9'), keycode, modifiers ]
              parameters = [
                (49 + i)
                keycode
                modifiers
              ];
            };
          };
        }) keycodes
      );
    };
  };
}
