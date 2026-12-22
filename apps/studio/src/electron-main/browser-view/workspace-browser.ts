import {
  type BrowserTargetId,
  type PagePicker,
} from "@instrument-org/workspace/electron";

import {
  hostClient,
  postToHost,
  whenHostReady,
  WorkspaceNotStartedError,
} from "../lib/workspace-host-client";
import { log } from "./log";

/**
 * What the in-app browser tells and asks the running workspace of the
 * agents' work in its pages, through the workspace host client.
 */

/** When an agent last worked in each guest, as the workspace last said. */
let agentActivity = new Map<BrowserTargetId, number>();

/**
 * Keeps the last agent activity in each guest as the workspace says it,
 * from once it has started, so `lastBrowserAgentActivity` answers at once.
 */
export function followBrowserAgentActivity(): void {
  void (async () => {
    const host = await whenHostReady();
    for await (const activity of await host.internal.browser.live.agentActivity()) {
      agentActivity = new Map(activity);
    }
  })().catch((error: unknown) => {
    log.error("Stopped following the agents' activity in the browser", error);
  });
}

/** When an agent last worked in a guest, in ms, or nothing when none has since launch. */
export function lastBrowserAgentActivity(
  targetId: BrowserTargetId,
): number | undefined {
  return agentActivity.get(targetId);
}

/**
 * Whether an agent with a turn running right now has driven the tab a page
 * draws; false before the workspace has started, when none can have.
 */
export async function isDrivenByWorkingAgent(
  targetId: BrowserTargetId,
): Promise<boolean> {
  try {
    return await hostClient().internal.browser.isDrivenByWorkingAgent({
      targetId,
    });
  } catch (error) {
    if (error instanceof WorkspaceNotStartedError) {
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
    path,
    state,
  }: { path: string; state: "canceled" | "completed" | "failed" | "running" },
): void {
  postToHost({ from, id, path, state, type: "notePageDownload" });
}

/** A picker the page in tab `from` was refused while an agent drove it. */
export function notePageRefusedPicker(
  from: BrowserTargetId,
  picker: PagePicker,
): void {
  postToHost({ from, picker, type: "notePageRefusedPicker" });
}
