// Chooses where spaces come from, and how many the virtual backend makes.

import type { BackendKind } from "../engine/types";
import { matchProfile, profileScreens } from "./profiles";
import type { TwmConfig } from "./schema";

/** What macOS offers, from `hs.screen`. */
export interface SpacesSupport {
  spacesAvailable: boolean;
  separateSpaces: boolean;
}

export type ResolvedBackend = { kind: BackendKind } | { error: string };

/**
 * The backend to run on. `"auto"` picks native only if Spaces are available
 * and separate. A forced `"native"` that can't run is an error, so that the
 * TWM doesn't start rather than quietly using virtual spaces.
 */
export function resolveBackend(
  config: TwmConfig,
  { spacesAvailable, separateSpaces }: SpacesSupport,
): ResolvedBackend {
  const backend = config.backend ?? "auto";
  if (backend === "virtual") return { kind: "virtual" };
  if (backend === "auto") {
    return { kind: spacesAvailable && separateSpaces ? "native" : "virtual" };
  }
  if (!spacesAvailable) return { error: "Spaces aren't available" };
  if (!separateSpaces) {
    return {
      error:
        'turn on "Displays have separate Spaces" in System Settings → ' +
        "Desktop & Dock",
    };
  }
  return { kind: "native" };
}

export interface VirtualScreen {
  uuid: string;
  /** How many virtual spaces it has, at least one. */
  spaces: number;
}

/**
 * The connected displays in the order their virtual spaces are numbered, with
 * how many each has. If a profile matches, its displays go in the order they're
 * listed under `screens`, each with as many spaces as it lists. Otherwise they
 * keep the order of `uuids` (`hs.screen.all()`'s), with one each.
 */
export function virtualScreens(
  config: TwmConfig,
  uuids: string[],
): VirtualScreen[] {
  const profile = matchProfile(config, uuids);
  if (!profile) return uuids.map((uuid) => ({ uuid, spaces: 1 }));
  return profileScreens(config, profile).map(({ uuid, screen }) => ({
    uuid,
    spaces: Math.max(1, screen.spaces.length),
  }));
}
