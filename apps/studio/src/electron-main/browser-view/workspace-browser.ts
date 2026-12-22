import {
  applyMapChanges,
  type BrowserTargetId,
  type HostClient,
  type MapChanges,
  ownFolder,
  type PagePicker,
} from "@instrument-org/workspace/electron";
import path from "node:path";
import { sleep } from "radashi";

import { workspaceWorkFoldersDir } from "../lib/get-workspace-folder";
import {
  hostClientNow,
  isWorkspaceNotStarted,
  postToHost,
  whenHostReady,
} from "../lib/workspace-host-client";
import { log } from "./log";

/**
 * What the in-app browser tells and asks the running workspace of the
 * agents' work in its pages, through the workspace host client.
 */

/** How long the first try to follow a stream of the workspace's again waits after it failed or ended. */
const FOLLOW_AGAIN_FIRST_MS = 1000;
/** The longest a try to follow a stream again waits, each wait twice the one before. */
const FOLLOW_AGAIN_MOST_MS = 30_000;

/**
 * Keeps `copy` up to date with a map the workspace streams, from once it has
 * started. A stream that fails or ends is followed again after a wait that
 * doubles each time, from `FOLLOW_AGAIN_FIRST_MS` up to
 * `FOLLOW_AGAIN_MOST_MS`, and back to the first once a change arrives; it
 * starts with the map whole, so nothing it missed meanwhile is lost.
 */
function followMap<K, V>(
  copy: Map<K, V>,
  what: string,
  open: (host: HostClient) => Promise<AsyncIterable<MapChanges<K, V>>>,
): void {
  void (async () => {
    let wait = FOLLOW_AGAIN_FIRST_MS;
    for (;;) {
      try {
        const host = await whenHostReady();
        for await (const changes of await open(host)) {
          applyMapChanges(copy, changes);
          wait = FOLLOW_AGAIN_FIRST_MS;
        }
        log.warn(`The stream of ${what} ended; following it again`);
      } catch (error) {
        log.error(`Lost the stream of ${what}; following it again`, error);
      }
      await sleep(wait);
      wait = Math.min(wait * 2, FOLLOW_AGAIN_MOST_MS);
    }
  })();
}

/** When an agent last worked in each guest, as the workspace last said. */
const agentActivity = new Map<BrowserTargetId, number>();

/**
 * Keeps the last agent activity in each guest as the workspace says it,
 * from once it has started, so `lastBrowserAgentActivity` answers at once.
 */
export function followBrowserAgentActivity(): void {
  followMap(agentActivity, "the agents' activity in the browser", (host) =>
    host.internal.browser.live.agentActivity(),
  );
}

/** When an agent last worked in a guest, in ms, or nothing when none has since launch. */
export function lastBrowserAgentActivity(
  targetId: BrowserTargetId,
): number | undefined {
  return agentActivity.get(targetId);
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
 * page draws, made where it is missing, where a download the agent's own
 * click or navigation started goes. Undefined for a page no session acted
 * in, whose downloads are the person's, and for a folder reached through a
 * link or that cannot be made, whose download goes to the person's place
 * too: the browser saves there as the app, outside every sandbox, and a
 * program the agent ran can put a link at any name in the work folder, so
 * nothing from the work folders' own folder down may be one (`ownFolder`).
 */
export function agentDownloadsFolder(
  targetId: BrowserTargetId,
): string | undefined {
  const folder = agentDownloadsFolders.get(targetId);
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
 * Whether an agent with a turn running right now has driven the tab a page
 * draws; false where no workspace answers now (`isWorkspaceNotStarted`),
 * when none can have: before the start, and between two runs of the host
 * process, whose turns ended with the run.
 */
export async function isDrivenByWorkingAgent(
  targetId: BrowserTargetId,
): Promise<boolean> {
  try {
    return await hostClientNow().internal.browser.isDrivenByWorkingAgent({
      targetId,
    });
  } catch (error) {
    if (isWorkspaceNotStarted(error)) {
      return false;
    }
    throw error;
  }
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
