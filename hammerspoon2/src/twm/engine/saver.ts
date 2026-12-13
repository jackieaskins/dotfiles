// Saves the state as it changes, but not too often.

/** How long after a change to save it, along with any others until then. */
const SAVE_MS = 1000;

export interface SaverOptions {
  /** The string to save, as of now. */
  serialize: () => string;
  write: (json: string) => void;
  /** Waits before a call, in milliseconds. */
  delay: (ms: number, callback: () => void) => void;
  logError: (message: string) => void;
}

export class Saver {
  /** Set while a save is due, to something new for each. */
  private due?: symbol;
  private lastSaved?: string;

  constructor(private readonly options: SaverOptions) {}

  /**
   * Soon, saves the state. That's a set time after the first change since the
   * last save, so that steady changes can't put it off.
   */
  changed(): void {
    if (this.due) return;
    const due = Symbol();
    this.due = due;
    this.options.delay(SAVE_MS, () => {
      if (this.due === due) this.flush();
    });
  }

  /** Saves the state now, unless it's the same as last time. */
  flush(): void {
    const { logError, serialize, write } = this.options;
    this.due = undefined;
    try {
      const json = serialize();
      if (json === this.lastSaved) return;
      write(json);
      this.lastSaved = json;
    } catch (error) {
      logError(`couldn't save the state: ${String(error)}`);
    }
  }
}
