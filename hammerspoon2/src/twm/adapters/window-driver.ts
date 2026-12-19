// The window driver for real windows.

import type { WindowDriver, WindowSnapshot } from "../engine/driver";
import { plainRect } from "../engine/geometry";
import type { HiddenReason } from "../engine/space";
import type { Rect } from "../engine/types";

const FINDER = "com.apple.finder";

export class HsWindowDriver implements WindowDriver {
  // `forID()` occasionally misses a window, so keep the ones events hand over.
  private readonly known = new Map<number, HSWindow>();
  // A window's resizability doesn't change, and each check is an AX call.
  private readonly resizable = new Map<number, boolean>();

  /** Keeps a window from an event, so that it can always be found. */
  remember(win: HSWindow): void {
    this.known.set(win.id, win);
  }

  /** Drops a window that has closed. */
  forget(id: number): void {
    this.known.delete(id);
    this.resizable.delete(id);
  }

  snapshot(id: number): WindowSnapshot | null {
    const win = this.find(id);
    // A remembered window may have closed, which leaves it with no frame.
    if (!win?.frame) return null;

    const app = win.application;
    const hidden = hiddenReason(win);
    return {
      id,
      bundleID: app?.bundleID ?? null,
      appName: app?.name ?? "",
      title: win.title ?? "",
      isStandard: win.isStandard,
      isResizable: this.isResizable(win),
      ...(hidden && { hidden }),
    };
  }

  getFrame(id: number): Rect | null {
    const frame = this.find(id)?.frame;
    return frame ? plainRect(frame) : null;
  }

  setFrame(id: number, { x, y, w, h }: Rect): boolean {
    // The 0 turns off animation. While a window animates, its frame reads as
    // the one it's heading for, so reading it back wouldn't show adjustments.
    const frame = new HSRect(x, y, w, h);
    return this.find(id)?.moveAndResize(frame, 0) ?? false;
  }

  stackingOrder(): number[] {
    return hs.window
      .orderedWindows()
      .map(({ id }) => id)
      .reverse();
  }

  minimize(id: number): boolean {
    return this.find(id)?.minimize() ?? false;
  }

  unminimize(id: number): boolean {
    return this.find(id)?.unminimize() ?? false;
  }

  raise(id: number): void {
    this.find(id)?.raise();
  }

  focus(id: number): boolean {
    return this.find(id)?.focus() ?? false;
  }

  focusDesktop(): boolean {
    const finder = hs.application.matchingBundleID(FINDER);
    if (!finder) return false;
    const hasWindow = hs.window
      .allWindows()
      .some(
        (win) =>
          win.application?.bundleID === FINDER &&
          win.isStandard &&
          !win.isMinimized,
      );
    return !hasWindow && finder.setFrontmost();
  }

  focused(): number | null {
    return hs.window.focusedWindow()?.id ?? null;
  }

  private isResizable(win: HSWindow): boolean {
    let resizable = this.resizable.get(win.id);
    if (resizable === undefined) {
      try {
        resizable = win.axElement().isAttributeSettable("AXSize");
      } catch {
        // Unsure, so let it tile. Ask again next time.
        return true;
      }
      this.resizable.set(win.id, resizable);
    }
    return resizable;
  }

  private find(id: number): HSWindow | null {
    return this.known.get(id) ?? hs.window.forID(id);
  }
}

function hiddenReason(win: HSWindow): HiddenReason | undefined {
  if (win.isFullscreen) return "fullscreen";
  if (win.isMinimized) return "minimized";
  if (!win.isVisible) return "app-hidden";
  return undefined;
}
