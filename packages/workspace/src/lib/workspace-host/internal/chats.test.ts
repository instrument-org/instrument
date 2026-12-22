import path from "node:path";
import { expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { type SessionMessage } from "../../../schemas/session/message";
import { recordAsk } from "../../chat/asks";
import { ChatWrites } from "../../chat-writes";
import { createSession } from "../../create-session";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

function chats() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.chats;
}

it("hands main a chat's cards with what crosses a port", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const askId = await recordAsk(
    { chatId, sessionId },
    "folder",
    path.join(getWorkspaceConfig().rootDir, "Reports"),
  );

  expect(
    (await chats().chatAskStatesOf({ chatId })).map(({ ask, live }) => ({
      askedAt: ask.askedAt,
      id: ask.id,
      live,
    })),
  ).toEqual([{ askedAt: expect.any(Date), id: askId, live: true }]);
  expect(
    (await chats().openAsks({ chatId })).map(({ askedAt, id }) => ({
      askedAt,
      id,
    })),
  ).toEqual([{ askedAt: expect.any(Date), id: askId }]);
});

/** A message of `role` in the session, with one text part per text. */
function said(
  sessionId: StoreId.Session,
  role: "assistant" | "user",
  ...texts: string[]
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  return {
    id,
    metadata:
      role === "user"
        ? metadata
        : {
            ...metadata,
            finishReason: "stop",
            modelId: "test-model",
            providerId: "test-provider",
          },
    parts: texts.map((text) => ({
      metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
      text,
      type: "text",
    })),
    role,
  } as SessionMessage.WithParts;
}

it("hands main a session's last words as a notification reads them", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  (await createSession({ chatId, sessionId }))._unsafeUnwrap();
  for (const message of [
    said(sessionId, "user", "Is the report done?"),
    said(sessionId, "assistant", "Checking the **folder**."),
    said(sessionId, "assistant", "Yes, it is done."),
  ]) {
    const saved = await ChatWrites.saveMessageWithParts(message, chatId);
    expect(saved.isOk() ? undefined : saved.error).toBeUndefined();
  }

  expect(await chats().latestTurnText({ chatId, sessionId })).toBe(
    "Yes, it is done.",
  );
});
