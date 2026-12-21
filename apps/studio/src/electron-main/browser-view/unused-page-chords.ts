import { pageThenAppChord } from "@/electron-main/menus/app-window";
import { PAGE_CHORD_UNUSED_CHANNEL } from "@/shared/browser-guest-channels";
import {
  type BrowserWindow,
  type Input,
  ipcMain,
  type WebContents,
} from "electron";

import { log } from "./log";
import { typedIntoFrame } from "./page-edits";

/**
 * How long after its key the page's word that it had no use for it still
 * counts. The preload waits a tenth of a second for the page to change.
 */
const REPORT_WAIT_MS = 1000;

/** The last chord each page was offered first, which the window runs if the page leaves it unused. */
const offered = new WeakMap<
  WebContents,
  { at: number; code: string; label: string; run: () => void }
>();

/**
 * Notes a key of the person's reaching a page, from the guest's
 * `before-input-event`. A chord whose row offers it to the page first and the
 * window after (`page-then-app`) waits for the page's word
 * (`listenForUnusedPageChords`); any other key drops the one waiting. With the
 * keyboard in a frame below the page's own, as in Google Docs' editor, the
 * page keeps it: that frame is taken to have typing in it.
 */
export function offerChordToPage(
  guest: WebContents,
  window: BrowserWindow,
  input: Input,
  { pageFullScreen }: { pageFullScreen: boolean },
) {
  if (input.type !== "keyDown") {
    return;
  }
  const chord = typedIntoFrame(guest)
    ? undefined
    : pageThenAppChord(input, { pageFullScreen });
  if (!chord) {
    offered.delete(guest);
    return;
  }
  offered.set(guest, {
    at: Date.now(),
    code: input.code,
    label: chord.label,
    run: () => {
      if (!window.isDestroyed()) {
        chord.run(window);
      }
    },
  });
}

/**
 * Runs the window's chord when the page it was offered to swallowed it with
 * nothing typed in and nothing on the page changing (the guest preload's
 * `reportUnusedChords`), so ⌘B toggles the sidebar on a page that keeps ⌘B
 * for its editor while the person is not in it.
 */
export function listenForUnusedPageChords() {
  ipcMain.on(PAGE_CHORD_UNUSED_CHANNEL, (event, code: unknown) => {
    const guest = event.sender;
    const chord = offered.get(guest);
    if (
      !chord ||
      chord.code !== code ||
      event.senderFrame?.frameTreeNodeId !== guest.mainFrame.frameTreeNodeId ||
      Date.now() - chord.at > REPORT_WAIT_MS
    ) {
      return;
    }
    offered.delete(guest);
    log.info(
      `page left a chord unused, the window runs it label="${chord.label}"`,
    );
    chord.run();
  });
}
