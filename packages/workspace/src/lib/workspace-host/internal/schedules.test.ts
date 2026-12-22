import { assign, createActor, setup } from "xstate";
import { beforeEach, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { type ChatId } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { setWorkspaceActorRef } from "../../workspace-actor-ref";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../host-router";

/** The part of the workspace's actor that says which chats are on their way to the Trash. */
const trashing = setup({
  types: {
    context: {} as { chatsBeingTrashed: ChatId[] },
    events: {} as { id: ChatId; type: "trash" },
  },
}).createMachine({
  context: { chatsBeingTrashed: [] },
  on: {
    trash: {
      actions: assign(({ context, event }) => ({
        chatsBeingTrashed: [...context.chatsBeingTrashed, event.id],
      })),
    },
  },
});

beforeEach(() => {
  // A workspace with no agent at work, which is all a chat's row reads of it.
  // The cast stands in for the actor the rows never read more of.
  setWorkspaceActorRef({
    getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
  } as never);
});

function schedules(workspaceRef?: unknown) {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // A stand-in for the workspace's actor with only what the procedure
    // reads, where the test reads one at all.
    workspaceRef: workspaceRef as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.schedules;
}

it("lists the chats for main's scheduler with what crosses a port", async () => {
  const chatId = await chatFor(StoreId.newSessionId());

  const listed = await schedules().listChats();

  expect(listed.map(({ id }) => id)).toContain(chatId);
});

it("tells main which chats are on their way to the Trash, then each change", async () => {
  const actor = createActor(trashing).start();
  const chatId = await chatFor(StoreId.newSessionId());
  const stop = new AbortController();

  const lists = await schedules(actor).chatsBeingTrashed(undefined, {
    signal: stop.signal,
  });
  const first = await lists.next();
  actor.send({ id: chatId, type: "trash" });
  const second = await lists.next();
  stop.abort();

  expect([first.value, second.value]).toEqual([[], [chatId]]);
});
