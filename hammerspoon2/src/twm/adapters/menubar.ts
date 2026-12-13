// A menu bar item showing every display's desktops, which switches between
// them. It goes through the manager, so it works with any space backend.

import type { WindowDriver } from "../engine/driver";
import type { Manager } from "../engine/manager";
import {
  FOCUS_MARK,
  menuEntries,
  type MenuEntry,
  menuTitle,
  titleGroups,
} from "../engine/space-menu";
import { drawTitleIcons } from "./title-icons";

/**
 * The title is drawn as icons once there are at least this many desktops, and
 * is text before then. 1 always uses icons; raise it to use them only when the
 * text would get long. It's text anyway if a desktop has no icon.
 */
const ICONS_FROM_DESKTOPS = 1;

export interface SpacesMenu {
  /** Updates the title from the manager's last pass. */
  update: () => void;
}

export interface SpacesMenuOptions {
  driver: WindowDriver;
  /** A display's alias, which the dropdown shows before its name. */
  aliasOf: (uuid: string) => string | undefined;
  /** The profile matching these displays, by UUID. Null if none does. */
  profileOf: (uuids: string[]) => string | null;
}

/** Adds the item to the menu bar. Call `update` after each pass. */
export function createSpacesMenu(
  manager: Manager,
  { driver, aliasOf, profileOf }: SpacesMenuOptions,
): SpacesMenu {
  const item = hs.menubar.create();
  item.setTooltip("Spaces");

  // Passes are frequent, so only draw the title again when it changes.
  let drawn = "";
  const update = () => {
    const screens = manager.displays();
    const focused = manager.focusedSpace();
    const groups = titleGroups(screens, focused);
    const key = JSON.stringify(groups);
    if (key === drawn) return;
    drawn = key;

    const count = groups.flat().length;
    const icons = count >= ICONS_FROM_DESKTOPS ? drawTitleIcons(groups) : null;
    item.setIcon(icons);
    // Not null, which the title shows as the text "null".
    item.title = icons ? "" : menuTitle(screens, focused);
  };
  item.setMenu(() => {
    // Focus can move to another display without a pass, e.g. to an empty
    // desktop, so catch up here too.
    update();
    const screens = manager.displays();
    return menuEntries(screens, {
      profile: profileOf(screens.map(({ uuid }) => uuid)),
      aliasOf,
      spaces: manager.state.spaces,
      describe: (id) => driver.snapshot(id),
      focusedSpace: manager.focusedSpace(),
    }).map((entry) => toMenuItem(entry, manager));
  });
  update();
  return { update };
}

function toMenuItem(entry: MenuEntry, manager: Manager): HSMenuItem {
  switch (entry.kind) {
    case "separator":
      return { title: "-" };
    case "header":
      return { title: entry.title, disabled: true };
    case "desktop": {
      const shortcut =
        entry.shortcut === undefined ? {} : { shortcut: entry.shortcut };
      const activate = () => {
        manager.activate(entry.ref);
      };
      const title = `${entry.isFocused ? `  ${FOCUS_MARK} ` : "    "}${entry.title}`;
      if (!entry.windows) {
        return { title, checked: entry.isShowing, ...shortcut, fn: activate };
      }
      // An item with a submenu can't be chosen, so switching goes in it.
      return {
        title,
        checked: entry.isShowing,
        menu: [
          {
            title: `Switch to ${entry.name}`,
            ...shortcut,
            disabled: entry.isShowing,
            fn: activate,
          },
          { title: "-" },
          ...entry.windows.map(({ id, label, tooltip }) => ({
            title: label,
            ...(tooltip === undefined ? {} : { tooltip }),
            fn: () => {
              manager.showWindow(id);
            },
          })),
        ],
      };
    }
  }
}
