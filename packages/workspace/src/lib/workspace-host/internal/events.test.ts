import { describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { publisher } from "../../../rpc/publisher";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { StoreId } from "../../../schemas/store-id";
import { recordChanged } from "../../record-changes";
import { getWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

function events() {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.events;
}

describe("the events main hears from the host", () => {
  it("hands over record changes of the kinds named", async () => {
    const id = ChatIdSchema.parse("events-kinds");
    const changes = await events().recordChanges({
      kinds: ["messages"],
      live: false,
    });
    const next = changes.next();
    recordChanged(id, "session");
    recordChanged(id, "messages");
    expect((await next).value).toEqual([{ id, kind: "messages" }]);
    await changes.return();
  });

  it("ends a stream once main's signal aborts", async () => {
    const controller = new AbortController();
    const ends = await events().turnEnds(undefined, {
      signal: controller.signal,
    });
    const next = ends.next();
    const ended = {
      id: ChatIdSchema.parse("events-abort"),
      sessionId: StoreId.newSessionId(),
    };
    publisher.publish("session.done", ended);
    expect((await next).value).toEqual(ended);
    const after = ends.next();
    controller.abort();
    await expect(after).rejects.toThrow();
  });
});
