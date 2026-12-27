import { type ActorRefFrom, fromCallback } from "xstate";

import {
  lastBrowserAgentActivity,
  onBrowserAgentActivity,
} from "../lib/browser-agent-activity";
import { onTargetDestroyed } from "../lib/browser-events";
import {
  createPageClocks,
  type PageClocks,
  type PageClocksInput,
  type PageReading,
  type TabLifetime,
} from "../lib/page-clocks";
import { type BrowserConfig, type BrowserTargetId } from "../types";

let running: PageClocks | undefined;

/** The running window browser's account of a tab, or undefined for one it holds no guest for. */
export function tabLifetime(
  targetId: BrowserTargetId,
): TabLifetime | undefined {
  return running?.lifetime(targetId);
}

/** Where the running window browser has every page, or undefined with none running. */
export function pageReading(): PageReading | undefined {
  return running?.reading();
}

export type WindowBrowserEvent =
  /** A tab's page is drawn: the tab up in its group, a page beside a chat, in a draft's band, or Quick Look. */
  | { type: "acquireVisible"; value: { targetId: BrowserTargetId } }
  | { type: "registerTarget"; value: { targetId: BrowserTargetId } }
  | { type: "releaseVisible"; value: { targetId: BrowserTargetId } };

export interface WindowBrowserInput extends Pick<
  PageClocksInput,
  "isDrivenByWorkingAgent"
> {
  browser: BrowserConfig;
}

/**
 * The clocks of the window's browser guests (`createPageClocks`), as the
 * workspace runs them: their facts and acts are main's, over
 * `BrowserConfig`, and an agent's commands the ones this process passes on.
 */
export const windowBrowserLogic = fromCallback<
  WindowBrowserEvent,
  WindowBrowserInput
>(({ input, receive }) => {
  const { browser, isDrivenByWorkingAgent } = input;
  const clocks = createPageClocks({
    browser,
    discard: (targetId) => {
      void browser.discardTarget(targetId);
    },
    isDrivenByWorkingAgent,
    lastAgentCommandAt: lastBrowserAgentActivity,
    log: console,
    onDestroyed: (targetId, listener) =>
      onTargetDestroyed(browser, targetId, listener),
    sleep: browser.sleepGuest,
  });
  running = clocks;
  const stopActivity = onBrowserAgentActivity(clocks.agentCommand);

  receive((event) => {
    const { targetId } = event.value;
    switch (event.type) {
      case "acquireVisible": {
        clocks.acquireVisible(targetId);
        return;
      }
      case "registerTarget": {
        clocks.register(targetId);
        return;
      }
      case "releaseVisible": {
        clocks.releaseVisible(targetId);
        return;
      }
    }
  });

  return () => {
    stopActivity();
    if (running === clocks) {
      running = undefined;
    }
    clocks.stop();
  };
});

export type WindowBrowserActorRef = ActorRefFrom<typeof windowBrowserLogic>;
