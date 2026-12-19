import { type DrawnIn } from "@/shared/kept-state";
import { type TabHistory as ScreenHistory } from "@/shared/tabs";
import { type ChatId } from "@instrument-org/workspace/client";

/** A tab of the window's browser: a browser session of the window's own, under `WINDOW_ID`. */
export interface BrowserTab {
  /** The page's icon, as the page last announced it. */
  favicon?: string;
  /**
   * The id the page opens under: its guest's session id, which its browser
   * target is named by, and, for a page opening as a new tab, the tab's own.
   */
  id: string;
  openedAt: number;
  /** The address it was opened at, which a pin asks for again; the page may have moved on from it. */
  openedUrl?: string;
  /** The page's title, as it last announced it; kept so a tab not yet shown still says what it is. */
  title?: string;
  /** The last page it showed, opened again when the tab comes back. */
  url?: string;
}

/** A page a tab shows, under its guest's session id (`visitId`). */
type PageVisit = Omit<BrowserTab, "id"> & { kind: "page"; visitId: string };

/** A screen a tab shows, under an id its router goes by (`visitId`). */
interface ScreenVisit {
  /** Where the screen's own router has been, and where along it the tab stands; one address until it has moved. */
  history?: ScreenHistory;
  href: string;
  kind: "screen";
  visitId: string;
}

/**
 * What a tab shows. A page is a browser session of the window's own,
 * drawn by a guest the pool holds; a screen is anything else the product
 * shows (a folder, a file, a task, the apps, a new tab), addressed by the
 * route it is at, so navigating inside it changes the tab and not the row.
 * Each visit goes by an id of its own, which only what draws it reads: a
 * page's guest, a screen's router.
 */
export type TabVisit = PageVisit | ScreenVisit;

/**
 * A visit as a tab shows it: a tab's first visit goes by the tab's own id
 * and keeps no `visitId`, a later one by its own (`visitIdOf`).
 */
type Shown<V extends TabVisit> = Omit<V, "visitId"> & { visitId?: string };

/** A tab of the window: what it is (`TabHistory`), showing one visit. */
export type WindowTab = TabHistory & (Shown<PageVisit> | Shown<ScreenVisit>);

/** What describes the tab whatever it shows, which every visit keeps (`lifeOf`). */
export type TabLife = Omit<TabHistory, "future" | "past">;

/**
 * What a tab is, whatever it shows, and where it has been.
 *
 * History belongs to a tab rather than to the window: back moves you to a
 * different tab only from the start of one a link opened, which closes
 * (`backToOpenerOf`). A
 * page keeps its guest's native history and a screen its router's; past and
 * future retain visits across the boundary between screens and pages.
 */
interface TabHistory {
  /**
   * On a page drawn inside a surface of the window rather than in a strip
   * (a page's file in its tab's viewer, Quick Look), where it is drawn. Such
   * a page has no group and is no tab the person or an agent names.
   */
  drawnIn?: DrawnIn;
  future?: TabVisit[];
  /**
   * The tab group it is in, by the group's own id (`newGroupKey`), which
   * names no chat or draft: none for a page an agent made with no tab yet,
   * or a page drawn inside a surface (`drawnIn`).
   */
  group?: string;
  /**
   * The tab's own id, minted as it opens and kept through every visit, a
   * move between groups or windows, and a close and reopen: what agents,
   * links, the strip and every op name it by.
   */
  id: string;
  /**
   * The group it last moved here from, which tells the chat whose group it
   * joined, or left, that it moved rather than opened or closed.
   */
  movedFrom?: string;
  /**
   * Ids a link written by an earlier build can name it by, from before a
   * reopen kept a tab's id. Nothing adds to it.
   */
  reopenedFrom?: string[];
  /** The chat whose agent opened it; absent for a tab the person opened. */
  openedBy?: ChatId;
  /**
   * On a page an agent opened, that it opened the page to show the person
   * (`window show`) rather than to work in, so the page lays out at its
   * side's own width.
   */
  shownToPerson?: true;
  /**
   * On a chat's tab, when the person last sent the chat a message from it.
   * Of a chat's tabs, the one sent from last is where its agent works
   * (`workingTabOf`).
   */
  promptedAt?: number;
  /**
   * The side of its group the tab stands on: absent for the first, the left,
   * and 1 for the second, the right, which a group has only while some tab
   * stands there (`groupLayoutOf`).
   */
  side?: 1;
  /**
   * On a page opened at an app's own site for a sign-in still waited on
   * (`useSiteSignIn`): the app, the chat that asked, and when the app's
   * connection record was last written as the site opened, and `adopted`
   * when it was a tab already on the site that no press opened. Kept with the
   * tab, so the bar with Done is over it again after a launch and goes when
   * the tab does. A tab a link or popup of the page brings to the front takes
   * the mark, and `passedFrom` names the tabs it came through, the first
   * one first, for the close of this one to hand it back.
   */
  signIn?: {
    adopted?: true;
    chatId?: ChatId;
    from?: number;
    passedFrom?: string[];
    slug: string;
  };
  /** Visits across the screen/browser boundary; each guest keeps its native history. */
  past?: TabVisit[];
}

export function originOf(url: string | undefined): string | undefined {
  if (!url) {
    return;
  }
  try {
    return new URL(url).origin;
  } catch {
    return;
  }
}

/**
 * The address a new tab opens at: a new chat, which is the new tab, its
 * draft named in the address once it has words (`newChatHref`).
 */
export const NEW_TAB_HREF = "/chats";

/** The web's starting view beside a chat: an address field over the sites kept and lately seen. */
export const BROWSER_HREF = "/browser";

/** The address of the apps: the tab the Apps place opens on. */
export const APPS_HREF = "/apps";

/** The address a group's new tab opens at: a new chat, in every group. */
export function newTabHrefOf(_group?: string): string {
  return NEW_TAB_HREF;
}
