import { url as inspectorUrl } from "node:inspector";
import { monitorEventLoopDelay } from "node:perf_hooks";

import { type HostPing } from "./protocol";

/** How finely the event loop's delay is sampled, in milliseconds. */
const DELAY_RESOLUTION_MS = 20;

/**
 * Starts measuring how long this process's event loop is held, and answers
 * the reader `ping` answers with (`HostPing`): the longest hold since the
 * last read, the JavaScript heap in use, and whether the inspector is open.
 * Main logs the first two in its load line and holds off killing a host
 * while the third is true.
 */
export function measureHostLoad(): () => HostPing {
  const delay = monitorEventLoopDelay({ resolution: DELAY_RESOLUTION_MS });
  delay.enable();
  return () => {
    const ping: HostPing = {
      eventLoopDelayMaxMs: Math.round(delay.max / 1e6),
      heapUsedBytes: process.memoryUsage().heapUsed,
      inspecting: inspectorUrl() !== undefined,
    };
    delay.reset();
    return ping;
  };
}
