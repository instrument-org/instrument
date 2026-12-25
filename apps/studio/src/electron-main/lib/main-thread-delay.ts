import { createScopedLogger } from "@/electron-main/lib/electron-logger";

const log = createScopedLogger("mainThread");

/** How often the thread is sampled while a window of the app is in front. */
export const SAMPLE_MS = 8;

/** How often a line is logged. */
const REPORT_MS = 60_000;

/** How long after a chat's transcript last changed an agent counts as working. */
const AGENT_WORKING_MS = 1_000;

/**
 * How often, at most, the host tells the sampler a transcript changed: well
 * inside `AGENT_WORKING_MS`, so a sample taken while an agent streams still
 * counts as working, and few enough a second that a streaming chat costs
 * main almost nothing to follow.
 */
export const AGENT_WORK_NOTE_MS = 250;

/**
 * A sample later than this is the computer asleep or the process held, which
 * the stall monitor accounts for, and is left out here.
 */
const HELD_MS = 10_000;

/** A minute with fewer samples than this says nothing and logs nothing. */
const FEWEST_SAMPLES = 100;

/**
 * How late the thread got to a timer, over one stretch: the share of samples
 * at least half a 60 Hz frame late, a whole frame late and three frames
 * late, and the lateness in milliseconds at the median, the 95th and 99th
 * percentile and the worst.
 */
export type DelaySummary = {
  max: number;
  over16: number;
  over50: number;
  over8: number;
  p50: number;
  p95: number;
  p99: number;
  samples: number;
};

/** Summarizes one stretch's samples, each a lateness in milliseconds. */
export function summarizeDelay(late: readonly number[]): DelaySummary {
  const sorted = [...late].sort((a, b) => a - b);
  const at = (share: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
  const over = (ms: number) =>
    sorted.length === 0
      ? 0
      : sorted.filter((sample) => sample >= ms).length / sorted.length;
  return {
    max: sorted.at(-1) ?? 0,
    over16: over(16),
    over50: over(50),
    over8: over(8),
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    samples: sorted.length,
  };
}

/** One summary as the log line writes it. */
export function describeDelay(name: string, summary: DelaySummary) {
  const ms = (value: number) => `${Math.round(value)}ms`;
  const share = (value: number) => `${(value * 100).toFixed(1)}%`;
  return `${name} n=${summary.samples} p50=${ms(summary.p50)} p95=${ms(summary.p95)} p99=${ms(summary.p99)} max=${ms(summary.max)} over8=${share(summary.over8)} over16=${share(summary.over16)} over50=${share(summary.over50)}`;
}

/**
 * Logs once a minute how late the main thread got to a timer that runs every
 * `SAMPLE_MS`, apart for the samples taken while an agent was working and
 * the ones taken while none was. The stall monitor names a thread that was
 * gone for a quarter second; this measures the delays under that, which a
 * page being scrolled or typed in shows as dropped frames, since the main
 * thread is the one that hands every wheel turn, key and network request to
 * the in-app browser's pages.
 *
 * It samples only while a window of the app is in front (`setInFront`), so
 * an app in the background wakes for nothing. `noteAgentWork` is called on
 * each change to a chat's transcript.
 */
export function watchMainThreadDelay() {
  let quiet: number[] = [];
  let working: number[] = [];
  let agentWorkedAt = -Infinity;
  let sampler: NodeJS.Timeout | undefined;

  const report = setInterval(() => {
    const parts = [
      { late: quiet, name: "quiet" },
      { late: working, name: "agent" },
    ]
      .filter(({ late }) => late.length >= FEWEST_SAMPLES)
      .map(({ late, name }) => describeDelay(name, summarizeDelay(late)));
    quiet = [];
    working = [];
    if (parts.length > 0) {
      log.info(`Main thread delay: ${parts.join("; ")}`);
    }
  }, REPORT_MS);
  report.unref();

  return {
    noteAgentWork() {
      agentWorkedAt = performance.now();
    },
    setInFront(isFront: boolean) {
      if (isFront === (sampler !== undefined)) {
        return;
      }
      if (!isFront) {
        clearInterval(sampler);
        sampler = undefined;
        return;
      }
      let last = performance.now();
      sampler = setInterval(() => {
        const now = performance.now();
        const late = Math.max(0, now - last - SAMPLE_MS);
        last = now;
        if (late < HELD_MS) {
          (now - agentWorkedAt < AGENT_WORKING_MS ? working : quiet).push(late);
        }
      }, SAMPLE_MS);
      sampler.unref();
    },
  };
}
