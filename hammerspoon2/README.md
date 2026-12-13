# Hammerspoon 2 config

My [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2) config, written in TypeScript. Its main part is a tiling window manager (the TWM) that arranges the windows on every desktop and display. Developer docs are in [`docs/twm.md`](docs/twm.md).

## Install

1. Install Hammerspoon 2 (1.0.0-beta.7 or later), and give it **Accessibility** access in System Settings → Privacy & Security. Allow it to send keystrokes too, if macOS asks.
2. Put this repo at `~/.config/Hammerspoon2`, then build it. With the dotfiles' home-manager config, every switch does this for you; otherwise run:

   ```sh
   npm ci
   npm run build
   ```

   If the config isn't built, Hammerspoon shows an alert saying so.

3. Create `twm.jsonc` in that folder (see [Configure](#configure)), and launch Hammerspoon 2.

Rebuilding reloads Hammerspoon by itself. To reload by hand, press **⌃⌥⇧ R**.

## macOS settings

In System Settings → Desktop & Dock → Mission Control:

- Turn on **Displays have separate Spaces**.
- Turn off **Automatically rearrange Spaces based on most recent use**.

In System Settings → Keyboard → Keyboard Shortcuts → Mission Control, change each **Switch to Desktop N** shortcut to **⌃⌥⌘ N**, and turn each one on. macOS adds the shortcut for a new desktop turned off, so check this again after adding desktops.

If you'd rather not use macOS Spaces, set `"backend": "virtual"` in the config. The TWM then keeps its own spaces on one desktop per display, and you should turn the "Switch to Desktop" shortcuts off.

## Configure

`twm.jsonc` is JSON that allows comments and trailing commas. Point `$schema` at `twm.schema.json` in this folder, and your editor will offer completion and flag mistakes. A small example:

```jsonc
{
  "$schema": "/Users/you/.config/Hammerspoon2/twm.schema.json",
  "gaps": { "inner": 8 },
  "padding": { "top": 8, "right": 8, "bottom": 8, "left": 8 },
  "displays": {
    "laptop": { "uuid": "37D8832A-2D66-02CA-B9F7-8F30A301B230" },
  },
  "windows": {
    "browser": { "app": "org.mozilla.firefox" },
    "terminal": { "app": "com.mitchellh.ghostty" },
  },
  "profiles": [
    {
      "name": "laptop-only",
      "screens": {
        "laptop": {
          "spaces": [
            { "layout": "main-stack", "windows": ["browser", "terminal"] },
            { "layout": { "layout": "stack", "orientation": "vertical" } },
          ],
        },
      },
    },
  ],
}
```

- A **profile** applies when exactly its displays are connected. Without one, every desktop still tiles, with the default layout.
- To find a display's UUID, reload and look in the Hammerspoon Console for `TWM: unrecognized display <uuid>`.
- Each entry in `spaces` is a desktop, in order. Windows that match its `windows` list open there, in that order. Apps are named by bundle ID; `osascript -e 'id of app "Firefox"'` prints one.
- The layouts are `main-stack` (one main window, with the rest stacked beside it), `grid` and `stack` (an accordion).
- `floatByDefault` lists windows that shouldn't tile, and `keybinds` changes or removes shortcuts.

Nothing watches the config file, so reload (⌃⌥⇧ R) after editing it. If the file has a mistake, an alert says so and the Hammerspoon Console lists each error. Until you fix it, nothing is arranged by the config.

## Keys

Meh is ⌃⌥⇧ and Hyper is ⌃⌥⇧⌘.

| Keys                | Action                                          |
| ------------------- | ----------------------------------------------- |
| Meh H / J / K / L   | Focus the window left / down / up / right       |
| Hyper H / J / K / L | Swap with the window in that direction          |
| ⌃ 1-9               | Go to desktop N (numbered across all displays)  |
| Meh 1-9             | Move the focused window to desktop N            |
| Meh F               | Float or tile the focused window                |
| Meh S               | Toggle the stack layout                         |
| Meh , / Meh .       | Previous / next layout                          |
| Meh /               | Flip the layout's orientation                   |
| Meh M               | Move the main area to the other side            |
| Meh Return          | Make the focused window the main one            |
| Meh [ / Meh ]       | Fewer / more main windows                       |
| Meh = / Meh -       | Grow / shrink the focused window                |
| Meh 0               | Undo resizing                                   |
| Meh T / Hyper T     | Reset this desktop / every desktop to config    |
| Hyper R             | Show every hidden window (virtual backend only) |
| Meh R               | Reload Hammerspoon                              |

In `main-stack`, you can also resize by dragging the edge between the main window and the stack. Other drags snap back.

The menu bar item shows your desktops. Click it to switch desktops or jump to a window.

## Troubleshooting

- **Something's off:** look in the Hammerspoon Console for lines starting with `TWM:`.
- **⌃ N doesn't switch desktops:** check the "Switch to Desktop N" shortcuts above.
- **Windows went missing on the virtual backend:** press Hyper R, or quit Hammerspoon, which shows them all.
- **Layout stuck in a bad state:** press Hyper T. To clear everything the TWM remembers, quit Hammerspoon 2, then run `defaults delete hs.userdefaults twm.state.v1`.
- **An app shouldn't be managed:** add it under `windowFilter.apps` in the config with the value `false`.
