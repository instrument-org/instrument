import {
  applyMapChanges,
  type BrowserTargetId,
  ownFolder,
  type PagePicker,
} from "@instrument-org/workspace/electron";
import {
  type HostClient,
  type MapChanges,
} from "@instrument-org/workspace/workspace-host-protocol";
import path from "node:path";

import { followHost } from "../lib/follow-host";
import { workspaceWorkFoldersDir } from "../lib/get-workspace-folder";
import { postToHost } from "../lib/tell-host";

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

/**
 * The downloads folder of the chat whose session last acted in the tab a
 * page draws, or while the workspace has named none, the folder the page was
 * made with (`madeWith`), made where it is missing, where a download the
 * agent's own click or navigation started goes. Undefined for a page no
 * session acted in, whose downloads are the person's, and for a folder reached through a
 * link or that cannot be made, whose download goes to the person's place
 * too: the browser saves there as the app, outside every sandbox, and a
 * program the agent ran can put a link at any name in the work folder, so
 * nothing from the work folders' own folder down may be one (`ownFolder`).
 */
export function agentDownloadsFolder(
  targetId: BrowserTargetId,
  madeWith: null | string = null,
): string | undefined {
  const folder = agentDownloadsFolders.get(targetId) ?? madeWith;
  if (folder === null) {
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

/** A page asked for a window of its own, which the app opened as the tab `tabId`. */
export function notePageOpenedTab(
  from: BrowserTargetId,
  { tabId, url }: { tabId: string; url: string },
): void {
  postToHost({ from, tabId, type: "notePageOpenedTab", url });
}

/** A download a page an agent drives started at `path`, or ended; `id` ties its end to its beginning. */
export function notePageDownload(
  from: BrowserTargetId,
  id: string,
  {
    path: file,
    state,
  }: { path: string; state: "canceled" | "completed" | "failed" | "running" },
): void {
  postToHost({ from, id, path: file, state, type: "notePageDownload" });
}

/** A picker the page in tab `from` was refused while an agent drove it. */
export function notePageRefusedPicker(
  from: BrowserTargetId,
  picker: PagePicker,
): void {
  postToHost({ from, picker, type: "notePageRefusedPicker" });
}
