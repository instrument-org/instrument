import path from "node:path";
import { expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { recordAsk } from "../../chat/asks";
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
