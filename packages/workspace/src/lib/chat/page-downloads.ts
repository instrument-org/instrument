import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type AgentSession, type BrowserTargetId } from "../../types";
import { getDownloadsDir } from "../chat-dir-utils";
import { shellPath } from "../shell-path";
import { tabOfDownloadClosedModelText } from "../../model-text/commands/page-is-download-model-text";
import { report } from "../reporter";
import {
  actsIn,
  forgetTab,
  isPopupOwed,
  pagesOfActedTabs,
  sessionOfPopup,
  tabOfPage,
} from "../tab-activity";
import { workDir } from "../work-dir";
import { forgetOpenedTabs } from "./chat-tabs";

/** A download a page an agent drives started, as the session is told of it. */
interface PageDownload {
  /** The tab that closed with nothing but the file to show, where the session may know of it. */
  closedTab?: string;
  /** The tab whose page started it, by the id agents name it by where a command or list named it, else the page's. */
  from: string;
  /** The address of a page that is not kept, the file being all there was at it: what its line names in place of the tab. */
  opening?: string;
  /** Where it is saved, as the agent's shell names it. */
  path: string;
  state: "canceled" | "completed" | "failed" | "running";
}

/** Per session, the downloads its pages started that it has not been told of, by the app's id for each. */
const owed = new Map<StoreId.Session, Map<string, PageDownload>>();

/** The folder a chat's downloads go in; none for a chat gone from the workspace. */
export function chatDownloadsFolder(chatId: ChatId): string | undefined {
  try {
    return getDownloadsDir(workDir(chatId));
  } catch {
    return undefined;
  }
}

/**
 * The downloads folder of the chat whose session last acted in a tab, by
 * each page that may draw one an agent acted in, where a download the
 * agent's own click or navigation started goes; a page missing is one no
 * session acted in, whose downloads are the person's. Paths only: the
 * browser saves there as the app, outside every sandbox, and a program the
 * agent ran can put a link at any name in the work folder, so where the
 * download lands checks the folder and makes it then (`ownFolder`).
 */
export function agentDownloadsFolders(): Map<BrowserTargetId, string> {
  const ofChat = new Map<ChatId, string | undefined>();
  const folderOf = (tabId: string) => {
    const [driver] = actsIn(tabId);
    if (!driver) {
      return undefined;
    }
    if (!ofChat.has(driver.chatId)) {
      ofChat.set(driver.chatId, chatDownloadsFolder(driver.chatId));
    }
    return ofChat.get(driver.chatId);
  };
  const folders = new Map<BrowserTargetId, string>();
  for (const { tabId, targetId } of pagesOfActedTabs()) {
    const folder = folderOf(tabId);
    if (folder !== undefined) {
      folders.set(targetId, folder);
    }
  }
  return folders;
}

/**
 * A download a page an agent drives started, saved at `path` in the chat's
 * downloads folder (`agentDownloadsFolders`): kept for the next result of the
 * session that last acted in the tab, or that its page was opened for
 * (`by`), once as it begins and again as it ends, each told once. `id` is
 * the app's for the download, which ties its end to its beginning.
 * `opening` is the address of a page that is not kept
 * (`PageDownload.opening`), whose tab, where it had one, closes
 * (`closedTab`): it is named as it closes, unless it is a popup's the session
 * was not told of, which it no longer is.
 */
export function notePageDownload(
  from: BrowserTargetId,
  id: string,
  {
    by,
    closedTab = false,
    opening,
    path,
    state,
  }: {
    by?: AgentSession;
    closedTab?: boolean;
    opening?: string;
    path: string;
    state: PageDownload["state"];
  },
): void {
  const tabId = tabOfPage(from);
  const driver = actsIn(tabId)[0] ?? sessionOfPopup(tabId) ?? by;
  if (!driver) {
    return;
  }
  const isTabKnown = closedTab && !isPopupOwed(tabId);
  if (closedTab) {
    forgetTab(tabId);
    forgetOpenedTabs(driver.chatId, new Set([tabId])).catch(report);
  }
  const downloads =
    owed.get(driver.sessionId) ?? new Map<string, PageDownload>();
  // Told once with the rest, so kept as the file ends before it was.
  const closed = isTabKnown ? tabId : downloads.get(id)?.closedTab;
  downloads.set(id, {
    ...(closed === undefined ? {} : { closedTab: closed }),
    from: tabId,
    ...(opening === undefined ? {} : { opening }),
    path: shellPath(path),
    state,
  });
  owed.set(driver.sessionId, downloads);
}

/**
 * The line a result ends with when a page it drove downloaded a file, as a
 * click on a download link does: where the file is, or that it is still
 * coming. Taken, so each is told once.
 */
export function pageDownloadsNote({
  sessionId,
}: {
  sessionId: StoreId.Session;
}): string | undefined {
  const downloads = [...(owed.get(sessionId)?.values() ?? [])];
  owed.delete(sessionId);
  if (downloads.length === 0) {
    return undefined;
  }
  return `${downloads.map((download) => pageDownloadLine(download)).join("\n")}\n`;
}

/** A download's line, and that its page's tab closed, where it did. */
function pageDownloadLine(download: PageDownload): string {
  const { closedTab } = download;
  return `${downloadedLine(download)}${closedTab === undefined ? "" : ` ${tabOfDownloadClosedModelText(closedTab)}`}`;
}

/** What became of a download, its page named by the id agents name its tab by (`from`), or by its address where it is not kept. */
function downloadedLine({ from, opening, path, state }: PageDownload): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  switch (state) {
    case "canceled":
    case "failed": {
      return `The download of ${name} ${opening === undefined ? `the page in tab ${from} started` : `from ${opening}`} ${state === "canceled" ? "was canceled" : "failed"}.`;
    }
    case "completed": {
      return `${opening ?? `The page in tab ${from}`} downloaded ${name} to ${path}.`;
    }
    case "running": {
      return `${opening ?? `The page in tab ${from}`} is downloading ${name} to ${path}; the file is incomplete until a later result says it finished.`;
    }
  }
}
