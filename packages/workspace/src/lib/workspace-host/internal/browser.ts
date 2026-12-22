import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type BrowserTargetId } from "../../../types";
import {
  browserAgentActivityTargets,
  lastBrowserAgentActivity,
  onBrowserAgentActivity,
} from "../../browser-agent-activity";
import { isDrivenByWorkingAgent } from "../../chat/driven-tabs";
import { agentDownloadsFolders } from "../../chat/page-downloads";
import { onTabActsChange } from "../../tab-activity";
import { mapChanges } from "../map-changes";

/** When an agent last worked in each guest, as `lastBrowserAgentActivity` answers. */
function everyAgentActivity(): Map<BrowserTargetId, number> {
  return new Map(
    browserAgentActivityTargets().flatMap<[BrowserTargetId, number]>(
      (targetId) => {
        const at = lastBrowserAgentActivity(targetId);
        return at === undefined ? [] : [[targetId, at]];
      },
    ),
  );
}

/** What main asks of the agents' work in the in-app browser. */
export const browser = {
  /** Whether an agent with a turn running has driven the tab the page draws (`isDrivenByWorkingAgent`). */
  isDrivenByWorkingAgent: base
    .input(type<{ targetId: BrowserTargetId }>())
    .handler(({ input }) => isDrivenByWorkingAgent(input.targetId)),
  live: {
    /**
     * When an agent last worked in each guest, in ms: all of them, then
     * the guests whose activity changed each time an agent works in one.
     */
    agentActivity: base.handler(({ signal }) =>
      mapChanges({
        onChange: onBrowserAgentActivity,
        read: everyAgentActivity,
        signal,
      }),
    ),
    /**
     * The downloads folder of the chat whose session last acted in a tab, by
     * each page that may draw one (`agentDownloadsFolders`): all of them,
     * then the pages whose folder changed each time a session acts in a tab
     * or a page is named drawing one.
     */
    agentDownloadsFolders: base.handler(({ signal }) =>
      mapChanges({
        onChange: onTabActsChange,
        read: agentDownloadsFolders,
        signal,
      }),
    ),
  },
};
