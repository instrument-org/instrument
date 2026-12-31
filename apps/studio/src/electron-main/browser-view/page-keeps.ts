import { type WebContents } from "electron";

import { type BrowserTargetId } from "@instrument-org/workspace/schemas";

/** How long a page gets to say what it has before it goes without: one too busy to answer keeps what it last said. */
const PAGE_STATE_WAIT_MS = 250;

/**
 * One thing kept of a tab's page for the guest that next stands in for it.
 * A guest is replaced when its tab is discarded, moves to another window,
 * closes and is reopened, comes back after a crash, a closed window or a
 * quit, or steps back to it. Each of those goes through the whole list
 * (`pageKeepsOf`), so none carries one thing and not another.
 */
export interface KeptOfPage {
  /** The page also comes back as `to`, or does from here on in place of `from`. */
  copy: (from: BrowserTargetId, to: BrowserTargetId) => void;
  /** Nothing brings the page back. */
  forget: (targetId: BrowserTargetId) => void;
  /** Keeps what the target's live page has now; never rejects. Nothing for what is kept as it is set. */
  read: (targetId: BrowserTargetId) => Promise<void>;
}

/** The list as one: what each path that replaces a guest calls. */
export function pageKeepsOf(
  keeps: Readonly<Record<string, KeptOfPage>>,
): KeptOfPage & { move: KeptOfPage["copy"] } {
  const all = Object.values(keeps);
  const copy: KeptOfPage["copy"] = (from, to) => {
    for (const kept of all) {
      kept.copy(from, to);
    }
  };
  const forget: KeptOfPage["forget"] = (targetId) => {
    for (const kept of all) {
      kept.forget(targetId);
    }
  };
  return {
    copy,
    forget,
    move: (from, to) => {
      copy(from, to);
      forget(from);
    },
    read: async (targetId) => {
      await Promise.all(all.map((kept) => kept.read(targetId)));
    },
  };
}

/**
 * Has Chromium write where a page is scrolled and what its fields have into
 * its history entry (`pageState`). It does so by itself a second after the
 * last change, which a page that goes sooner loses, and at once as a page is
 * frozen, as it is here for a moment.
 */
export async function writePageState(guest: WebContents): Promise<void> {
  const set = (state: "active" | "frozen") =>
    guest.debugger.sendCommand("Page.setWebLifecycleState", { state });
  let limit: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    set("frozen")
      .then(() => set("active"))
      // What the page wrote comes on the frame's own channel, after the answer
      // to the freeze, and an answer on that channel comes after it.
      .then(() => guest.mainFrame.executeJavaScript("0"))
      .catch(() => undefined),
    new Promise((resolve) => {
      limit = setTimeout(resolve, PAGE_STATE_WAIT_MS);
    }),
  ]);
  clearTimeout(limit);
}
