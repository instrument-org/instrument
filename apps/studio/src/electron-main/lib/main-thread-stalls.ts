import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import { heldMs } from "@instrument-org/shared/process-holds";
import { constants, PerformanceObserver } from "node:perf_hooks";

import {
  describeStack,
  type MainStack,
  STALL_MS,
  TICK_MS,
} from "./main-thread-stacks";

const log = createScopedLogger("mainThread");

/**
 * How long a late tick waits before it is judged, so the freeze watchdog,
 * which checks every second, has counted a hold the tick spans.
 */
const HOLD_SETTLED_MS = 1_500;

/** How far back garbage collections are remembered for a stall to be read against. */
const COLLECTIONS_KEPT_MS = 60_000;

/** How many times something held the main thread since launch, how long in all, and the longest once. */
export type HoldTally = { count: number; longestMs: number; totalMs: number };

/** A tally to add each hold's length to as it is logged, and read back. */
export function createHoldTally() {
  const tally: HoldTally = { count: 0, longestMs: 0, totalMs: 0 };
  return {
    add: (ms: number) => {
      tally.count += 1;
      tally.totalMs += Math.round(ms);
      tally.longestMs = Math.max(tally.longestMs, Math.round(ms));
    },
    read: (): HoldTally => ({ ...tally }),
  };
}

/** Every stall logged since launch (`watchMainThreadStalls`). */
const stalls = createHoldTally();

/** The stalls logged since launch: how many, how long in all, and the longest. */
export function stallsSinceLaunch(): HoldTally {
  return stalls.read();
}

/** RPC procedures in flight now, by call, so two calls of one path count twice. */
const running = new Map<symbol, string>();
/**
 * Every procedure that started or settled since the last tick: the moments a
 * handler's own code runs on this thread. A handler that blocks in a
 * synchronous call has usually settled by the time the late tick runs, so
 * what is in flight then would leave out the one that stalled, and a call
 * merely waiting on the network would be named beside every stall it spans.
 */
let ranSinceTick = new Set<string>();

/**
 * Records an RPC call for the stall log while it runs, for the RPC handler's
 * `clientInterceptors`. A stream counts until it is handed back, not for as
 * long as it stays open.
 */
export async function trackRPCForStalls<T>(options: {
  next: () => Promise<T>;
  path: readonly string[];
}): Promise<T> {
  const call = Symbol();
  const path = options.path.join(".");
  running.set(call, path);
  ranSinceTick.add(path);
  try {
    return await options.next();
  } finally {
    running.delete(call);
    ranSinceTick.add(path);
  }
}

/**
 * Whether a window of the app has the keyboard, since when on
 * `performance.now()`'s clock, and how long none had before that.
 */
type Front = { isFront: boolean; since: number; wasBackMs?: number };

let front: Front = { isFront: false, since: performance.now() };

/** Records the app coming to the front or leaving it, for the stall log. */
export function noteAppInFront(isFront: boolean) {
  if (isFront === front.isFront) {
    return;
  }
  const now = performance.now();
  front = isFront
    ? { isFront, since: now, wasBackMs: now - front.since }
    : { isFront, since: now };
}

/**
 * Logs a warning whenever the main thread goes `STALL_MS` or more without
 * getting to its timers, naming the RPC procedures that ran meanwhile, what
 * the thread and the process did across the stall (`describeMeasures`), and
 * the stack the freeze watchdog's worker took during it (`stackOf`, asked
 * with what `onTick` gave back). `onStall` runs after each line.
 *
 * The main thread is also the one that hands every click and key to the
 * windows, so a stall here is a window that does not answer, even when the
 * renderer is free. Measured as the lateness of a repeating timer, which
 * reads the thread's CPU time and the process's memory each time and costs
 * nothing more between stalls. A sleeping computer is not a stall: the time
 * the whole process was held (`heldMs`) is left out of a late tick, each hold
 * once. That covers full sleeps and a Mac's dark wakes alike: the power
 * monitor's `suspend` and `resume` never mark a dark wake, and a process
 * started during one never sees a `suspend` at all. `onTick` runs on every
 * tick, late or not, as the freeze watchdog's heartbeat.
 */
