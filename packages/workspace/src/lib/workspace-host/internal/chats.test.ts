import path from "node:path";
import { expect, it, onTestFinished } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { type SessionMessage } from "../../../schemas/session/message";
import { recordAsk } from "../../chat/asks";
import { ChatWrites } from "../../chat-writes";
import { createSession } from "../../create-session";
import { forgetDraft, noteDraftWaits } from "../../drafts/under-way";
import { getWorkspaceConfig } from "../../workspace-config";
import { workspacePlaces } from "../../workspace-places";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { createMockServices } from "../../../test/helpers/mock-services";

function chats() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    }),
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
    path.join(workspacePlaces().rootDir, "Reports"),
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
    path.join(workspacePlaces().rootDir, "Reports"),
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

/** A message the person sent from the draft. */
function said(
  sessionId: StoreId.Session,
  text: string,
  fromDraft: string,
): SessionMessage.UserWithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  return {
    id,
    metadata: { ...metadata, fromDraft },
    parts: [
      {
        metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
        text,
        type: "text",
      },
    ],
    role: "user",
  };
}

it("hands main a chat's messages from drafts, and the drafts a send is under way for", async () => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  (await createSession({ chatId, sessionId }))._unsafeUnwrap();
  const saved = await ChatWrites.saveMessageWithParts(
    said(sessionId, "Plan the garden beds.", "garden"),
    chatId,
  );
  expect(saved.isOk() ? undefined : saved.error).toBeUndefined();
  noteDraftWaits("orchard", chatId, { sessionId, whenDone: "w1" });
  onTestFinished(() => {
    forgetDraft("orchard");
  });

  expect(await chats().draftMessagesIn({ chatId })).toEqual({
    messages: new Map([["garden", { isUnanswered: true, sessionId }]]),
    underWay: ["orchard"],
  });
});
