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
    { chatId, sessionId, signal: undefined },
    "folder",
    path.join(getWorkspaceConfig().rootDir, "Reports"),
  );

  expect(
    (await chats().openAsks({ chatId })).map(({ askedAt, id }) => ({
      askedAt,
      id,
    })),
  ).toEqual([{ askedAt: expect.any(Date), id: askId }]);
});

it("hands main the asks raised since a time, for every chat named in one call", async () => {
  const sessionId = StoreId.newSessionId();
  const waiting = await chatFor(sessionId);
  const askId = await recordAsk(
    { chatId: waiting, sessionId, signal: undefined },
    "folder",
    path.join(getWorkspaceConfig().rootDir, "Reports"),
  );
  const quiet = await chatFor(StoreId.newSessionId());
  const since = Date.now() - 60_000;

  const answer = await chats().asksRaisedSince({
    chatIds: [waiting, quiet],
    since,
  });
  const later = await chats().asksRaisedSince({
    chatIds: [waiting],
    since: Date.now() + 60_000,
  });

  expect(
    answer.map(({ asks, chatId }) => ({
      asks: asks.map(({ id }) => id),
      chatId,
    })),
  ).toEqual([
    { asks: [askId], chatId: waiting },
    { asks: [], chatId: quiet },
  ]);
  expect(later).toEqual([{ asks: [], chatId: waiting }]);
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

it("hands main only the replies of the session's last turn, for their links", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  (await createSession({ chatId, sessionId }))._unsafeUnwrap();
  const page =
    "https://abcdefghijkl.instrument.page/abcdefghijklmnop-spring-market-plan/";
  for (const message of [
    said(sessionId, "user", "Draft the plan."),
    said(sessionId, "assistant", "Here is a draft: https://example.com/draft"),
    said(sessionId, "user", "Share it."),
    said(sessionId, "assistant", "Publishing it."),
    said(sessionId, "assistant", `Here it is: ${page}`),
  ]) {
    const saved = await ChatWrites.saveMessageWithParts(message, chatId);
    expect(saved.isOk() ? undefined : saved.error).toBeUndefined();
  }

  expect(await chats().latestTurnReplies({ chatId, sessionId })).toEqual([
    "Publishing it.",
    `Here it is: ${page}`,
  ]);
});
