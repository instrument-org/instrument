import { type LayoutShifts, layoutShiftsLine } from "@/shared/layout-shifts";
import { type SlowChatOpen, slowChatOpenLine } from "@/shared/slow-chat-open";
import { type SlowFrames } from "@/shared/slow-frames";
import {
  type SlowInteractions,
  slowInteractionsLine,
} from "@/shared/slow-interactions";

import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("frames");

/** Logs one line for the slow frames a window drew over one stretch. */
export function noteSlowFrames(slow: SlowFrames) {
  const top = slow.top.map(
    ({ forcedLayoutMs, ms, name, runs }) =>
      `${name} ${ms}ms/${runs}${forcedLayoutMs > 0 ? ` forced=${forcedLayoutMs}ms` : ""}`,
  );
  // Present only while the window profiles; "none" for no samples in the frames.
  const sampled =
    slow.sampled &&
    (slow.sampled.map(({ ms, name }) => `${name} ${ms}ms`).join(", ") ||
      "none");
  log.info(
    `Slow frames: n=${slow.frames} over100=${slow.over100} total=${slow.totalMs}ms max=${slow.maxMs}ms blocking=${slow.blockingMs}ms script=${slow.namesScripts ? `${slow.scriptMs}ms` : "unnamed"} layout=${slow.layoutMs}ms other=${slow.otherMs}ms${top.length > 0 ? `; most: ${top.join(", ")}` : ""}${sampled === undefined ? "" : `; sampled: ${sampled}`}`,
  );
}

/** Logs one line for the interactions a window was slow to answer over one stretch. */
export function noteSlowInteractions(slow: SlowInteractions) {
  log.info(slowInteractionsLine(slow));
}

/** Logs one line for how a window's contents moved by themselves over one stretch. */
export function noteLayoutShifts(moved: LayoutShifts) {
  log.info(layoutShiftsLine(moved));
}

/** Logs one line for a chat that was slow to come up in a window. */
export function noteSlowChatOpen(open: SlowChatOpen) {
  log.info(slowChatOpenLine(open));
}
