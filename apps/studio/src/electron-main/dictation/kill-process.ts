/**
 * Ends a process at once, one that catches or never gets to a polite signal
 * included: the speech engine catches SIGTERM, which is what Electron's own
 * `kill` sends off Windows. On Windows SIGKILL ends a process as abruptly.
 */
export function killProcess(child: {
  kill: () => unknown;
  pid?: number | undefined;
}): void {
  if (child.pid === undefined) {
    child.kill();
    return;
  }
  try {
    process.kill(child.pid, "SIGKILL");
  } catch {
    // It ended first.
  }
}
