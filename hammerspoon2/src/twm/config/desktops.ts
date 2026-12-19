// Gives each display as many desktops as the config has spaces for.

import type { SpaceBackend } from "../engine/backend";
import { matchProfile, resolveScreen } from "./profiles";
import type { TwmConfig } from "./schema";

/**
 * Adds or removes desktops so that each display of the matching profile has as
 * many as the profile lists spaces for it (at least one). Displays no profile
 * matches are left alone. Never rejects: a failure is logged, and the rest
 * carry on. Does nothing on a backend that can't (virtual spaces always fit).
 *
 * Only for startup and when displays change. Otherwise, a desktop added or
 * removed in Mission Control would be undone straight away.
 */
export async function fitDesktops(
  config: TwmConfig,
  backend: SpaceBackend,
  log: (message: string) => void,
): Promise<void> {
  if (!backend.fitSpaces) return;
  const before = backend.screens();
  const profile = matchProfile(
    config,
    before.map(({ uuid }) => uuid),
  );
  if (!profile) return;

  // One at a time, since adding and removing desktops uses Mission Control.
  for (const { uuid, desktops } of before) {
    const { alias, screen } = resolveScreen(config, profile, uuid);
    if (!screen) continue;
    const wanted = Math.max(1, screen.spaces.length);
    if (desktops.length === wanted) continue;
    try {
      await backend.fitSpaces(uuid, wanted);
    } catch (error) {
      log(
        `couldn't ${desktops.length < wanted ? "add desktops to" : "remove desktops from"} ` +
          `${alias ?? uuid}: ${String(error)}`,
      );
    }
  }

  // Read once they've all changed, since each one renumbers those after it.
  const after = backend.screens().flatMap(({ desktops }) => desktops);
  const known = before.flatMap(({ desktops }) => desktops);
  const removed = known.filter(
    ({ ref }) => !after.some((desktop) => desktop.ref === ref),
  );
  if (removed.length > 0) {
    log(`removed ${formatDesktops(removed.map(({ number }) => number))}`);
  }

  const added = after.filter(
    ({ ref }) => !known.some((desktop) => desktop.ref === ref),
  );
  if (added.length === 0) return;
  // Shortcuts go by number, so the new ones are the last, wherever the new
  // desktops are.
  const shortcuts = added.map((_, i) => after.length - added.length + i + 1);
  log(
    `added ${formatDesktops(added.map(({ number }) => number))}. In System Settings ` +
      "→ Keyboard → Keyboard Shortcuts → Mission Control, check that the " +
      `shortcuts for ${formatDesktops(shortcuts)} are on`,
  );
}

function formatDesktops(numbers: number[]): string {
  return `desktop${numbers.length === 1 ? "" : "s"} ${numbers.join(", ")}`;
}
