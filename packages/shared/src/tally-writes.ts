/** How often what was written is said, where that was a lot. */
export const WRITES_EVERY_MS = 10 * 60 * 1000;
/** The least written since it was last asked that is worth saying. */
const WORTH_SAYING_BYTES = 20_000_000;

/**
 * What was written to disk since it was last asked, by name, so a log shows
 * what heavy writing was of.
 */
export function tallyWrites() {
  let tally = new Map<string, { bytes: number; times: number }>();
  return {
    add(name: string, bytes: number): void {
      const { bytes: before, times } = tally.get(name) ?? {
        bytes: 0,
        times: 0,
      };
      tally.set(name, { bytes: before + bytes, times: times + 1 });
    },
    /** What was written, the most first, and starts over; none for a little. */
    take(): string | undefined {
      const rows = [...tally].toSorted(([, a], [, b]) => b.bytes - a.bytes);
      tally = new Map();
      const total = rows.reduce((sum, [, { bytes }]) => sum + bytes, 0);
      if (total < WORTH_SAYING_BYTES) {
        return undefined;
      }
      const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
      return `wrote ${megabytes(total)} in ${(WRITES_EVERY_MS / 60_000).toString()}m: ${rows
        .map(
          ([name, { bytes, times }]) =>
            `${name} ${times.toString()}x ${megabytes(bytes)}`,
        )
        .join(", ")}`;
    },
  };
}
