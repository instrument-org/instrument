import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";

import { insertActivity, listActivity } from "../../lib/activity/store";
import { closeWorkspaceDb } from "../../lib/workspace-db";
import { chats as hostChats } from "../../lib/workspace-host/internal/chats";
import { WorkspaceNotStartedError } from "../../lib/workspace-not-started-error";
import { installPlaces, workspacePlaces } from "../../lib/workspace-places";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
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

  it("reads no request logged by an earlier run", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "before-the-start-"));
    const places = workspacePlaces();
    onTestFinished(() => {
      closeWorkspaceDb();
      installPlaces(places);
      fs.rmSync(dir, { force: true, recursive: true });
    });
    installPlaces({
      ...places,
      workspaceDbFile: AbsolutePathSchema.parse(path.join(dir, "workspace.db")),
    });
    insertActivity({
      chatId,
      connectionType: "openai",
      kind: "language",
      purpose: "chat",
      startedAt: Date.now(),
      status: "finished",
    });
    const page = {
      filter: {},
      limit: 10,
      offset: 0,
      sort: { column: "startedAt", direction: "desc" },
    } as const;
    const [logged] = await listActivity(page);
    if (!logged) {
      throw new Error("The request was not logged");
    }

    expect(await call(activity.list, page, { context })).toEqual([]);
    expect(
      await call(activity.byId, { id: logged.id }, { context }),
    ).toBeUndefined();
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
