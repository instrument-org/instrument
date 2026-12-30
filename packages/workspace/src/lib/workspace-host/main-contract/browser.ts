import { noop } from "radashi";

import { type BrowserConfig } from "../../../types";
import { type BrowserReadName } from "../main-state/browser";
import { type FromMain } from "./from-main";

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
 * own service.
 */
export function browserFromMain(
  main: FromMain,
): Omit<BrowserConfig, BrowserReadName> {
  const { browser } = main.client;
  /** The stream of what a guest tells `open` asks for, which ends with `signal` before it opens as after. */
  const untilStopped = async (
    open: () => ReturnType<BrowserConfig["events"]>,
    signal: AbortSignal,
  ) => {
    try {
      return untilAborted(await open(), signal);
    } catch (error) {
      if (signal.aborted) {
        return untilAborted([], signal);
      }
      throw error;
    }
  };
  return {
    attach: (targetId, attachment, signal) =>
      untilStopped(() => browser.attach(targetId, attachment, signal), signal),
    contentBlocking: browser.contentBlocking,
    events: (targetId, signal) =>
      untilStopped(() => browser.events(targetId, signal), signal),
    getLoadedDocumentUrl: browser.getLoadedDocumentUrl,
    // Main's browser has a window behind it wherever main has windows.
    hasNoWindow: !main.start.hasWindow,
    listTargets: browser.listTargets,
    sendCommand: browser.sendCommand,
    setAgentFileRoots: browser.setAgentFileRoots,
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
      capture: {
        frame: browser.capture.frame,
        hold: browser.capture.hold,
        printToPDF: browser.capture.printToPDF,
        release: (...args) => {
          void browser.capture.release(...args);
        },
      },
      humanCheck: browser.humanCheck,
      humanCheckPassed: browser.humanCheckPassed,
      memoryLevel: browser.memoryLevel,
      pageLayout: browser.pageLayout,
      pageStanding: browser.pageStanding,
      zoomOutForAgent: browser.zoomOutForAgent,
    }),
  };
}
