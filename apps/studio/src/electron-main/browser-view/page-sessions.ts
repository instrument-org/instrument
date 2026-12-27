import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { type PageToOpen } from "@instrument-org/workspace/workspace-host-protocol";

/** How many pages' sessions are kept; the ones opened longest ago go first past it. */
const KEPT = 1024;

/**
 * The session of a chat a page was opened for, and where what it downloads
 * goes. The folder alone for what an agent's click opened from a page of the
 * person's, whose session the host knows.
 */
type PageSession = Partial<Pick<PageToOpen, "by" | "downloadsTo">>;

/**
 * The session each page main opened for one belongs to, and each page such a
 * page opened, whether or not a tab shows it. Known from before a page
 * loads, so what it downloads or opens before its agent has sent it a
 * command is that session's too.
 */
const sessions = new Map<BrowserTargetId, PageSession>();

/** Notes the session a page is opened for, before the page is made. */
export function notePageSession(
  targetId: BrowserTargetId,
  session: PageSession,
): void {
  sessions.set(targetId, session);
  for (const oldest of sessions.keys()) {
    if (sessions.size <= KEPT) {
      break;
    }
    sessions.delete(oldest);
  }
}

/** The session a page was opened for, where main opened it for one. */
export function sessionOfPage(
  targetId: BrowserTargetId,
): PageSession | undefined {
  return sessions.get(targetId);
}

/** A page an agent, or a page of its, sent to an address, until it has shown anything. */
interface PageOpening {
  /** Where it was sent; blank for a popup its opener sends on after. */
  address: string;
  /**
   * Told as the file has a place, with what settles once its download has
   * ended, where the page is its opener's to close. A page with none has its
   * tab closed (`browser.agent-tab-became-download`).
   */
  becameDownload?: (ended: Promise<void>) => void;
  /**
   * Called as the file starts where the page was sent in a tab that was there
   * already: has the tab show what it did before, and answers its id, or
   * nothing where it had shown nothing, whose tab closes as a new one does.
   */
  goBack?: () => string | undefined;
}

/** The pages sent to an address that have shown nothing yet, longest ago first. */
const openings = new Map<BrowserTargetId, PageOpening>();

/** Notes a page as sent to an address, until it shows one or the answer is called. */
export function notePageOpening(
  targetId: BrowserTargetId,
  opening: PageOpening,
): () => void {
  openings.set(targetId, opening);
  for (const oldest of openings.keys()) {
    if (openings.size <= KEPT) {
      break;
    }
    openings.delete(oldest);
  }
  return () => {
    openings.delete(targetId);
  };
}

/**
 * Notes that a page shows something, whose downloads are from then on what a
 * page does: a document it went to, or, as its first click or key says, one
 * written into it by the page that opened it, which stays at a blank address.
 */
export function notePageShown(targetId: BrowserTargetId): void {
  openings.delete(targetId);
}

/** Notes a page as sent to `address`, by the person or an agent: one sent elsewhere than it was opened at is no longer opening there. */
export function notePageSentTo(
  targetId: BrowserTargetId,
  address: string,
): void {
  if (openings.get(targetId)?.address !== address) {
    openings.delete(targetId);
  }
}

/** Where a page that has shown nothing was sent, by an agent or a page of its. */
export function openingOfPage(
  targetId: BrowserTargetId,
): PageOpening | undefined {
  return openings.get(targetId);
}
