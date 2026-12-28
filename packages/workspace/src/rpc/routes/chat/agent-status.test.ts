import { call } from "@orpc/server";
import { describe, expect, it } from "vitest";

import { holdWake } from "../../../lib/chat/wake-queue";
import { getWorkspaceConfig } from "../../../lib/workspace-config";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { recordingWorkspace } from "../../../test/helpers/recording-workspace";
import { agentStatus } from "./agent-status";
import { createMockServices } from "../../../test/helpers/mock-services";

/** A session actor, as far as the counts read one. */
function sessionActor({ alive }: { alive: boolean }) {
  return {
    getSnapshot: () => ({
      hasTag: (tag: string) => alive && tag === "agent.alive",
    }),
  };
}

describe("counting the work a quit would stop", () => {
  it("counts a chat about to hear how its task ended, and one at work once", async () => {
    const atWork = await chatFor(StoreId.newSessionId());
    const resting = await chatFor(StoreId.newSessionId());
    const workspaceRef = recordingWorkspace({
      state: {
        sessionRefsByChatId: new Map([
          [atWork, [sessionActor({ alive: true })]],
          [resting, [sessionActor({ alive: false })]],
        ]),
      },
    });
    const counts = async () => {
      const options = {
        context: {
          hasStarted: true,
          services: createMockServices({ workspace: workspaceRef }),
          workspaceConfig: getWorkspaceConfig(),
          workspaceRef,
        },
      };
      const agents = await call(
        agentStatus.aliveAgentCount,
        undefined,
        options,
      );
      const chats = await call(agentStatus.aliveChatCount, undefined, options);
      return { agents: agents.count, chats: chats.count };
    };
    expect(await counts()).toEqual({ agents: 1, chats: 1 });

    const releases = [holdWake(atWork), holdWake(resting)];

    expect(await counts()).toEqual({ agents: 2, chats: 2 });
    for (const release of releases) {
      release();
    }
    expect(await counts()).toEqual({ agents: 1, chats: 1 });
  });
});
