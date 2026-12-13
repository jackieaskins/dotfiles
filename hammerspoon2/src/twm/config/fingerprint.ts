// Detects config changes that the saved state doesn't have.

import { displayUuids } from "../engine/state";
import { matchProfile, resolveScreen } from "./profiles";
import { resolveWindowFilter } from "./resolve";
import type { TwmConfig } from "./schema";

/**
 * A string that changes when a set of displays should be rebuilt from config.
 * `displays` is its key, from `displaySet`; it needn't be connected.
 *
 * Only what new spaces and windows depend on counts. The rest, such as gaps and
 * keybinds, isn't in the state, so it applies without a rebuild.
 */
export function fingerprint(config: TwmConfig, displays: string): string {
  const uuids = displayUuids(displays);
  const profile = matchProfile(config, uuids);
  const screens = uuids.map((uuid) => {
    const { alias, screen, settings } = resolveScreen(config, profile, uuid);
    return {
      uuid,
      alias,
      spaces: screen?.spaces,
      defaultLayout: settings.defaultLayout,
    };
  });
  const { floatByDefault } = config;
  const windowFilter = resolveWindowFilter(config);
  return JSON.stringify(
    // Claims' IDs have the profile's name in them.
    { profile: profile?.name, screens, floatByDefault, windowFilter },
    regExpAsText,
  );
}

/** For `JSON.stringify`, which would turn any RegExp into `{}`. */
function regExpAsText(_key: string, value: unknown): unknown {
  return value instanceof RegExp ? { regExp: String(value) } : value;
}
