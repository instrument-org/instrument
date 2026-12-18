import { type SlowFrames } from "@/shared/slow-frames";

import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("frames");

/** Logs one line for the slow frames a window drew over one stretch. */
export function noteSlowFrames(slow: SlowFrames) {
  const top = slow.top.map(
    ({ forcedLayoutMs, ms, name, runs }) =>
      `${name} ${ms}ms/${runs}${forcedLayoutMs > 0 ? ` forced=${forcedLayoutMs}ms` : ""}`,
  );
  log.info(
    `Slow frames: n=${slow.frames} over100=${slow.over100} total=${slow.totalMs}ms max=${slow.maxMs}ms blocking=${slow.blockingMs}ms script=${slow.namesScripts ? `${slow.scriptMs}ms` : "unnamed"} layout=${slow.layoutMs}ms other=${slow.otherMs}ms${top.length > 0 ? `; most: ${top.join(", ")}` : ""}`,
  );
}
