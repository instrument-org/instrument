import { expect, it } from "vitest";

import { VisitIdSchema } from "../../../../schemas/browser-target-id";
import { browserTargetOf } from "../../../../types";
import { lastBrowserAgentActivity } from "../../../browser-agent-activity";
import { applyInbox } from "../inbox";
import { type InboxMessage } from "../../protocol";
import {
  recordingWorkspace,
  type WorkspaceCall,
} from "../../../../test/helpers/recording-workspace";

it("registers each guest main has up with the window browser machine as a run starts, an agent's last work in one standing from when it was", async () => {
  const targetIds = [
    browserTargetOf(VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMF")),
    browserTargetOf(VisitIdSchema.parse("tab_01M3G55N35541T2M6SWPS72GMG")),
  ];
  const sent: WorkspaceCall[] = [];
  const context = {
    workspaceRef: recordingWorkspace({
      onCall: (event) => {
        sent.push(event);
      },
    }),
  };
  // The fields of the workspace's context the handler reads.
  const [left, untouched] = targetIds;
  const workedAt = Date.now() - 60_000;
  const message: InboxMessage = {
    agentAt: new Map([[left!, workedAt]]),
    targetIds,
    type: "registerTabGuests",
  };
  await applyInbox([message], context as never);
  expect(sent).toEqual(
    targetIds.map((targetId) => ({
      type: "registerBrowserTarget",
      value: targetId,
    })),
  );
  expect(lastBrowserAgentActivity(left!)).toBe(workedAt);
  expect(lastBrowserAgentActivity(untouched!)).toBeUndefined();
});
