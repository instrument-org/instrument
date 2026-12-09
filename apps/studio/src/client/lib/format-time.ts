/**
 * Whole seconds as `12s`, `3m 12s` or `1h 4m`, the one form the app gives a
 * duration. Past an hour the seconds go. `ticking` keeps a zero last unit
 * (`3m 0s`), so a time read while it counts never drops a unit for a second.
 */
function formatSeconds(total: number, ticking: boolean): string {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return minutes > 0 || ticking
      ? `${hours.toString()}h ${minutes.toString()}m`
      : `${hours.toString()}h`;
  }
  if (minutes > 0) {
    return seconds > 0 || ticking
      ? `${minutes.toString()}m ${seconds.toString()}s`
      : `${minutes.toString()}m`;
  }
  return `${seconds.toString()}s`;
}

/** How long something took: `340ms`, `12s`, `4m`, `3m 12s`, `1h 4m`. */
export function formatDuration(durationMs: number): string {
  const seconds = Math.round(durationMs / 1000);
  return seconds < 1
    ? `${Math.round(durationMs).toString()}ms`
    : formatSeconds(seconds, false);
}

/**
 * How long something has been going, or how long is left, read while it
 * counts: `0s`, `12s`, `3m 0s`, `3m 12s`, `1h 4m`. Whole seconds, rounded
 * down, so it ticks over as each one passes.
 */
export function formatElapsed(durationMs: number): string {
  return formatSeconds(Math.max(0, Math.floor(durationMs / 1000)), true);
}
