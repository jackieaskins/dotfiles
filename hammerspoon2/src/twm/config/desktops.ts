// Creates the desktops that the config has spaces for.

import type { SpaceBackend } from "../engine/backend";
import { matchProfile, resolveScreen } from "./profiles";
import type { TwmConfig } from "./schema";

/**
 * Adds desktops to each display that has fewer than the matching profile has
 * spaces for it. Never rejects: a failure is logged, and the rest carry on.
 *
 * Only for startup and when displays change. Otherwise, a desktop removed in
 * Mission Control would come straight back.
 */
export async function createMissingDesktops(
  config: TwmConfig,
  backend: SpaceBackend,
  log: (message: string) => void,
): Promise<void> {
  const before = backend.screens();
  const profile = matchProfile(
    config,
    before.map(({ uuid }) => uuid),
  );
  if (!profile) return;

  // One at a time, since adding desktops uses Mission Control.
  for (const { uuid, desktops } of before) {
    const { alias, screen } = resolveScreen(config, profile, uuid);
    if (!screen || desktops.length >= screen.spaces.length) continue;
    try {
      await backend.ensureSpaces(uuid, screen.spaces.length);
    } catch (error) {
      log(`couldn't add desktops to ${alias ?? uuid}: ${String(error)}`);
    }
  }

  // Read once they've all been added, since each one renumbers those after it.
  const after = backend.screens().flatMap(({ desktops }) => desktops);
  const known = before.flatMap(({ desktops }) =>
    desktops.map(({ ref }) => ref),
  );
  const added = after.filter(({ ref }) => !known.includes(ref));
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
