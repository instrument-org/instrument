import { type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { type BrowserTargetId } from "../../../types";
import {
  browserAgentActivityTargets,
  lastBrowserAgentActivity,
  onBrowserAgentActivity,
} from "../../browser-agent-activity";
import { isDrivenByWorkingAgent } from "../../chat/driven-tabs";
import { openTabGuest } from "../../open-tab-guest";

/** When an agent last worked in each guest, oldest first, as `lastBrowserAgentActivity` answers. */
type AgentActivity = [BrowserTargetId, number][];

function everyAgentActivity(): AgentActivity {
  return browserAgentActivityTargets().flatMap<[BrowserTargetId, number]>(
    (targetId) => {
      const at = lastBrowserAgentActivity(targetId);
      return at === undefined ? [] : [[targetId, at]];
    },
  );
}

/**
 * Every guest's last agent activity, and again each time an agent works in a
 * guest, until `signal` aborts. What changes while the last is being read
 * goes out as one.
 */
async function* agentActivity(
  signal: AbortSignal | undefined,
): AsyncGenerator<AgentActivity> {
  /** How many times an agent worked in a guest since the stream began. */
  let changes = 0;
  let wake: (() => void) | undefined;
  const stop = onBrowserAgentActivity(() => {
    changes += 1;
    wake?.();
  });
  const onAbort = () => wake?.();
  signal?.addEventListener("abort", onAbort);
  try {
    while (signal?.aborted !== true) {
      const sent = changes;
      yield everyAgentActivity();
      if (changes === sent) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      wake = undefined;
    }
  } finally {
    stop();
    signal?.removeEventListener("abort", onAbort);
  }
}

/** What main asks of the agents' work in the in-app browser, and the tab guests it has the workspace open. */
export const browser = {
  /** Whether an agent with a turn running has driven the tab the page draws (`isDrivenByWorkingAgent`). */
  isDrivenByWorkingAgent: base
    .input(type<{ targetId: BrowserTargetId }>())
    .handler(({ input }) => isDrivenByWorkingAgent(input.targetId)),
  live: {
    /**
     * When an agent last worked in each guest, as `[targetId, ms]` pairs
     * oldest first: all of them, then all again on each change.
     */
    agentActivity: base.handler(({ signal }) => agentActivity(signal)),
  },
  /**
   * Makes the guest of a window tab and sends it where the tab is
   * (`openTabGuest`), noting it with the window browser machine once it is up.
   */
  openTabGuest: base
    .input(type<Parameters<typeof openTabGuest>[0]>())
    .handler(({ context: { workspaceConfig, workspaceRef }, input }) =>
      openTabGuest(input, {
        browser: workspaceConfig.browser,
        captureException: workspaceConfig.captureException,
        register: (targetId) => {
          workspaceRef.send({
            type: "registerBrowserTarget",
            value: { targetId },
          });
        },
      }),
    ),
};
