/**
 * Time this computer was awake, for every duration the agent reads or is
 * limited by. Nothing runs while the computer sleeps, but the wall clock and
 * Node's timers keep counting, so a span across a sleep would read as work.
 *
 * One tick every half minute notes the time; a gap between ticks well past
 * that is a sleep. That catches every kind the platform has, macOS's dark
 * wakes included, where the system's own sleep and wake events are not sent.
 * A sleep's edges are known to within a tick. An event loop blocked for over
 * a minute reads as a sleep too.
 */

const TICK_MS = 30_000;

/** How far past a tick the next may run late before the gap counts as a sleep. */
const LATE_MS = 60_000;

/** Sleeps remembered, oldest dropped first: a day's worth and then some. */
const MAX_SLEEPS = 200;

/** A stretch this computer slept, as epoch ms. */
export type Sleep = { end: number; start: number };

const sleeps: Sleep[] = [];
let lastTick: number | undefined;
let ticker: NodeJS.Timeout | undefined;

/** Starts the tick, once per process. */
export function startAwakeClock(): void {
  if (ticker !== undefined) {
    return;
  }
  lastTick = Date.now();
  ticker = setInterval(() => {
    noteTick(Date.now());
  }, TICK_MS);
  ticker.unref();
}

/** Records a tick at `now`, and the sleep before it when the gap says so. */
export function noteTick(now: number): void {
  if (lastTick !== undefined && now - lastTick > TICK_MS + LATE_MS) {
    sleeps.push({ end: now, start: lastTick });
    if (sleeps.length > MAX_SLEEPS) {
      sleeps.shift();
    }
  }
  lastTick = now;
}

/** Stops the tick and forgets every sleep, for tests. */
export function resetAwakeClock(): void {
  clearInterval(ticker);
  ticker = undefined;
  sleeps.length = 0;
  lastTick = undefined;
}

/**
 * The sleeps that overlap `from` to `to`, clipped to that span. Notes a tick
 * first, so a caller that runs on waking, before the clock's own tick has,
 * still sees the sleep just ended.
 */
export function sleepsBetween(from: number, to: number): Sleep[] {
  if (lastTick !== undefined) {
    noteTick(Date.now());
  }
  return sleeps.flatMap((sleep) => {
    const start = Math.max(sleep.start, from);
    const end = Math.min(sleep.end, to);
    return end > start ? [{ end, start }] : [];
  });
}

/** How long this computer was awake from `from` to `to`, in ms. */
export function awakeMs(from: number, to: number): number {
  const slept = sleepsBetween(from, to).reduce(
    (total, sleep) => total + sleep.end - sleep.start,
    0,
  );
  return Math.max(0, to - from - slept);
}
