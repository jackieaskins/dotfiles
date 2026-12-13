// Matches the config's profiles to the connected displays, and finds the config
// for each display and desktop.

import type { ScreenInfo, SpaceRef } from "../engine/backend";
import { buildClaims, type Claim } from "../engine/claims";
import { type ResolvedSettings, resolveSettings } from "./resolve";
import type {
  LayoutConfig,
  ProfileConfig,
  ScreenConfig,
  TwmConfig,
} from "./schema";

export interface ResolvedScreen {
  /** Undefined, like `screen`, for an unrecognized display. */
  alias?: string;
  screen?: ScreenConfig;
  settings: ResolvedSettings;
}

/** The config for a desktop, which comes from where it is now. */
export interface DesktopConfig {
  /** Its initial layout. */
  layout: LayoutConfig;
  settings: ResolvedSettings;
  /** Its own claims only. */
  claims: Claim[];
}

/**
 * The first profile whose displays are exactly the connected ones, given by
 * UUID in any order.
 */
export function matchProfile(
  config: TwmConfig,
  uuids: string[],
): ProfileConfig | undefined {
  const connected = new Set(uuids);
  return config.profiles.find((profile) => {
    const wanted = new Set(
      profileScreens(config, profile).map(({ uuid }) => uuid),
    );
    return (
      wanted.size === connected.size &&
      [...wanted].every((uuid) => connected.has(uuid))
    );
  });
}

/**
 * The alias a display has in `displays`, whichever profile matched. Undefined
 * if it has none.
 */
export function displayAlias(
  config: TwmConfig,
  uuid: string,
): string | undefined {
  return Object.entries(config.displays).find(
    ([, display]) => display.uuid === uuid,
  )?.[0];
}

/**
 * A display's config. `profile` is the one that matched; if none did, every
 * display is unrecognized, even one with an alias.
 */
export function resolveScreen(
  config: TwmConfig,
  profile: ProfileConfig | undefined,
  uuid: string,
): ResolvedScreen {
  const found =
    profile &&
    profileScreens(config, profile).find((display) => display.uuid === uuid);
  return {
    alias: found?.alias,
    screen: found?.screen,
    settings: resolveSettings(config, profile, found?.screen),
  };
}

/**
 * The initial layout of one of a display's desktops. `desktopIndex` counts them
 * from 0.
 */
export function resolveSpace(
  { screen, settings }: ResolvedScreen,
  desktopIndex: number,
): LayoutConfig {
  return screen?.spaces.at(desktopIndex)?.layout ?? settings.defaultLayout;
}

export interface ResolvedDesktops {
  desktops: Map<SpaceRef, DesktopConfig>;
  /** The profile's claims in config order, even for desktops it's missing. */
  claims: Claim[];
}

/** The config for every desktop of the connected displays. */
export function resolveDesktops(
  config: TwmConfig,
  screens: ScreenInfo[],
): ResolvedDesktops {
  const profile = matchProfile(
    config,
    screens.map(({ uuid }) => uuid),
  );
  const claims = buildClaims(config).filter(
    (claim) => claim.profile === profile?.name,
  );
  const desktops = new Map(
    screens.flatMap(({ uuid, desktops }) => {
      const resolved = resolveScreen(config, profile, uuid);
      const { alias, settings } = resolved;
      return desktops.map(({ ref }, index): [SpaceRef, DesktopConfig] => [
        ref,
        {
          layout: resolveSpace(resolved, index),
          settings,
          claims: claims.filter(
            (claim) => claim.screen === alias && claim.space === index,
          ),
        },
      ]);
    }),
  );
  return { desktops, claims };
}

/**
 * The displays a profile is for, in the order they're written under
 * `screens`. Object keys keep that order unless they're integer-like, and
 * aliases are names.
 */
export function profileScreens(
  config: TwmConfig,
  profile: ProfileConfig,
): { alias: string; uuid: string; screen: ScreenConfig }[] {
  return Object.entries(profile.screens).flatMap(([alias, screen]) =>
    screen ? [{ alias, uuid: config.displays[alias].uuid, screen }] : [],
  );
}
