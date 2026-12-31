import { type PagePicker } from "@instrument-org/workspace/browser";
import { ownFolder } from "@instrument-org/workspace/files";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { applyMapChanges } from "@instrument-org/workspace/workspace-host-main";
import {
  type HostClient,
  type MapChanges,
} from "@instrument-org/workspace/workspace-host-protocol";
import path from "node:path";

import { followHost } from "../lib/follow-host";
import { workspaceWorkFoldersDir } from "../lib/get-workspace-folder";
import { postToHost } from "../lib/tell-host";
import { openingOfPage, sessionOfPage } from "./page-sessions";

/**
 * What the in-app browser tells and asks the running workspace of the
 * agents' work in its pages, through the workspace host client.
 */

/**
 * Keeps `copy` up to date with a map the workspace streams, from once it has
 * started, through `followHost`; each stream starts with the map whole, so
 * nothing it missed while none was open is lost.
 */
function followMap<K, V>(
  copy: Map<K, V>,
  what: string,
  open: (host: HostClient) => Promise<AsyncIterable<MapChanges<K, V>>>,
): void {
  followHost(open, {
    each: (changes) => {
      applyMapChanges(copy, changes);
    },
    what,
  });
}

/**
 * The downloads folder of the chat whose session last acted in each tab, by
 * the pages drawing them, as the workspace last said.
 */
const agentDownloadsFolders = new Map<BrowserTargetId, string>();

/**
 * Keeps the downloads folder of the chat driving each tab as the workspace
 * says it, from once it has started, so `agentDownloadsFolder` answers at
 * once inside a download's start.
 */
export function followAgentDownloadsFolders(): void {
  followMap(agentDownloadsFolders, "the agents' downloads folders", (host) =>
    host.internal.browser.live.agentDownloadsFolders(),
  );
}

/** Where what an agent starts in a page goes (`agentDownloadsFolder`), before it is checked or made. */
export function agentDownloadsFolderNamed(
  targetId: BrowserTargetId,
): string | undefined {
  const openedTo = sessionOfPage(targetId)?.downloadsTo;
  const actedIn = agentDownloadsFolders.get(targetId);
  // A page still on its way is that of the session that sent it there,
  // whichever acted in the tab before.
  return openingOfPage(targetId) === undefined
    ? (actedIn ?? openedTo)
    : (openedTo ?? actedIn);
}

/**
 * The downloads folder of the chat whose session last acted in the tab a
 * page draws, or while the workspace has named none, of the one the page was
 * opened for (`sessionOfPage`), made where it is missing, where a download
 * the agent's own click or navigation started goes. Undefined for a page no
 * session acted in, whose downloads are the person's, and for a folder reached through a
 * link or that cannot be made, whose download goes to the person's place
 * too: the browser saves there as the app, outside every sandbox, and a
 * program the agent ran can put a link at any name in the work folder, so
 * nothing from the work folders' own folder down may be one (`ownFolder`).
 */
export function agentDownloadsFolder(
  targetId: BrowserTargetId,
): string | undefined {
  const folder = agentDownloadsFolderNamed(targetId);
  if (folder === undefined) {
    return undefined;
  }
  try {
    ownFolder({
      dir: folder,
      folder: path.dirname(workspaceWorkFoldersDir()),
      make: true,
    });
  } catch {
    return undefined;
  }
  return folder;
}

/**
 * The person used the page `targetId`, an input in it that marks its tab as
 * theirs to keep. `keptOpener` is the chat whose agent opened its tab, as
 * the tab is kept, or undefined for one not kept yet or the person's own.
 */
export function notePersonUsedTab(
  targetId: BrowserTargetId,
  keptOpener: string | undefined,
): void {
  postToHost({
    ...(keptOpener === undefined ? {} : { keptOpener }),
    targetId,
    type: "notePersonUsedTab",
  });
}

/** A page asked for a window of its own, which the app opened as the tab `tabId`, or keeps with no tab. */
export function notePageOpenedTab(
  from: BrowserTargetId,
  opened: { tabId: string; url: string },
): void {
  const by = sessionOfPage(from)?.by;
  postToHost({
    ...(by === undefined ? {} : { by }),
    from,
    ...opened,
    type: "notePageOpenedTab",
  });
}

/**
 * A download a page an agent drives started at `path`, or ended; `id` ties
 * its end to its beginning. `opening` is the address the page was asked for
 * at, where the file is all there was at it; `closedTab` that it has a tab,
 * which closes, and `keptTab` one that shows what it did before.
 */
export function notePageDownload(
  from: BrowserTargetId,
  id: string,
  download: {
    closedTab?: true;
    keptTab?: string;
    opening?: string;
    path: string;
    state: "canceled" | "completed" | "failed" | "running";
  },
): void {
  const by = sessionOfPage(from)?.by;
  postToHost({
    ...(by === undefined ? {} : { by }),
    from,
    id,
    ...download,
    type: "notePageDownload",
  });
}

/** The page in tab `from` followed a link to an app while an agent drove it, which `opened` or was refused. */
export function notePageFollowedLink(
  from: BrowserTargetId,
  { opened, url }: { opened: boolean; url: string },
): void {
  postToHost({ from, opened, type: "notePageFollowedLink", url });
}

/** A picker the page in tab `from` was refused while an agent drove it. */
export function notePageRefusedPicker(
  from: BrowserTargetId,
  picker: PagePicker,
): void {
  postToHost({ from, picker, type: "notePageRefusedPicker" });
}
