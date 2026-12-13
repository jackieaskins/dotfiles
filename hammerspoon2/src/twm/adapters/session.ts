// Reads what macOS is doing that `hs` has no functions for.

/**
 * A key for the login session, which window IDs last as long as. It's the boot
 * and the WindowServer's process, since that restarts on logout. Rejects if it
 * can't be read.
 */
export async function readSession(): Promise<string> {
  const { stdout } = await hs.task.shell(
    "/usr/sbin/sysctl -n kern.bootsessionuuid && /usr/bin/pgrep -x WindowServer",
    {},
  );
  return stdout.trim();
}

/** Whether the screen is locked. Rejects if it can't be read. */
export async function isScreenLocked(): Promise<boolean> {
  const { stdout } = await hs.task.shell("/usr/sbin/ioreg -n Root -d1", {});
  return stdout.includes('"IOConsoleLocked" = Yes');
}
