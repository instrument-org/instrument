import { noop } from "radashi";

import { createEventStream } from "../../lib/event-stream";
import { type BrowserConfig, type BrowserEvent } from "../../types";

/**
 * A browser with no guest ever live, for code that runs a workspace without
 * one. Apart from the other test helpers so a script's stub config reaches
 * none of their test-only environment.
 */
export function createStubBrowserConfig(): BrowserConfig {
  return {
    closeTarget: () => Promise.resolve(),
    discardTarget: () => Promise.resolve(),
    createTarget: () => Promise.resolve(),
    contentBlocking: () => Promise.resolve({ task: true, workspace: true }),
    tabSound: () => Promise.resolve({ state: "silent" }),
    tabsWithSoundNews: () => [],
    takeTabSoundNews: () => Promise.resolve([]),
    getTargetMeta: () => null,
    hasNoWindow: false,
    guestCost: () => null,
    isGuestAsleep: () => false,
    personInputAt: () => undefined,
    isGuestBusy: () => false,
    isGuestEdited: () => false,
    getTargetAddress: (): string | undefined => {
      // No guest is ever live here, so there is no address to report.
      return;
    },
    getLoadedDocumentUrl: (): string | undefined => {
      // No guest is ever live here, so there is no address to report.
      return;
    },
    listTargets: () => Promise.resolve([]),
    loadPage: () => Promise.resolve(),
    whenTargetDestroyed: () => new Promise(noop),
    sendCommand: () => Promise.resolve({}),
    setAgentFileRoots: () => Promise.resolve(),
    sleepGuest: noop,
    stopScreencast: noop,
    events: (_targetId, signal) =>
      Promise.resolve(createEventStream<BrowserEvent>(signal).stream),
  };
}
