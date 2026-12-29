/** What the workspace's host process is named, with the workspace's local id and the number of its run after, each after a space. */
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
 * forgets it.
 */
export function takeEndByApp(name: string): boolean {
  return ending.delete(name);
}
