import { getGuest, stepPage } from "@/client/lib/browser-pool";
import { pageHoldingKeyboard } from "@/client/lib/page-keyboard";
import { foregroundBrowser } from "@/client/lib/foreground-browser-registry";
import { keepListening } from "@/client/lib/keep-listening";
import {
  answerCommands,
  type CommandAnswers,
  keyboardSide,
  pageOfSide,
} from "@/client/lib/keyboard-place";
import { BROWSER_ZOOM_MAX, BROWSER_ZOOM_MIN } from "@/shared/browser";
import { steppedZoom } from "@/shared/zoom";
import { toast } from "@/client/lib/toast";
import { type BrowserTargetId } from "@instrument-org/workspace/client";

/**
 * The chords that can mean a page rather than the window: history, reload,
 * and zoom. A focused `<webview>` keeps every key from the window's
 * document, so these reach the window only as menu accelerators, which the
 * main process passes on as they are; which page one means is decided here,
 * and only here.
 */
export type PageChord =
  | "back"
  | "forward"
  | "printPage"
  | "reloadPage"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset";

/**
 * The page a chord means, or null when it means the window's own (its tab's
 * history, its zoom) or nothing at all:
 *
 * - in a tab group, back and forward mean the page up on the side with the
 *   keyboard, wherever the caret is, and none when that side shows
 *   something else. The rest are `commandTarget`'s there, where the page
 *   answers for its side (`usePageCommands`).
 * - elsewhere, history and zoom mean the page on screen that holds the
 *   keyboard, as they would in a browser; with the caret anywhere else they
 *   are the window's.
 * - reload and print mean that page too, and otherwise the page the person
 *   is looking at, since the window itself has nothing to reload but every
 *   tab at once, and nothing of its own to print.
 */
export function pageForChord(chord: PageChord): BrowserTargetId | null {
  const side = keyboardSide();
  if (side !== null) {
    return chord === "back" || chord === "forward" ? pageOfSide(side) : null;
  }
  switch (chord) {
    case "printPage":
    case "reloadPage": {
      return pageHoldingKeyboard() ?? foregroundBrowser()?.targetId ?? null;
    }
    case "back":
    case "forward":
    case "zoomIn":
    case "zoomOut":
    case "zoomReset": {
      return pageHoldingKeyboard();
    }
  }
}

/**
 * Does what a chord means to the page it means; false when it means no page,
 * and the window's own meaning (or none) stands.
 */
export function runPageChord(chord: PageChord): boolean {
  const target = pageForChord(chord);
  return target !== null && runPageChordOn(target, chord);
}

/** Does what a chord means to a page; false when the page is gone. */
function runPageChordOn(target: BrowserTargetId, chord: PageChord): boolean {
  switch (chord) {
    case "back":
    case "forward": {
      stepPage(target, chord);
      return true;
    }
    case "printPage": {
      const guest = getGuest(target);
      guest?.print();
      return guest !== null;
    }
    case "reloadPage": {
      const guest = getGuest(target);
      guest?.reload();
      return guest !== null;
    }
    case "zoomIn":
    case "zoomOut":
    case "zoomReset": {
      const guest = getGuest(target);
      if (!guest) {
        return false;
      }
      guest.setZoom(
        chord === "zoomReset"
          ? 1
          : steppedZoom({
              direction: chord === "zoomIn" ? "in" : "out",
              factor: guest.zoom(),
              max: BROWSER_ZOOM_MAX,
              min: BROWSER_ZOOM_MIN,
            }),
      );
      return true;
    }
  }
}

/**
 * Zooms a page the way Zoom In and Zoom Out do when Ctrl and the wheel ask
 * over it, which main passes on (Windows and Linux; Chromium never asks on
 * macOS). Runs until the returned function is called.
 */
export function initWheelZoom(): () => void {
  const controller = new AbortController();
  void import("@/client/rpc/client").then(({ rpcClient }) =>
    keepListening({
      signal: controller.signal,
      start: (signal) =>
        rpcClient.browser.events.zoomPage.call(undefined, { signal }),
      onEach: ({ direction, targetId }) => {
        runPageChordOn(targetId, direction === "in" ? "zoomIn" : "zoomOut");
      },
    }),
  );
  return () => {
    controller.abort();
  };
}

/**
 * What a page's menu asks of the main process, loaded when first asked: the
 * RPC client opens its port to the window as it loads, which this module's
 * tests, run outside a window, have none of.
 */
async function pageRpc() {
  const { rpcClient } = await import("@/client/rpc/client");
  return rpcClient.browser.page;
}

/**
 * Makes a page drawn into `element` answer print, reload, save, share, view
 * source and zoom for its side (`commandTarget`), and Edit Page where `editPage` is
 * given, until the returned function is called.
 */
export function answerForPage(
  element: () => Element | null,
  target: BrowserTargetId,
  { editPage }: Pick<CommandAnswers, "editPage"> = {},
): () => void {
  return answerCommands({
    answers: {
      ...(editPage ? { editPage } : {}),
      printPage: () => {
        runPageChordOn(target, "printPage");
      },
      reloadPage: () => {
        runPageChordOn(target, "reloadPage");
      },
      savePage: () => {
        const guest = getGuest(target);
        if (guest) {
          pageRpc()
            .then((page) =>
              page.saveAs.call({ webContentsId: guest.webContentsId }),
            )
            .catch((error: unknown) => {
              toast.error("Couldn’t save the page", { cause: error });
            });
        }
      },
      sharePage: () => {
        const url = getGuest(target)?.url();
        if (url) {
          pageRpc()
            .then((page) => page.share.call({ url }))
            .catch((error: unknown) => {
              toast.error("Couldn’t share that", { cause: error });
            });
        }
      },
      viewSource: () => {
        const guest = getGuest(target);
        if (guest) {
          pageRpc()
            .then((page) =>
              page.viewSource.call({ webContentsId: guest.webContentsId }),
            )
            .catch((error: unknown) => {
              toast.error("Couldn’t open the page source", { cause: error });
            });
        }
      },
      zoom: (chord) => {
        runPageChordOn(target, chord);
      },
    },
    element,
    holdsKeyboard: () => pageHoldingKeyboard() === target,
    wholeSide: true,
  });
}
