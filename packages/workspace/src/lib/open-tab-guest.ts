import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { type BrowserConfig, type BrowserTargetId } from "../types";
import { navigateTarget, pageOnItsWay, restoreLastPage } from "./browser-state";
import { CdpCommandTimeoutError } from "./cdp-command-timeout-error";
import { getBrowserSessionDir } from "./chat-dir-utils";

/** How a window tab's guest opens: where it goes, and the window that mounts it. */
interface TabGuestOpen {
  /** The window that mounts the guest, and whether it takes one another window has. */
  host?: { take?: "always" | "parked"; webContentsId: number };
  restoreUrl?: string;
  targetId: BrowserTargetId;
  url?: string;
}

/** What sending a tab's guest to its page uses. */
interface TabGuestSending {
  browser: BrowserConfig;
  captureException: (error: unknown) => void;
  register: (targetId: BrowserTargetId) => void;
}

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
 *
 * Both parts in one process: where the workspace runs in its host process,
 * main makes the guest (`createTabGuestTarget`) and the host sends it to its
 * page (`sendTabGuest`).
 */
export async function openTabGuest(
  open: TabGuestOpen,
  { browser, captureException, register }: TabGuestSending,
): Promise<void> {
  const { targetId, url } = open;
  // Noted before the attach, so a restore of the same target sent beside
  // this open, as a window drawing the tab it just opened sends one, finds
  // it there and stands aside.
  const arrived = url === undefined ? undefined : pageOnItsWay(targetId);
  try {
    await createTarget(browser, getBrowserSessionDir(), open);
    // Only after the guest attaches, so a timed-out attach never records a
    // phantom target the reaper would try to close.
    register(targetId);
    await sendToItsPage(open, { browser, captureException });
  } finally {
    arrived?.();
  }
}

/**
 * Main's part of opening a window tab's guest where the workspace runs in
 * its host process: asks `browser`, main's own, for the guest, in the
 * in-app browser's profile `sessionDir`, with the window that mounts it and,
 * where no address is given, the page it stood on. The browser has the
 * guest's entry by the time this returns, so a `createTarget` the host makes
 * for the same target after it finds this one. Settles as the guest
 * attaches; the host's part (`sendTabGuest`) follows.
 */
export function createTabGuestTarget(
  open: TabGuestOpen,
  { browser, sessionDir }: { browser: BrowserConfig; sessionDir: string },
): Promise<void> {
  return createTarget(browser, AbsolutePathSchema.parse(sessionDir), open);
}

/**
 * The host's part of opening a window tab's guest that main made
 * (`createTabGuestTarget`): registers it with the window browser machine and
 * notes a page on its way at once, then sends it where the tab is, as
 * `openTabGuest` does once its guest is up. Never makes the guest itself.
 */
export async function sendTabGuest(
  open: Omit<TabGuestOpen, "host">,
  { browser, captureException, register }: TabGuestSending,
): Promise<void> {
  const { targetId, url } = open;
  const arrived = url === undefined ? undefined : pageOnItsWay(targetId);
  try {
    register(targetId);
    await sendToItsPage(open, { browser, captureException });
  } finally {
    arrived?.();
  }
}

/** Asks `browser` for the guest `open` names, in `sessionDir`, back where it stood unless it goes to an address. */
function createTarget(
  browser: BrowserConfig,
  sessionDir: AbsolutePath,
  { host, restoreUrl, targetId, url }: TabGuestOpen,
): Promise<void> {
  return browser.createTarget(
    targetId,
    sessionDir,
    host,
    url === undefined ? restoreUrl : undefined,
  );
}

/** Sends the guest of `open` to `url`, else back to the page it stood on; reports a failure. */
async function sendToItsPage(
  { restoreUrl, targetId, url }: Omit<TabGuestOpen, "host">,
  {
    browser,
    captureException,
  }: Pick<TabGuestSending, "browser" | "captureException">,
): Promise<void> {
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
}
