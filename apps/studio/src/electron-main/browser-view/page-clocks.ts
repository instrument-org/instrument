import {
  createPageClocks,
  type PageClocks,
  type PageClocksInput,
} from "@instrument-org/workspace/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { noop } from "radashi";

import { isAgentAtWorkIn } from "../lib/agent-facts";
import { captureServerException } from "../lib/capture-server-exception";
import { lastAgentWork, onAgentWork } from "./agent-work";
import { getBrowserViewManager } from "./manager";

/** Main's clocks, once started. */
let running: PageClocks | undefined;

/**
 * Starts main's clocks over its own browser (`createPageClocks`): every page
 * whose guest is up is followed, drawn while a window says it draws it
 * (`holdPageDrawn`), with an agent's work in it as main hears of it. What
 * they decide goes to `sleep` and `discard`.
 */
export function startPageClocks({
  discard,
  log,
  sleep,
}: Pick<PageClocksInput, "discard" | "log" | "sleep">): PageClocks {
  const manager = getBrowserViewManager();
  const clocks = createPageClocks({
    browser: manager.browser,
    discard,
    isDrivenByWorkingAgent: isAgentAtWorkIn,
    lastAgentCommandAt: lastAgentWork,
    log,
    onDestroyed: manager.onTargetDestroyed,
    sleep,
  });
  running = clocks;

  // A page is followed once its guest is up, as `openTabGuest` tells the
  // host of one; following one twice does nothing.
  const follow = () => {
    for (const targetId of manager.guestsUp()) {
      clocks.register(targetId);
    }
  };
  follow();
  manager.onGuestsChanged(guarded(follow));
  onAgentWork(guarded(clocks.agentCommand));
  return clocks;
}

/**
 * A window draws a tab's page until the function answered is called; a page
 * two windows or two places draw is drawn until each has let go.
 */
export function holdPageDrawn(targetId: BrowserTargetId): () => void {
  const clocks = running;
  if (!clocks) {
    return noop;
  }
  clocks.acquireVisible(targetId);
  return () => {
    clocks.releaseVisible(targetId);
  };
}

/** `listener` for a browser event whose own work must go on whatever the clocks do with it. */
function guarded<Args extends unknown[]>(
  listener: (...args: Args) => void,
): (...args: Args) => void {
  return (...args) => {
    try {
      listener(...args);
    } catch (error) {
      captureServerException(error);
    }
  };
}
