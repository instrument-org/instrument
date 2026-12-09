import ms from "ms";

// How far back the speed looks. Long enough that one slow chunk doesn't swing
// the time left from minutes to an hour, short enough to follow a network that
// really did get slower.
export const RATE_WINDOW_MS = ms("20 seconds");

// The least quiet that reads as waiting for the network. A feed that reports
// coarsely (the Windows bridge reports once per whole percent) can go longer
// than this between reports on a slow line, so `waitAfterMs` stretches it to a
// few of the gaps seen so far.
export const WAIT_AFTER_MS = ms("20 seconds");

type Sample = { at: number; transferred: number };

/**
 * A download's speed from the bytes it has reported over the last
 * `RATE_WINDOW_MS`, and how long a pause has to last before it counts as
 * waiting for the network.
 */
export function createDownloadRate() {
  let samples: Sample[] = [];

  return {
    add(at: number, transferred: number) {
      // Fewer bytes than last time is a download that started again.
      const last = samples.at(-1);
      if (last && transferred < last.transferred) {
        samples = [];
      }
      samples.push({ at, transferred });
      // Keeps the newest sample at or before the window's start, so reports
      // further apart than the window still give a speed.
      const start = at - RATE_WINDOW_MS;
      const firstInside = samples.findIndex((sample) => sample.at > start);
      if (firstInside > 1) {
        samples = samples.slice(firstInside - 1);
      }
    },
    /** Bytes a second, or undefined until two reports a second apart. */
    bytesPerSecond(): number | undefined {
      const first = samples[0];
      const last = samples.at(-1);
      if (!first || !last || last.at - first.at < ms("1 second")) {
        return undefined;
      }
      return (
        ((last.transferred - first.transferred) * 1000) / (last.at - first.at)
      );
    },
    reset() {
      samples = [];
    },
    waitAfterMs() {
      const first = samples[0];
      const last = samples.at(-1);
      if (!first || !last || samples.length < 2) {
        return WAIT_AFTER_MS;
      }
      const gap = (last.at - first.at) / (samples.length - 1);
      return Math.max(WAIT_AFTER_MS, gap * 3);
    },
  };
}
