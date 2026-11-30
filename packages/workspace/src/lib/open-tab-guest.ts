import { type BrowserConfig, type BrowserTargetId } from "../types";
import { navigateTarget, pageOnItsWay, restoreLastPage } from "./browser-state";
import { CdpCommandTimeoutError } from "./cdp-command-timeout-error";
import { getBrowserSessionDir } from "./chat-dir-utils";

/**
 * Makes (or reuses) the browser guest of a window tab and sends it where
 * the tab is: `url` when the tab was opened at an address, else back to the
 * page it last stood on, `restoreUrl` where nothing is kept for it. A guest
 * is made once per tab, so an agent's later commands reuse the same page,
 * cookies and debugger. Rejects when no guest could be made; a navigation
 * that fails after the guest is up is reported, never thrown, since the tab
 * is open as asked and only came up blank.
 *
 * `register` notes the target with the window browser machine once its guest
 * is up, so a page no agent drives is still put away rather than kept until
 * quit.
 */
export async function openTabGuest(
  {
    host,
    restoreUrl,
    targetId,
    url,
  }: {
    /** The window that mounts the guest, and whether it takes one another window has. */
    host?: { take?: "always" | "parked"; webContentsId: number };
    restoreUrl?: string;
    targetId: BrowserTargetId;
    url?: string;
  },
  {
    browser,
    captureException,
    register,
  }: {
    browser: BrowserConfig;
    captureException: (error: unknown) => void;
    register: (targetId: BrowserTargetId) => void;
  },
): Promise<void> {
  // Noted before the attach, so a restore of the same target sent beside
  // this open, as a window drawing the tab it just opened sends one, finds
  // it there and stands aside.
  const arrived = url === undefined ? undefined : pageOnItsWay(targetId);
  try {
    await browser.createTarget(
      targetId,
      getBrowserSessionDir(),
      host,
      url === undefined ? restoreUrl : undefined,
    );
    // Only after the guest attaches, so a timed-out attach never records a
    // phantom target the reaper would try to close.
    register(targetId);
    // An explicit page replaces the restore rather than racing it, in this
    // open or in another one of the same target: both would navigate the
    // same guest, and the one the user just clicked is the one they meant.
    const navigated = url
      ? await navigateTarget({ targetId, url })
      : await restoreLastPage({
          ...(restoreUrl === undefined ? {} : { fallbackUrl: restoreUrl }),
          targetId,
        });
    // A navigate that timed out is a slow server rather than a bug, and the
    // load carries on in the guest, so only other failures are reported. A
    // tab closed while its navigate was in flight fails it too, and is gone
    // as asked.
    if (
      navigated.isErr() &&
      !(navigated.error instanceof CdpCommandTimeoutError) &&
      browser.getTargetMeta(targetId) !== null
    ) {
      captureException(navigated.error);
    }
  } finally {
    arrived?.();
  }
}
