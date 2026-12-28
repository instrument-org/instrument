import { call } from "@orpc/server";
import { describe, expect, it } from "vitest";

import { chats as hostChats } from "../../lib/workspace-host/internal/chats";
import { WorkspaceNotStartedError } from "../../lib/workspace-not-started-error";
import { ChatIdSchema } from "../../schemas/chat-id";
import { type WorkspaceRPCContext } from "../base";
import { activity } from "./activity";
import { browser } from "./browser";
import { chats } from "./chats";

/** The context of a call that came before the workspace started (`hostCallContext`). */
const context: WorkspaceRPCContext = {
  hasStarted: false,
  get services(): never {
    throw new WorkspaceNotStartedError();
  },
  get workspaceConfig(): never {
    throw new WorkspaceNotStartedError();
  },
  get workspaceRef(): never {
    throw new WorkspaceNotStartedError();
  },
};
const chatId = ChatIdSchema.parse("asked-early");

async function firstOf<T>(
  open: (signal: AbortSignal) => Promise<AsyncIterable<T>>,
): Promise<T | undefined> {
  const reading = new AbortController();
  try {
    for await (const item of await open(reading.signal)) {
      return item;
    }
    return undefined;
  } finally {
    reading.abort();
  }
}

describe("a call before the workspace has started", () => {
  it("finds no tab with an agent in it", async () => {
    expect(
      await firstOf((signal) =>
        call(browser.live.inUse, undefined, { context, signal }),
      ),
    ).toEqual([]);
  });

  it("finds no message to suggest", async () => {
    expect(
      await firstOf((signal) =>
        call(chats.live.nextMessages, { id: chatId }, { context, signal }),
      ),
    ).toEqual([]);
  });

  it("lists no activity", async () => {
    expect(
      await call(
        activity.list,
        {
          filter: {},
          limit: 10,
          offset: 0,
          sort: { column: "startedAt", direction: "desc" },
        },
        { context },
      ),
    ).toEqual([]);
  });

  it("finds no ask raised", async () => {
    expect(
      await call(
        hostChats.asksRaisedSince,
        { chatIds: [chatId], since: 0 },
        { context },
      ),
    ).toEqual([{ asks: [], chatId }]);
  });
});
