import { noop } from "radashi";

import { createEventStream } from "../../lib/event-stream";
import { type BrowserConfig, type BrowserEvent } from "../../types";

/**
 * A browser with no guest ever live, for code that runs a workspace without
 * one. Apart from the other test helpers so a script's stub services reach
 * none of their test-only environment.
 */
export function createStubBrowserConfig(): BrowserConfig {
  return {
    contentBlocking: () => Promise.resolve({ task: true, workspace: true }),
    tabSound: () => Promise.resolve({ state: "silent" }),
    tabsWithSoundNews: () => [],
    takeTabSoundNews: () => Promise.resolve([]),
    getTargetMeta: () => null,
    hasNoWindow: false,
    guestCost: () => null,
    isGuestAsleep: () => false,
    personInputAt: () => undefined,
    // No guest is ever live here, so none has a page to draw.
    pageSight: () => undefined,
    getTargetAddress: (): string | undefined => {
      // No guest is ever live here, so there is no address to report.
      return;
    },
    // No guest is ever live here, so there is no address to report.
    getLoadedDocumentUrl: () => Promise.resolve(undefined),
    listTargets: () => Promise.resolve([]),
    whenTargetDestroyed: () => new Promise(noop),
    sendCommand: () => Promise.resolve({}),
    setAgentFileRoots: () => Promise.resolve(),
    attach: (_targetId, _attachment, signal) =>
      Promise.resolve(createEventStream<BrowserEvent>(signal).stream),
    events: (_targetId, signal) =>
      Promise.resolve(createEventStream<BrowserEvent>(signal).stream),
  };
}
