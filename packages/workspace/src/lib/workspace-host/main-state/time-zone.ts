/**
 * The computer's time zone as main reads it. Chromium follows a change of
 * the system's zone in main, and not in the host, which keeps the zone it
 * read as it started until told this one (`followTimeZone`).
 */
export interface TimeZoneState {
  /** An IANA name, `America/Chicago`. */
  timeZone: string;
}

function timeZoneHere(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `TimeZoneState` as this process reads it now. */
export function timeZoneStateOf(): TimeZoneState {
  return { timeZone: timeZoneHere() };
}

/**
 * Has this process take `zone` as its time zone, for `Intl` and `Date`
 * alike, where it reads another. Node reads the zone again only when
 * `process.env.TZ` is assigned or deleted: on Windows it takes the zone
 * from the value assigned and keeps it once `TZ` is deleted, and on macOS
 * and Linux deleting it reads the system's zone again, which is `zone`.
 * Deleting it leaves no `TZ` for the programs the process starts.
 */
export function followTimeZone(zone: string): void {
  if (timeZoneHere() === zone) {
    return;
  }
  process.env.TZ = zone;
  delete process.env.TZ;
}
