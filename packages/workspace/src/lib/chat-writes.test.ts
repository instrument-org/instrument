import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { SessionMessagePart } from "../schemas/session/message-part";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { withTestRecords } from "../test/helpers/with-test-records";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";
import {
  archiveChat,
  markChatStopped,
  markChatUnread,
  renameChat,
  setChatStarred,
  setChatProject,
  settleChatTitle,
} from "./chat/chats";
import { addChildTask, markTaskStopped } from "./chat/children";
import { createProject } from "./chat/projects";
import { createSession } from "./create-session";
import { recordVisitedHosts } from "./browser-state";
import {
  conversationView,
  listView,
  liveView,
  mergeViews,
  stepsView,
} from "./records/views";
import { settingsFileName } from "./records/file-names";
import { recordLine } from "./records/record";
import { DEVICE_B } from "./records/test-records";
import { ChatRecords, installChatRecords } from "./records/chat-records";
import { forgetChatFolders, recordsDir } from "./record-folders";
import { usePlaces } from "../test/helpers/use-places";

/**
 * A chat written through `ChatWrites`: what a read of its records gives back
 * is what the app wrote, for everything a chat is made of.
 *
 * Dates are frozen, so the moment a write is made is the moment the record
 * carries and the two compare exactly.
 */

const records = withTestRecords();

const NOW = new Date("2026-10-14T12:00:00.000Z");

let rootDir: string;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  rootDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "chat-writes-")),
  );
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  vi.useRealTimers();
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

/** A chat with its own session written, as the app writes one. */
async function startChat(): Promise<{
  chatId: ChatId;
  sessionId: StoreId.Session;
}> {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  (await createSession({ chatId, sessionId }))._unsafeUnwrap();
  return { chatId, sessionId };
}

