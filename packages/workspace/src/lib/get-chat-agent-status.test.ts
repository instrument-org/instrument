import { expect, it } from "vitest";

import { ChatAgentStatusSchema } from "../schemas/chat-agent-status";
import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { getChatAgentStatus } from "./get-chat-agent-status";

it("names the draft each waiting message was sent from, which a window tells its going by", () => {
  const id = ChatIdSchema.parse("2026-12-01-harbor");
  const createdAt = new Date(0);
  const workspace = recordingWorkspace({
    state: {
      sessionRefsByChatId: {
        get: () => [
          {
            getSnapshot: () => ({
              context: {
                sessionId: StoreId.newSessionId(),
                whenDone: [
                  { createdAt, fromDraft: "draft-1", id: "a", prompt: "beta" },
                ],
              },
              tags: new Set(["agent.alive"]),
            }),
          },
        ],
      },
    },
  });

  // Parsed as the route sends it, which leaves out what its schema lacks.
  const [actor] = ChatAgentStatusSchema.parse(
    getChatAgentStatus({ id, workspace })._unsafeUnwrap(),
  ).sessionActors;
  expect(actor?.whenDone).toEqual([
    { createdAt, fromDraft: "draft-1", id: "a", prompt: "beta" },
  ]);
});
