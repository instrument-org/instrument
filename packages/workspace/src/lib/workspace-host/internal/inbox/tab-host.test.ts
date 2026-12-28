import { expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../../rpc/base";
import { VisitIdSchema } from "../../../../schemas/browser-target-id";
import { browserTargetOf } from "../../../../types";
import { lastBrowserAgentActivity } from "../../../browser-agent-activity";
import { applyInbox } from "../inbox";
import { type InboxMessage } from "../../protocol";
import { createMockServices } from "../../../../test/helpers/mock-services";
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
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: recordingWorkspace({
        onCall: (event) => {
          sent.push(event);
        },
      }),
    }),
  };
  const [left, untouched] = targetIds;
  const workedAt = Date.now() - 60_000;
  const message: InboxMessage = {
    agentAt: new Map([[left!, workedAt]]),
    targetIds,
    type: "registerTabGuests",
  };
  await applyInbox([message], context);
  expect(sent).toEqual(
    targetIds.map((targetId) => ({
      type: "registerBrowserTarget",
      value: targetId,
    })),
  );
  expect(lastBrowserAgentActivity(left!)).toBe(workedAt);
  expect(lastBrowserAgentActivity(untouched!)).toBeUndefined();
});
