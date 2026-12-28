import {
  createPageClocks,
  type PageClocks,
} from "@instrument-org/workspace/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { type PageSight } from "@instrument-org/workspace/workspace-host-protocol";
import { noop } from "radashi";

import { isAgentAtWorkIn } from "../lib/agent-facts";
import { captureServerException } from "../lib/capture-server-exception";
import { lastAgentWork, onAgentWork } from "./agent-work";
import { log } from "./log";
import { getBrowserViewManager } from "./manager";

/** The clocks, once started. */
let running: PageClocks | undefined;

const sightListeners = new Set<() => void>();

/**
 * Starts the clocks that decide when a page out of sight sleeps, is closed
 * when its time is up and is closed for memory (`createPageClocks`): every
 * page whose guest is up is followed, drawn while a window says it draws it
 * (`holdPageDrawn`), with an agent's work in it as main hears of it. All of
 * it is main's own, so it stands whatever becomes of the workspace's host
 * process.
 */
export function startPageClocks(): PageClocks {
  const { browser, guestsUp, onGuestsChanged, onTargetDestroyed } =
    getBrowserViewManager();
  const clocks = createPageClocks({
    browser,
    discard: (targetId) => {
      browser.discardTarget(targetId).catch(captureServerException);
    },
    isDrivenByWorkingAgent: isAgentAtWorkIn,
    lastAgentCommandAt: lastAgentWork,
    log,
    onDestroyed: onTargetDestroyed,
    sleep: browser.sleepGuest,
  });
  running = clocks;

  // Following a page again does nothing.
  const follow = () => {
    for (const targetId of guestsUp()) {
      clocks.register(targetId);
    }
  };
  follow();
  onGuestsChanged(guarded(follow));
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
  tellSightChanged();
  return () => {
    clocks.releaseVisible(targetId);
    tellSightChanged();
  };
}

/** Whether a window draws a page, and since when one out of sight has been left alone; undefined for one with no guest up. */
export function pageSight(targetId: BrowserTargetId): PageSight | undefined {
  return running?.sight(targetId);
}

/** Calls `listener` as a window starts or stops drawing a page; answers what stops it. */
export function onPageSightChange(listener: () => void): () => void {
  sightListeners.add(listener);
  return () => {
    sightListeners.delete(listener);
  };
}

function tellSightChanged() {
  for (const listener of sightListeners) {
    listener();
  }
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
