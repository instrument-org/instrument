import { type WebContents } from "electron";

/**
 * Resolves once a main-frame load under way has its document, stops or
 * fails, or at once when none is under way; after `waitMs` at most.
 */
export async function loadSettled(
  wc: WebContents,
  waitMs: number,
): Promise<void> {
  if (wc.isDestroyed() || !wc.isLoadingMainFrame()) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      if (!wc.isDestroyed()) {
        wc.off("dom-ready", done);
        wc.off("did-stop-loading", done);
        wc.off("did-fail-load", done);
      }
      resolve();
    };
    const timer = setTimeout(done, waitMs);
    wc.once("dom-ready", done);
    wc.once("did-stop-loading", done);
    wc.once("did-fail-load", done);
    wc.once("destroyed", done);
  });
}
