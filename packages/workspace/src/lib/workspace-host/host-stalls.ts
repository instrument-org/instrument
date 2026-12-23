import { heldMs } from "@instrument-org/shared/process-holds";
import {
  describeStack,
  STALL_MS,
  type ThreadStack,
  TICK_MS,
} from "@instrument-org/shared/thread-stacks";
import {
  describeMemory,
  describeStall,
  watchGarbageCollection,
} from "@instrument-org/shared/thread-stalls";

import { callsSinceTick } from "./host-rpc-interceptors";

/**
 * How long a late tick waits before it is judged, so the host's watchdog,
 * which checks every second, has counted a hold of the whole process the
 * tick spans.
 */
const HOLD_SETTLED_MS = 1_500;

/**
 * Logs a warning whenever the host's thread goes `stallMs` or more without
 * getting to its timers, naming the calls its ports served meanwhile
 * (`trackCallsForStalls`), the thread's CPU time as a share of the stall,
 * the garbage collection and memory across it (`describeMemory`), and the
 * stack the host's watchdog took during it (`stackOf`, asked with what
 * `onTick` gave back). The host's own lines go to main's log (`forwardHostLogs`), once the
 * thread is free to send them. A sleeping computer is not a stall: the time
 * the whole process was held (`heldMs`, which the host's watchdog measures)
 * is left out of a late tick, each hold once. `onTick` runs on every tick,
 * late or not, as the watchdog's beat, and gives back the watchdog's count
 * before it. Gives back the function that stops it.
 */
export function watchHostStalls({
  log = (line) => {
    console.warn(line);
  },
  onTick,
  settleMs = HOLD_SETTLED_MS,
  stackOf,
  stallMs = STALL_MS,
  tickMs = TICK_MS,
}: {
  log?: (line: string) => void;
  onTick: () => number | undefined;
  settleMs?: number;
  /** The stack taken while the watchdog's count stood at `beats`; a host without a watchdog has none. */
  stackOf?: (beats: number) => ThreadStack | undefined;
  stallMs?: number;
  tickMs?: number;
}): () => void {
  let last = performance.now();
  let lastCpu = process.threadCpuUsage();
  let lastRss = process.memoryUsage.rss();
  const collectedWithin = watchGarbageCollection();
  /** Held time already taken out of a late tick, so each hold is taken once. */
  let claimed = heldMs();
  const judging = new Set<NodeJS.Timeout>();
  const timer = setInterval(() => {
    const beats = onTick();
    const now = performance.now();
    const cpu = process.threadCpuUsage();
    const rss = process.memoryUsage.rss();
    const from = last;
    const grew = rss - lastRss;
    const cpuMs =
      (cpu.user + cpu.system - lastCpu.user - lastCpu.system) / 1_000;
    const late = now - last - tickMs;
    const spanMs = now - last;
    last = now;
    lastCpu = cpu;
    lastRss = rss;
    const { inFlight, ran } = callsSinceTick();
    if (late < stallMs) {
      return;
    }
    const during = describeStall(ran, inFlight);
    const judge = setTimeout(() => {
      judging.delete(judge);
      const held = Math.min(late, Math.max(0, heldMs() - claimed));
      claimed += held;
      const stalled = late - held;
      if (stalled < stallMs) {
        return;
      }
      const ranMs = spanMs - held;
      const share =
        ranMs > 0 ? Math.min(100, Math.round((100 * cpuMs) / ranMs)) : 0;
      const memory = describeMemory({
        collected: collectedWithin(from, now),
        grew,
        rss,
      });
      const stack =
        stackOf && beats !== undefined
          ? `; ${describeStack(stackOf(beats))}`
          : "";
      log(
        `Host thread stalled for ${Math.round(stalled)}ms ${during}; cpu=${share}% ${memory}${stack}`,
      );
    }, settleMs);
    judge.unref();
    judging.add(judge);
  }, tickMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    for (const judge of judging) {
      clearTimeout(judge);
    }
  };
}