function userMessage(
  sessionId: StoreId.Session,
  text: string,
): SessionMessage.UserWithParts {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  return {
    id,
    metadata,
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

/** A reply, under way until it is given a `finishedAt`. */
function assistantMessage(
  sessionId: StoreId.Session,
  { finishedAt }: { finishedAt?: Date } = {},
): SessionMessage.Assistant {
  return {
    id: StoreId.newMessageId(),
    metadata: {
      createdAt: new Date(),
      ...(finishedAt && { finishedAt }),
      finishReason: finishedAt ? "stop" : "unknown",
      modelId: "test-model",
      providerId: "test-provider",
      sessionId,
    },
    role: "assistant",
  };
}

/** A `bash` call of the reply's, in whichever state it has reached. */
function toolCall(
  message: SessionMessage.Assistant,
  {
    id = StoreId.newPartId(),
    output,
    preliminary,
    state,
  }: {
    id?: StoreId.Part;
    output?: unknown;
    preliminary?: boolean;
    state: "input-available" | "input-streaming" | "output-available";
  },
): SessionMessagePart.Type {
  return SessionMessagePart.coerce({
    input: { command: "ls" },
    metadata: {
      createdAt: new Date(),
      ...(output === undefined ? {} : { endedAt: new Date() }),
      id,
      messageId: message.id,
      sessionId: message.metadata.sessionId,
    },
    ...(output === undefined ? {} : { output }),
    ...(preliminary === undefined ? {} : { preliminary }),
    state,
    toolCallId: `call-${message.id}`,
    type: "tool-bash",
  });
}

/** A part of the reply, as a write takes it. */
function textPart(
  message: SessionMessage.Assistant,
  { state, text }: { state: "done" | "streaming"; text: string },
): SessionMessagePart.Type {
  return {
    metadata: {
      createdAt: new Date(),
      id: StoreId.newPartId(),
      messageId: message.id,
      sessionId: message.metadata.sessionId,
    },
    state,
    text,
    type: "text",
  };
}

it("renames a chat over a newer title from another computer that was not read yet", async () => {
  const { chatId, sessionId } = await startChat();
  const title = async () =>
    (await ChatReads.session({ chatId, sessionId }))._unsafeUnwrap().title;
  // Read, so the chat is held as it was before the other computer's file.
  await title();
  await fs.writeFile(
    path.join(records.dirOf(chatId), settingsFileName(DEVICE_B)),
    recordLine({
      at: new Date(NOW.getTime() + 3_600_000),
      device: DEVICE_B,
      field: "title",
      seq: 0,
      session: sessionId,
      t: "set",
      value: { auto: false, text: "Theirs" },
    }),
  );

  await renameChat(chatId, "Mine");
  await records.service.catchUp(chatId);

  expect(await title()).toBe("Mine");
});

describe("a chat written through its records", () => {
  it("gives the conversation back as it was written", async () => {
    const { chatId, sessionId } = await startChat();

    const asked = userMessage(sessionId, "What is in this folder?");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
    const replying = assistantMessage(sessionId);
    (await ChatWrites.saveMessage(replying, chatId))._unsafeUnwrap();
    const call = toolCall(replying, { state: "input-available" });
    (await ChatWrites.savePart(call, chatId))._unsafeUnwrap();
    const ran = toolCall(replying, {
      id: call.metadata.id,
      output: { exitCode: 0, stdout: "a.md" },
      state: "output-available",
    });
    (
      await ChatWrites.updatePart(
        {
          chatId,
          messageId: replying.id,
          partId: call.metadata.id,
          sessionId,
        },
        () => ran,
      )
    )._unsafeUnwrap();
    const said = textPart(replying, { state: "done", text: "One file." });
    (await ChatWrites.savePart(said, chatId))._unsafeUnwrap();
    const replied = assistantMessage(sessionId, { finishedAt: new Date() });
    (
      await ChatWrites.saveMessage({ ...replied, id: replying.id }, chatId)
    )._unsafeUnwrap();

    const read = await records.service.read(chatId);
    expect(
      mergeViews(
        conversationView(read, sessionId),
        await stepsView(read, sessionId),
      ),
    ).toEqual([
      asked,
      {
        ...replied,
        id: replying.id,
        parts: [ran, said],
      },
    ]);
  });

  it("puts a message sent behind a reply that began while it was made ready", async () => {
    const { chatId, sessionId } = await startChat();
    const ready = userMessage(sessionId, "And 6 times 7?");
    const replying = assistantMessage(sessionId);
    (await ChatWrites.saveMessage(replying, chatId))._unsafeUnwrap();

    const sent = (await ChatWrites.sendMessage(ready, chatId))._unsafeUnwrap();

    const history = (
      await ChatReads.history({ chatId, sessionId })
    )._unsafeUnwrap();
    expect(history.messages.map(({ id }) => id)).toEqual([
      replying.id,
      sent.id,
    ]);
    expect(history.messages[1]).toEqual(sent);
  });

  it("takes a message retracted out of the conversation", async () => {
    const { chatId, sessionId } = await startChat();
    const kept = userMessage(sessionId, "Keep this one.");
    const dropped = userMessage(sessionId, "Not this one.");
    (await ChatWrites.saveMessageWithParts(kept, chatId))._unsafeUnwrap();
    (await ChatWrites.saveMessageWithParts(dropped, chatId))._unsafeUnwrap();

    (await ChatWrites.retract(chatId, sessionId, [dropped.id]))._unsafeUnwrap();

    const read = await records.service.read(chatId);
    expect(conversationView(read, sessionId)).toEqual([kept]);
  });

  it("starts a session once, with the boundary it carries, and leaves one the chat has as it is", async () => {
    const { chatId, sessionId } = await startChat();
    const asked = userMessage(sessionId, "Find three hotels.");
    const later = userMessage(sessionId, "And a car.");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
    (await ChatWrites.saveMessageWithParts(later, chatId))._unsafeUnwrap();
    const start = {
      createdAt: new Date(),
      forkedAt: asked.id,
      handle: "t1",
      id: StoreId.newSessionId(),
      parent: sessionId,
      startedAs: "Find hotels",
    };

    (
      await ChatWrites.startSession(chatId, start, {
        rollover: { after: asked.id, usableTokens: 1000 },
      })
    )._unsafeUnwrap();
    (
      await ChatWrites.startSession(
        chatId,
        { ...start, startedAs: "Rent a car" },
        { rollover: { after: later.id }, stoppedBy: "app" },
      )
    )._unsafeUnwrap();

    const log = await fs.readFile(
      path.join(
        records.dirOf(chatId),
        `${start.id}.${records.service.device}.jsonl`,
      ),
      "utf8",
    );
    expect(log.match(/"t":"(session|rollover|stop)"/g)).toEqual([
      '"t":"session"',
      '"t":"rollover"',
    ]);
    const task = (
      await ChatReads.session({ chatId, sessionId: start.id })
    )._unsafeUnwrap();
    expect(task).toMatchObject({
      rolledOverAfterMessageId: asked.id,
      rolledOverUnderUsableTokens: 1000,
      title: "Find hotels",
    });
    expect(task.stoppedBy).toBeUndefined();
  });

  it("starts a task's log from the chat it was forked from", async () => {
    const { chatId, sessionId } = await startChat();
    const asked = userMessage(sessionId, "Find three hotels.");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();

    const task = await addChildTask(chatId, {
      createdAt: new Date(),
      forkedAtMessageId: asked.id,
      id: StoreId.newSessionId(),
      title: "Find hotels",
      updatedAt: new Date(),
    });
    const reported = userMessage(task.id, "Three, all near the station.");
    (await ChatWrites.saveMessageWithParts(reported, chatId))._unsafeUnwrap();

    const read = await records.service.read(chatId);
    expect(read.chat.sessions.find(({ id }) => id === task.id)).toMatchObject({
      forkedAt: asked.id,
      handle: "t1",
      parent: sessionId,
      startedAs: "Find hotels",
    });
    // Its history is its chat's up to the fork, then its own.
    expect(
      conversationView(read, task.id).map((message) => message.id),
    ).toEqual([asked.id, reported.id]);
  });

  it("holds a part that is still arriving, and writes the one that settles it", async () => {
    const { chatId, sessionId } = await startChat();
    const replying = assistantMessage(sessionId);
    (await ChatWrites.saveMessage(replying, chatId))._unsafeUnwrap();
    const typing = toolCall(replying, { state: "input-streaming" });

    (await ChatWrites.savePart(typing, chatId))._unsafeUnwrap();
    const streaming = textPart(replying, { state: "streaming", text: "One f" });
    (await ChatWrites.savePart(streaming, chatId))._unsafeUnwrap();

    // Both are the turn's, and a read of the chat shows them without their
    // being written.
    const arriving = await records.service.read(chatId);
    expect(await stepsView(arriving, sessionId)).toEqual([]);
    expect(conversationView(arriving, sessionId)).toEqual([
      { ...replying, parts: [] },
    ]);
    expect(
      liveView(arriving, sessionId).flatMap((message) => message.parts),
    ).toEqual([typing, streaming]);

    const ran = toolCall(replying, {
      id: typing.metadata.id,
      output: { exitCode: 0, stdout: "a.md" },
      state: "output-available",
    });
    (await ChatWrites.savePart(ran, chatId))._unsafeUnwrap();

    const settled = await records.service.read(chatId);
    expect(await stepsView(settled, sessionId)).toEqual([
      { ...replying, parts: [ran] },
    ]);
    // The turn no longer holds what it settled.
    expect(
      liveView(settled, sessionId).flatMap((message) => message.parts),
    ).toEqual([streaming]);
  });

  it("holds a shell call's facts for a chat that is gone, since they are not words to keep", async () => {
    const messageId = StoreId.newMessageId();
    const sessionId = StoreId.newSessionId();
    // Folders found as the app finds them, which has none for an unknown id.
    const service = new ChatRecords({
      app: "0.0.0-test",
      device: DEVICE_B,
      dirOf: recordsDir,
      fsync: false,
    });
    installChatRecords(service);
    onTestFinished(async () => {
      await service.dispose();
    });
    const saved = await ChatWrites.savePart(
      {
        data: {
          apps: [],
          counts: [],
          files: [],
          hosts: ["www.example.com"],
          settled: false,
          step: StoreId.newPartId(),
        },
        metadata: {
          createdAt: NOW,
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        type: "data-stepFacts",
      },
      ChatIdSchema.parse("no-such-chat"),
    );
    expect(saved.isOk()).toBe(true);
  });

  it("writes a preliminary output only once the call has its own", async () => {
    const { chatId, sessionId } = await startChat();
    const replying = assistantMessage(sessionId);
    (await ChatWrites.saveMessage(replying, chatId))._unsafeUnwrap();
    const call = toolCall(replying, { state: "input-available" });
    (await ChatWrites.savePart(call, chatId))._unsafeUnwrap();
    const ids = {
      chatId,
      messageId: replying.id,
      partId: call.metadata.id,
      sessionId,
    };
    const output = (preliminary: boolean) =>
      toolCall(replying, {
        id: call.metadata.id,
        output: { exitCode: 0, stdout: "a.md" },
        preliminary,
        state: "output-available",
      });

    (await ChatWrites.updatePart(ids, () => output(true)))._unsafeUnwrap();

    const preliminary = await records.service.read(chatId);
    expect(
      (await stepsView(preliminary, sessionId)).flatMap(
        (message) => message.parts,
      ),
    ).toEqual([call]);
    expect(
      liveView(preliminary, sessionId).flatMap((message) => message.parts),
    ).toEqual([output(true)]);

    const own = output(false);
    (await ChatWrites.updatePart(ids, () => own))._unsafeUnwrap();

    const settled = await records.service.read(chatId);
    expect(
      (await stepsView(settled, sessionId)).flatMap((message) => message.parts),
    ).toEqual([own]);
  });

  it("says where a session's context window was reset", async () => {
    const { chatId, sessionId } = await startChat();
    const asked = userMessage(sessionId, "Carry on.");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
    (
      await ChatWrites.rollover({
        after: asked.id,
        chatId,
        sessionId,
        usableTokens: 120_000,
        windows: undefined,
      })
    )._unsafeUnwrap();

    const read = await records.service.read(chatId);
    expect(read.chat.sessions[0]?.rollover).toEqual({
      after: asked.id,
      usableTokens: 120_000,
    });
  });

  it("says who stopped a task's turn, and says it once", async () => {
    const { chatId } = await startChat();
    const task = await addChildTask(chatId, {
      createdAt: new Date(),
      id: StoreId.newSessionId(),
      title: "Find hotels",
      updatedAt: new Date(),
    });

    await markTaskStopped(chatId, task.id, "person");
    // The same stop again says nothing new.
    await markTaskStopped(chatId, task.id, "person");

    const read = await records.service.read(chatId);
    expect(
      read.chat.sessions.find(({ id }) => id === task.id)?.stopped,
    ).toEqual({ at: NOW, by: "person" });
    const log = await fs.readFile(
      path.join(
        records.dirOf(chatId),
        `${task.id}.${records.service.device}.jsonl`,
      ),
      "utf8",
    );
    expect(log.match(/"t":"stop"/g)).toHaveLength(1);
  });

  it("says a second stop by the same person once a turn came between", async () => {
    const { chatId } = await startChat();
    const task = await addChildTask(chatId, {
      createdAt: new Date(),
      id: StoreId.newSessionId(),
      title: "Find hotels",
      updatedAt: new Date(),
    });
    await markTaskStopped(chatId, task.id, "person");
    const later = new Date(NOW.getTime() + 1000);
    vi.setSystemTime(later);
    (
      await ChatWrites.saveMessageWithParts(
        userMessage(task.id, "Look in Lisbon too."),
        chatId,
      )
    )._unsafeUnwrap();
    const stoppedAgain = new Date(later.getTime() + 1000);
    vi.setSystemTime(stoppedAgain);

    await markTaskStopped(chatId, task.id, "person");

    const read = await records.service.read(chatId);
    expect(
      read.chat.sessions.find(({ id }) => id === task.id)?.stopped,
    ).toEqual({ at: stoppedAgain, by: "person" });
    expect(
      (await ChatReads.session({ chatId, sessionId: task.id }))._unsafeUnwrap()
        .stoppedBy,
    ).toBe("person");
  });

  // Stop on the chat's own turn is a `stop` record in its log, at the
  // moment it was pressed, which the turn's own save of its stop repeats.
  it("writes the person's Stop on the chat's own turn once, as of when they pressed it", async () => {
    const { chatId, sessionId } = await startChat();
    const pressed = new Date(NOW.getTime() - 5000);

    expect(await markChatStopped(chatId, pressed)).toBe(true);
    (
      await ChatWrites.stopped(chatId, sessionId, "person", new Date())
    )._unsafeUnwrap();
    expect(
      await markChatStopped(chatId, new Date(pressed.getTime() - 1000)),
    ).toBe(true);

    const read = await records.service.read(chatId);
    expect(
      read.chat.sessions.find(({ id }) => id === sessionId)?.stopped,
    ).toEqual({ at: pressed, by: "person" });
    const log = await fs.readFile(
      path.join(
        records.dirOf(chatId),
        `${sessionId}.${records.service.device}.jsonl`,
      ),
      "utf8",
    );
    expect(log.match(/"t":"stop"/g)).toHaveLength(1);
  });

  // Stop pressed as the turn ends on its own: the press and the turn's save
  // of its stop race, and neither waits for the other.
  it.each(["press first", "save first"])(
    "writes the person's Stop once when it races the turn's own save of it, %s",
    async (order) => {
      const { chatId, sessionId } = await startChat();
      const pressed = new Date(NOW.getTime() - 5000);
      const press = () => markChatStopped(chatId, pressed);
      const save = () =>
        ChatWrites.stopped(chatId, sessionId, "person", new Date());

      const [first, second] =
        order === "press first" ? [press(), save()] : [save(), press()];
      await Promise.all([first, second]);

      const log = await fs.readFile(
        path.join(
          records.dirOf(chatId),
          `${sessionId}.${records.service.device}.jsonl`,
        ),
        "utf8",
      );
      expect(log.match(/"t":"stop"/g)).toHaveLength(1);
    },
  );

  it("says each mark the person made, with the moment they made it", async () => {
    const { chatId } = await startChat();
    const project = await createProject({ name: "Travel" });

    expect(await renameChat(chatId, "Plans for the trip")).toBe(true);
    expect(await setChatStarred(chatId, true)).toBe(true);
    expect(await archiveChat(chatId)).toBe(true);
    expect(await markChatUnread(chatId, { byUser: true })).toBe(true);
    expect(await setChatProject(chatId, project.id)).toBe(true);
    expect(await markChatStopped(chatId, new Date())).toBe(true);
    expect(await settleChatTitle(chatId)).toBe(true);

    expect(listView(await records.service.read(chatId))[0]).toMatchObject({
      archivedAt: NOW,
      starredAt: NOW,
      stoppedBy: "person",
      title: "Plans for the trip",
      // Settling replaces the title's setting made the same moment, so it
      // is stamped just after it.
      titleSettledAt: new Date(NOW.getTime() + 1),
      project: project.id,
      unreadAt: NOW,
      unreadByUser: true,
    });

    // A mark taken off again is a mark of its own.
    expect(await setChatStarred(chatId, false)).toBe(true);
    expect(listView(await records.service.read(chatId))[0]).not.toHaveProperty(
      "starredAt",
    );
  });

  it("says which sites a session's browser has been on", async () => {
    const { chatId, sessionId } = await startChat();
    (
      await recordVisitedHosts({
        chatId,
        sessionId,
        urls: ["https://example.com/guide"],
      })
    )._unsafeUnwrap();

    expect(
      (await records.service.read(chatId)).chat.sessions[0]?.sites,
    ).toEqual(["example.com"]);
  });
});
