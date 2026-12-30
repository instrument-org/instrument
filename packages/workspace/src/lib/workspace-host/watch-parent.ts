/**
 * Ends this process once the main process that started it is gone, checked
 * every `intervalMs`, so a main process that crashed or was killed leaves no
 * host behind. Gone is the pid no longer answering a signal check, or, on
 * macOS and Linux, this process having been handed to another parent, which
 * happens the moment its parent ends and is not fooled by the pid being
 * given to a new process. A timer of this process's own, so main's thread
 * stuck in a loop does not hold it up. The timer runs on the thread that
 * called this, so a loop holding that thread holds the check too: the host's
 * watchdog worker runs one of its own for that (`runHostWatchdog`).
 */
export function watchParent({
  exit,
  intervalMs,
  parentPid,
  parentOf = () => process.ppid,
  isAlive = processAnswers,
}: {
  exit: () => void;
  intervalMs: number;
  isAlive?: (pid: number) => boolean;
  parentPid: number;
  parentOf?: () => number;
}): () => void {
  const timer = setInterval(() => {
    const reparented = process.platform !== "win32" && parentOf() !== parentPid;
    if (reparented || !isAlive(parentPid)) {
      clearInterval(timer);
      exit();
    }
  }, intervalMs);
  // The port keeps the process up while main is there; this timer alone
  // must not.
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}

function processAnswers(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: there, and someone else's.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
