// Matching windows against config matchers.

import type { WindowMatcher } from "../config/schema";

/** What a matcher needs to know about a window. */
export interface WindowInfo {
  bundleID: string | null;
  appName: string;
  title: string;
}

/**
 * Whether `win` matches: `app` is its bundle ID, or its app name if it has no
 * bundle ID, and `title`, if given, is its whole title or a RegExp found in it.
 */
export function matchesWindow(
  matcher: WindowMatcher,
  win: WindowInfo,
): boolean {
  if (matcher.app !== (win.bundleID ?? win.appName)) return false;

  const { title } = matcher;
  if (title === undefined) return true;
  if (typeof title === "string") return win.title === title;
  // Unlike `test`, `search` ignores `lastIndex`, so a RegExp with the `g` flag
  // gives the same answer every time.
  return win.title.search(title) !== -1;
}
