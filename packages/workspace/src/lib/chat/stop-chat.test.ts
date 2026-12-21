import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { deviceAskOfTask } from "../../schemas/task-ask";
import { chatFor } from "../../test/helpers/chat-record";
import { writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { stopChat } from "./stop-chat";

// A workspace with no session of any chat running in this process.
const workspaceRef = vi.hoisted(
  () =>
    ({
      getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
      send: () => {},
    }) as never,
);

vi.mock(import("../workspace-actor-ref"), () => ({
  getWorkspaceActorRef: () => workspaceRef,
  setWorkspaceActorRef: vi.fn(),
}));

describe("stopChat of a chat with tasks asked of other computers", () => {
  let rootDir: string;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "stop-chat-"));
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
      rootDir: WorkspaceDirSchema.parse(rootDir),
    });
    forgetChatFolders();
  });

  afterEach(async () => {
    forgetChatFolders();
    await removeChatsDir(rootDir);
  });

  it("takes back an ask not started, asks the stop of one taken, as the person's", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    await writtenIn(chatId);
    const asked = (handle: string) =>
      deviceAskOfTask({
        at: new Date(),
        brief: "Sort the photos.",
        device: DEVICE_B,
        forkedAt: StoreId.newMessageId(),
        from: DEVICE_A,
        handle,
        id: StoreId.newSessionId(),
        title: "Sort the photos",
      });
    const pending = asked("t1");
    // Asked of the device the records are written as, the one whose answer
    // to an ask naming it counts, and answered taken.
    const taken = { ...asked("t2"), device: chatRecords().device };
    for (const ask of [pending, taken]) {
      expect((await ChatWrites.deviceAsk(chatId, sessionId, ask)).isOk()).toBe(
        true,
      );
    }
    const answer = await ChatWrites.deviceAnswer(chatId, sessionId, {
      ask: taken.id,
      result: "taken",
    });
    expect(answer.isOk()).toBe(true);
    await stopChat(chatId, {
      captureException: () => {},
      workspaceRef,
    });

    const states = (
      await ChatReads.deviceAsks({ chatId, sessionId })
    )._unsafeUnwrap();
    expect(
      states
        .map(({ ask, status }) => ({
          device: ask.device,
          kind: ask.kind,
          status,
          stop: ask.stop,
        }))
        .sort((a, b) =>
          `${a.kind}${a.device}`.localeCompare(`${b.kind}${b.device}`),
        ),
    ).toEqual(
      [
        {
          device: DEVICE_B,
          kind: "task",
          status: "withdrawn",
          stop: undefined,
        },
        {
          device: chatRecords().device,
          kind: "task",
          status: "taken",
          stop: undefined,
        },
        {
          device: DEVICE_B,
          kind: "stop",
          status: "pending",
          stop: {
            ask: pending.id,
            by: "person",
            session: pending.task!.session,
          },
        },
        {
          device: chatRecords().device,
          kind: "stop",
          status: "pending",
          stop: { ask: taken.id, by: "person", session: taken.task!.session },
        },
      ].sort((a, b) =>
        `${a.kind}${a.device}`.localeCompare(`${b.kind}${b.device}`),
      ),
    );
  });
});
