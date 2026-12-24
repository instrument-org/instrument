import { expect, it, vi } from "vitest";

import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { ChatWrites } from "./chat-writes";
import { reportClaudeReplayProblem } from "./report-claude-replay-problem";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

const ERROR = new Error("History left out");
const DATA = { messages: 4 };

it("tells the person which chat a reply was written without all of", async () => {
  const reportUnseenError = vi.fn(() => Promise.resolve());
  setWorkspaceConfig({ ...getWorkspaceConfig(), reportUnseenError });
  const sessionId = StoreId.newSessionId();
  const chat = await chatFor(sessionId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text: "Plan the garden",
          type: "text",
        },
      ],
      role: "user",
    },
    chat,
  );
  const problem = { data: DATA, error: ERROR, sessionId };

  await reportClaudeReplayProblem({ ...problem, leftOut: true });
  // It got all of the history as text, so there is nothing to tell.
  await reportClaudeReplayProblem({ ...problem, leftOut: false });

  const context = { area: "ai-gateway", data: DATA };
  expect(reportUnseenError.mock.calls).toEqual([
    [
      ERROR,
      {
        context,
        shown: {
          body: expect.any(String),
          chatId: chat,
          chatTitle: "Plan the garden",
          evenIfSent: true,
          title: expect.any(String),
        },
      },
    ],
    [ERROR, { context, shown: undefined }],
  ]);
});
