// Keeps the saved state. `defaults read hs.userdefaults twm.state.v1` shows it.

/** The version is that of the state's shape. */
const KEY = "twm.state.v1";

/** The string last saved, or null if there isn't one. */
export function loadSaved(): string | null {
  const value: unknown = hs.userdefaults.get(KEY);
  return typeof value === "string" ? value : null;
}

export function save(json: string): void {
  hs.userdefaults.set(KEY, json);
}
