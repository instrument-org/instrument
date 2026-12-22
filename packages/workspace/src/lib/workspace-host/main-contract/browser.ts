import { type BrowserConfig, type WorkspaceConfig } from "../../../types";
import { type BrowserReadName } from "../main-state/browser";
import { notServedYet } from "../not-served-yet";
import { type FromMain } from "./from-main";
import { rowTable } from "./rows";

/** The in-app browser: the rows main serves the host, by their place in the config (S1-browser-calls). */
export const browserRows = rowTable<WorkspaceConfig>()({});

/**
 * The in-app browser's calls and notices, as the host reaches them through
 * main (S1-browser-calls). Its synchronous reads answer from the host's
 * copy of main's state (`browserReads`).
 */
export function browserFromMain(
  main: FromMain,
): Omit<BrowserConfig, BrowserReadName> {
  return {
    closeTarget: notServedYet("browser.closeTarget"),
    contentBlocking: notServedYet("browser.contentBlocking"),
    createTarget: notServedYet("browser.createTarget"),
    discardTarget: notServedYet("browser.discardTarget"),
    events: notServedYet("browser.events"),
    getLoadedDocumentUrl: notServedYet("browser.getLoadedDocumentUrl"),
    // Main's browser has a window behind it wherever main has windows.
    hasNoWindow: !main.start.hasWindow,
    humanCheck: notServedYet("browser.humanCheck"),
    listTargets: notServedYet("browser.listTargets"),
    loadPage: notServedYet("browser.loadPage"),
    memoryLevel: notServedYet("browser.memoryLevel"),
    noteRestore: notServedYet("browser.noteRestore"),
    pageLayout: notServedYet("browser.pageLayout"),
    sendCommand: notServedYet("browser.sendCommand"),
    setAgentFileRoots: notServedYet("browser.setAgentFileRoots"),
    sleepGuest: notServedYet("browser.sleepGuest"),
    stopScreencast: notServedYet("browser.stopScreencast"),
    tabSound: notServedYet("browser.tabSound"),
    takeTabSoundNews: notServedYet("browser.takeTabSoundNews"),
    whenTargetDestroyed: notServedYet("browser.whenTargetDestroyed"),
    zoomOutForAgent: notServedYet("browser.zoomOutForAgent"),
  };
}
