import { describe, expect, it } from "vitest";

import { publisher } from "../rpc/publisher";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { appChanged } from "./apps/changed";
import { appListChanges, chatSettles, taskAskOpens } from "./host-events";

describe("host events", () => {
  it("hands the host each chat that settled", async () => {
    const controller = new AbortController();
    const settles = chatSettles({ signal: controller.signal });
    const next = settles.next();
    const settled = {
      id: ChatIdSchema.parse("host-events"),
      sessionId: StoreId.newSessionId(),
    };
    publisher.publish("chat.settled", settled);
    expect((await next).value).toEqual({ ...settled, askedElsewhere: false });
    controller.abort();
  });

  it("hands the host a task's card while its chat works", async () => {
    const controller = new AbortController();
    const id = ChatIdSchema.parse("host-events-asks");
    const settledChat = ChatIdSchema.parse("host-events-settled");
    const opens = taskAskOpens({
      isWorking: (chat) => Promise.resolve(chat !== settledChat),
      signal: controller.signal,
    });
    const next = opens.next();
    publisher.publish("ask.opened", { askId: "own", byTask: false, id });
    publisher.publish("ask.opened", {
      askId: "settled",
      byTask: true,
      id: settledChat,
    });
    publisher.publish("ask.opened", { askId: "task", byTask: true, id });
    expect((await next).value).toEqual({ askId: "task", id });
    controller.abort();
  });

  it("hands the host each change to the apps", async () => {
    const controller = new AbortController();
    const changes = appListChanges(controller.signal);
    const next = changes.next();
    await appChanged("drafts");
    expect((await next).done).toBe(false);
    controller.abort();
  });
});
