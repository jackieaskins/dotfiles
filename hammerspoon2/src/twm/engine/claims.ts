// Standing claims: which space a window belongs on, according to the config.

import type { TwmConfig, WindowMatcher } from "../config/schema";
import { matchesWindow, type WindowInfo } from "./match";

/** A window matcher in a space's config. Matching windows go to its space. */
export interface Claim {
  /** `<profile>/<screen>/<space>/<rank>`; stable while the config is. */
  id: string;
  matcher: WindowMatcher;
  profile: string;
  /** The screen's display alias. */
  screen: string;
  /** Index in the screen's spaces. */
  space: number;
  /** Position in that space's list of windows. */
  rank: number;
}

/** Every claim in the config, in config order. */
export function buildClaims(config: TwmConfig): Claim[] {
  return config.profiles.flatMap(({ name: profile, screens }) =>
    Object.entries(screens).flatMap(([screen, screenConfig]) =>
      (screenConfig?.spaces ?? []).flatMap(({ windows }, space) =>
        windows.map((matcher, rank) => ({
          id: [profile, screen, space, rank].join("/"),
          matcher,
          profile,
          screen,
          space,
          rank,
        })),
      ),
    ),
  );
}

/** The first of the claims that matches `win`. */
export function findClaim(claims: Claim[], win: WindowInfo): Claim | undefined {
  return claims.find(({ matcher }) => matchesWindow(matcher, win));
}

/** Whether `win` should float when it first appears. */
export function isFloatByDefault(config: TwmConfig, win: WindowInfo): boolean {
  return (config.floatByDefault ?? []).some((matcher) =>
    matchesWindow(matcher, win),
  );
}
