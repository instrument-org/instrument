import { beforeEach, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { setWorkspaceActorRef } from "../../workspace-actor-ref";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

beforeEach(() => {
  // A workspace with no agent at work, which is all a chat's row reads of it.
  // The cast stands in for the actor the rows never read more of.
  setWorkspaceActorRef({
    getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
  } as never);
});

function tray() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.tray;
}

it("hands the menu bar the chat list with what crosses a port", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  const stop = new AbortController();

  let listed: string[] = [];
  for await (const list of await tray().liveChatList(undefined, {
    signal: stop.signal,
  })) {
    listed = list.map(({ id }) => id);
    break;
  }
  stop.abort();

  expect(listed).toContain(chatId);
});
