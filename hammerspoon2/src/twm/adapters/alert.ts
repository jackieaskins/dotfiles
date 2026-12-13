// Shows messages on screen.

let current: HSUIAlert | undefined;

/**
 * Shows a message for `seconds`, a moment by default, in place of any that's
 * still showing.
 */
export function showAlert(message: string, seconds = 1): void {
  current?.close();
  current = hs.ui.alert(message).duration(seconds).show();
}
