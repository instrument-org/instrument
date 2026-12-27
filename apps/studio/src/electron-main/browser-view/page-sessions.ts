import { type BrowserTargetId } from "@instrument-org/workspace/electron";
import { type PageToOpen } from "@instrument-org/workspace/workspace-host-protocol";

/** How many pages' sessions are kept; the ones opened longest ago go first past it. */
const KEPT = 1024;

/** The session of a chat a page was opened for, and where what it downloads goes. */
type PageSession = Pick<PageToOpen, "by" | "downloadsTo">;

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

/** What a page asked for at an address comes to where that is a file to download. */
interface PageOpening {
  address: string;
  /** Told as the file has a place, with what settles once its download has ended. */
  becameDownload: (ended: Promise<void>) => void;
}

/** The pages loading the address they were asked for at, none of them kept yet. */
const openings = new Map<BrowserTargetId, PageOpening>();

/** Notes a page as loading the address it was asked for at, until the answer is called. */
export function notePageOpening(
  targetId: BrowserTargetId,
  opening: PageOpening,
): () => void {
  openings.set(targetId, opening);
  return () => {
    openings.delete(targetId);
  };
}

/** What a page loading the address it was asked for at was asked for. */
export function openingOfPage(
  targetId: BrowserTargetId,
): PageOpening | undefined {
  return openings.get(targetId);
}
