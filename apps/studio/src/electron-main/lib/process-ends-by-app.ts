/** What the workspace's host process is named, with a space and the workspace's local id after. */
export const HOST_SERVICE_NAME = "Instrument Workspace";

/**
 * The utility processes the app is ending itself, by the name each was
 * forked with (`serviceName`), from its kill until Chromium tells of the
 * end: the crash diagnostics log such an end without filing it as a crash
 * (`registerCrashDiagnostics`), since whoever killed it says why.
 */
const ending = new Set<string>();

/** The app is killing the process forked as `name`. */
export function noteEndByApp(name: string): void {
  ending.add(name);
}

/**
 * Whether the app killed the process forked as `name` that just ended, and
 * forgets it either way, so the next process forked by that name is told
 * of afresh.
 */
export function takeEndByApp(name: string): boolean {
  return ending.delete(name);
}
