// Reads the TWM's config, `twm.jsonc`. Checking and converting it is in
// `config/`, where the tests reach it.

import { fromJson } from "../config/from-json";
import { parseJsonc } from "../config/jsonc";
import type { TwmConfig } from "../config/schema";
import { showAlert } from "./alert";

const ALERT_SECONDS = 4;

export interface LoadedConfig {
  config: TwmConfig;
  /** False if the file couldn't be used, and `config` is empty. */
  loaded: boolean;
}

/**
 * Reads, checks and converts the config at `path`. If it can't be used, logs
 * every error to the Console, shows an alert, and gives an empty config: no
 * profiles, so every display is unrecognized.
 */
export function loadConfig(path: string): LoadedConfig {
  const errors = readConfig(path);
  if (!Array.isArray(errors)) return { config: errors, loaded: true };

  const name = basename(path);
  for (const error of errors) console.error(`${name}: ${error}`);
  showAlert(`Couldn't load ${name}; the Console says why`, ALERT_SECONDS);
  return { config: { displays: {}, profiles: [] }, loaded: false };
}

/** The config, or its errors. */
function readConfig(path: string): TwmConfig | string[] {
  if (!hs.fs.exists(path)) return [`no ${basename(path)} at ${path}`];
  const text = hs.fs.read(path);
  if (text === null) {
    const why = hs.fs.lastError?.message ?? "unknown error";
    return [`couldn't read ${path}: ${why}`];
  }
  const parsed = parseJsonc(text);
  if ("error" in parsed) return [parsed.error];
  const converted = fromJson(parsed.value);
  return "errors" in converted ? converted.errors : converted.config;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
