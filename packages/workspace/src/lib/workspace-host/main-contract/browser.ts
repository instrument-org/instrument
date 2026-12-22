import { noop } from "radashi";

import { type BrowserConfig, type WorkspaceConfig } from "../../../types";
import { type BrowserReadName } from "../main-state/browser";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

/** The in-app browser: the rows main serves the host, by their place in the config. */
export const browserRows = rowTable<WorkspaceConfig>()({
  browser: {
    capture: {
      frame: "call",
      hold: "call",
      printToPDF: "call",
      release: "notice",
    },
    closeTarget: "call",
    contentBlocking: "call",
    createTarget: "call",
    discardTarget: "call",
    events: "stream",
    getLoadedDocumentUrl: "call",
    humanCheck: "call",
    listTargets: "call",
    loadPage: "call",
    memoryLevel: "call",
    noteRestore: "notice",
    pageLayout: "call",
    sendCommand: "call",
    setAgentFileRoots: "call",
    sleepGuest: "notice",
    stopScreencast: "notice",
    tabSound: "call",
    takeTabSoundNews: "call",
    whenTargetDestroyed: "call",
    zoomOutForAgent: "call",
  },
});

/** `items` until `signal` aborts, then nothing more: a stream ended by its own signal ends, as one in process does, rather than failing. */
async function* untilAborted<T>(
  items: AsyncIterable<T> | Iterable<T>,
  signal: AbortSignal,
): AsyncGenerator<T> {
  try {
    yield* items;
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
}

/**
 * The in-app browser's calls and notices, as the host reaches them through
 * main. Its synchronous reads answer from the host's copy of main's state
 * (`browserReads`). What a browser with a window has beyond every browser
 * (`FromMain.start`) is left out without one, as main leaves it out of its
 * own config.
 */
export function browserFromMain(
  main: FromMain,
): Omit<BrowserConfig, BrowserReadName> {
  const { browser } = rowsFromMain<WorkspaceConfig, typeof browserRows>(
    browserRows,
    main.config,
    main.say,
  );
  return {
    capture: {
      frame: browser.capture.frame,
      hold: browser.capture.hold,
      printToPDF: browser.capture.printToPDF,
      release: (...args) => {
        void browser.capture.release(...args);
      },
    },
    closeTarget: browser.closeTarget,
    contentBlocking: browser.contentBlocking,
    createTarget: browser.createTarget,
    discardTarget: browser.discardTarget,
    events: async (targetId, signal, options) => {
      try {
        return untilAborted(
          await browser.events(targetId, signal, options),
          signal,
        );
      } catch (error) {
        if (signal.aborted) {
          return untilAborted([], signal);
        }
        throw error;
      }
    },
    getLoadedDocumentUrl: browser.getLoadedDocumentUrl,
    // Main's browser has a window behind it wherever main has windows.
    hasNoWindow: !main.start.hasWindow,
    listTargets: browser.listTargets,
    loadPage: browser.loadPage,
    sendCommand: browser.sendCommand,
    setAgentFileRoots: browser.setAgentFileRoots,
    sleepGuest: (...args) => {
      void browser.sleepGuest(...args);
    },
    stopScreencast: (...args) => {
      void browser.stopScreencast(...args);
    },
    tabSound: browser.tabSound,
    takeTabSoundNews: browser.takeTabSoundNews,
    whenTargetDestroyed: (targetId, signal) =>
      browser.whenTargetDestroyed(targetId, signal).catch((error: unknown) => {
        // Aborted first, it never settles, as it does in process.
        if (signal.aborted) {
          return new Promise<void>(noop);
        }
        throw error;
      }),
    ...(main.start.hasWindow && {
      humanCheck: browser.humanCheck,
      memoryLevel: browser.memoryLevel,
      noteRestore: (...args) => {
        void browser.noteRestore(...args);
      },
      pageLayout: browser.pageLayout,
      zoomOutForAgent: browser.zoomOutForAgent,
    }),
  };
}
