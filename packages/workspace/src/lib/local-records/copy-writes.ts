import ms from "ms";

import { type CopyWrite } from "./records-copy";

/** How often the copier says what it wrote, where that was a lot. */
export const WRITES_EVERY_MS = ms("10 minutes");
/** The least written since it last said so that the copier says. */
const WORTH_SAYING_BYTES = 20_000_000;

/**
 * What the copies wrote to disk since it was last asked, by why and by the
 * kind of file, so a log shows what heavy writing was of.
 */
export function tallyWrites() {
  let tally = new Map<string, { bytes: number; times: number }>();
  return {
    add({ bytes, kind, why }: CopyWrite): void {
      const key = `${why} ${kind}`;
      const { bytes: before, times } = tally.get(key) ?? { bytes: 0, times: 0 };
      tally.set(key, { bytes: before + bytes, times: times + 1 });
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
      return `wrote ${megabytes(total)} in ${ms(WRITES_EVERY_MS)}: ${rows
        .map(
          ([key, { bytes, times }]) => `${key} ${times}x ${megabytes(bytes)}`,
        )
        .join(", ")}`;
    },
  };
}