export function watchMainThreadStalls({
  onStall,
  onTick,
  stackOf,
}: {
  onStall: () => void;
  onTick: () => number;
  stackOf: (beats: number) => MainStack | undefined;
}) {
  let last = performance.now();
  let lastCpu = process.threadCpuUsage();
  let lastRss = process.memoryUsage.rss();
  /** Held time already taken out of a late tick, so each hold is taken once. */
  let claimed = heldMs();
  const collectedWithin = watchGarbageCollection();
  const timer = setInterval(() => {
    const beats = onTick();
    const now = performance.now();
    const cpu = process.threadCpuUsage();
    const rss = process.memoryUsage.rss();
    const from = last;
    const cpuMs =
      (cpu.user + cpu.system - lastCpu.user - lastCpu.system) / 1_000;
    const grew = rss - lastRss;
    const late = now - last - TICK_MS;
    last = now;
    lastCpu = cpu;
    lastRss = rss;
    const ran = ranSinceTick;
    ranSinceTick = new Set();
    if (late < STALL_MS) {
      return;
    }
    const during = describeStall(ran, running.values());
    const judge = setTimeout(() => {
      const held = Math.min(late, Math.max(0, heldMs() - claimed));
      claimed += held;
      const stalled = late - held;
      if (stalled >= STALL_MS) {
        const measures = describeMeasures({
          collected: collectedWithin(from, now),
          cpuMs,
          front,
          grew,
          now,
          ranMs: now - from - held,
          rss,
        });
        log.warn(
          `Main thread stalled for ${Math.round(stalled)}ms`,
          `${during}; ${measures}; ${describeStack(stackOf(beats))}`,
        );
        stalls.add(stalled);
        onStall();
      }
    }, HOLD_SETTLED_MS);
    judge.unref();
  }, TICK_MS);
  timer.unref();
}

/**
 * Names what ran during a stall apart from what was only in flight across
 * it, since a call awaiting a reply holds no thread.
 */
export function describeStall(ran: Set<string>, inFlight: Iterable<string>) {
  const waiting = [...new Set(inFlight)].filter((path) => !ran.has(path));
  const during = ran.size > 0 ? `during ${[...ran].join(", ")}` : "outside RPC";
  return waiting.length > 0
    ? `${during} (in flight: ${waiting.join(", ")})`
    : during;
}

/** A garbage collection's time on the main thread, on `performance.now()`'s clock. */
type Collection = { end: number; major: boolean; start: number };

/**
 * Remembers the main thread's recent garbage collections, and gives back a
 * way to ask how much of a stretch they took. The observer runs only when a
 * collection has happened.
 */
function watchGarbageCollection() {
  let recent: Collection[] = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const detail: unknown = "detail" in entry ? entry.detail : undefined;
      recent.push({
        end: entry.startTime + entry.duration,
        major:
          typeof detail === "object" &&
          detail !== null &&
          "kind" in detail &&
          detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR,
        start: entry.startTime,
      });
    }
    const oldest = performance.now() - COLLECTIONS_KEPT_MS;
    if (recent[0] && recent[0].end < oldest) {
      recent = recent.filter((collection) => collection.end >= oldest);
    }
  }).observe({ entryTypes: ["gc"] });
  return (from: number, to: number) => collectedBetween(recent, from, to);
}

/** How long the collections ran between `from` and `to`, and how much of that was major ones. */
export function collectedBetween(
  collections: readonly Collection[],
  from: number,
  to: number,
) {
  let ms = 0;
  let majorMs = 0;
  for (const collection of collections) {
    const within =
      Math.min(collection.end, to) - Math.max(collection.start, from);
    if (within <= 0) {
      continue;
    }
    ms += within;
    if (collection.major) {
      majorMs += within;
    }
  }
  return { majorMs, ms };
}

/**
 * What was measured across a stall, as `key=value` words: the main thread's
 * CPU time as a share of the time the process could run (`ranMs`), garbage
 * collection inside the stall, the process's resident memory after it and how
 * much that grew during it, and how long the app had been at the front or
 * away from it when the stall ended.
 */
export function describeMeasures(stall: {
  collected: { majorMs: number; ms: number };
  cpuMs: number;
  front: Front;
  grew: number;
  now: number;
  ranMs: number;
  rss: number;
}) {
  const cpu =
    stall.ranMs > 0
      ? Math.min(100, Math.round((100 * stall.cpuMs) / stall.ranMs))
      : 0;
  const major =
    stall.collected.majorMs >= 1
      ? ` gcMajor=${Math.round(stall.collected.majorMs)}ms`
      : "";
  const length = shortDuration(Math.max(0, stall.now - stall.front.since));
  const wasBack =
    stall.front.wasBackMs === undefined
      ? ""
      : ` wasBack=${shortDuration(stall.front.wasBackMs)}`;
  const place = stall.front.isFront
    ? `front=${length}${wasBack}`
    : `back=${length}`;
  return `cpu=${cpu}% gc=${Math.round(stall.collected.ms)}ms${major} rss=${megabytes(stall.rss)}MB grew=${megabytes(stall.grew)}MB ${place}`;
}

function megabytes(bytes: number) {
  return Math.round(bytes / (1024 * 1024));
}

/** A length of time in its largest fitting unit: `340ms`, `12s`, `7m`, `3h5m`. */
function shortDuration(ms: number) {
  if (ms < 1_000) {
    return `${Math.floor(ms)}ms`;
  }
  const seconds = Math.floor(ms / 1_000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h${minutes % 60}m`;
}
