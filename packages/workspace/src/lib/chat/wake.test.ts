import {
  AIGatewayModelURI,
  AIGatewayTypedError,
  fetchModel,
} from "@instrument-org/ai-gateway";
import ms from "ms";
import { ResultAsync } from "neverthrow";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";

import { RESTARTED_TOOL_CALL_ERROR_TEXT } from "../../constants";
import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { setChatModel } from "../chat-settings";
import { recordAsk } from "./asks";
import { processStopsSettled } from "../background-processes";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { dropTrailingFailedMessages } from "../drop-trailing-failed-messages";
import { sessionOfChat } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { taskEventModelNote } from "../../model-text/notes/task-event-model-text";
import { leftRunning } from "./activity";
import { childTask } from "./children";
import { taskStatus } from "./task-status";
import { askActionsFor } from "./ask-actions";
import { answerAsksHere } from "./tasks-elsewhere";
import { DEVICE_B } from "../records/test-records";
import {
  noteTaskStoppedOnCard,
  noteTasksInterruptedByQuit,
  noteTasksLeftUntold,
  startChatWake,
  wakeChatWithTaskEvent,
} from "./wake";
import { enqueueWake, hasWakeOnItsWay } from "./wake-queue";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

/** How long a wake waits for more news, which a case that needs one still waiting lengthens. */
const wait = vi.hoisted(() => ({ ms: 20 }));

// A wake waits out the app's debounce for more news; here a shorter one.
vi.mock(import("./wake-queue"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    enqueueWake: (wake) =>
      original.enqueueWake({
        ...wake,
        debounceMs: wake.debounceMs && wait.ms,
      }),
  };
});

/** The sessions with a turn running, which a case sets. */
const atWork = vi.hoisted(() => new Set<string>());

// What a task has running lives in this process's process table, which a
// test has none of; a case names it.
vi.mock(import("./activity"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    isWorking: vi.fn(
      (_workspace: unknown, _chatId: ChatId, sessionId?: StoreId.Session) =>
        sessionId !== undefined && atWork.has(sessionId),
    ),
    leftRunning: vi.fn(original.leftRunning),
  };
});

// How long a stopped task's processes take to go, which a case sets.
vi.mock(import("../background-processes"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    processStopsSettled: vi.fn(original.processStopsSettled),
  };
});

// A wake gives up on the chat's model after about two minutes of retries;
// here the waits between them pass at once.
vi.mock(import("node:timers/promises"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    setTimeout: <T = void>(_delay?: number, value?: T) =>
      original.setTimeout<T>(0, value),
  };
});

// The chat's model is looked up to start the turn a wake writes; the turn
// itself is the machine's, which records what it was sent.
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: vi.fn(() => Promise.resolve({ ok: true, value: {} } as never)),
}));

const sent: unknown[] = [];
const workspace = recordingWorkspace({
  onCall: (event) => {
    sent.push(event);
  },
});
const services = createMockServices({
  models: NO_MODELS,
  browser,
  tabHost: {},
  workspace,
});

beforeAll(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wake-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
  });
  startChatWake(services, {
    askActions: askActionsFor(services),
  });
});

/** A chat someone has written in, with one task. */
async function chatWithTask() {
  const { chatId, taskSession } = await chatNobodyWroteIn();
  await writtenIn(chatId);
  return { chatId, taskSession };
}

/**
 * A chat with the model its task runs on and one task, and nothing said in
 * it, as the eval harness runs a task case.
 */
async function chatNobodyWroteIn() {
  const chatId = await chatFor(StoreId.newSessionId());
  const written = await setChatModel(
    NO_MODELS,
    chatId,
    AIGatewayModelURI.Schema.parse(
      "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
    ),
  );
  if (written.isErr()) {
    throw written.error;
  }
  const taskSession = await chatTaskFor(chatId, { title: "Audit the vault" });
  return { chatId, taskSession };
}

/** The task events of the wakes sent to `chatId`. */
function wakesOf(chatId: string) {
  return sent.flatMap((event) => {
    const { type, value } = event as {
      type: string;
      value: {
        id: string;
        message: { parts: { data?: { events?: unknown[] }; type: string }[] };
      };
    };
    return type === "addMessage" && value.id === chatId
      ? value.message.parts.flatMap((part) => part.data?.events ?? [])
      : [];
  });
}

/** The task events of the notes written into `chatId`'s own session. */
async function notesIn(chatId: ChatId) {
  const messages = await ChatReads.transcript({
    chatId,
    sessionId: sessionOfChat(chatId) ?? StoreId.newSessionId(),
  });
  return messages
    ._unsafeUnwrap()
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "data-taskEvent" ? part.data.events : [],
    );
}

/** A turn of the task's own that ended on words, finished at a fixed time unless given one. */
async function saidByTask(
  chatId: ChatId,
  sessionId: StoreId.Session,
  text: string,
  {
    at = new Date(2026, 9, 13, 9, 0),
    usage,
  }: {
    at?: Date;
    usage?: SessionMessage.Assistant["metadata"]["usage"];
  } = {},
) {
  const messageId = StoreId.newMessageId();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: {
        createdAt: at,
        finishReason: "stop",
        modelId: "glm-5.3-flash",
        providerId: "openai-compatible",
        sessionId,
        ...(usage && { usage }),
      },
      parts: [
        {
          metadata: {
            createdAt: at,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text,
          type: "text",
        },
      ],
      role: "assistant",
    },
    chatId,
  );
  if (written.isErr()) {
    throw written.error;
  }
}

/** A message written to the task. */
async function writtenTo(
  chatId: ChatId,
  sessionId: StoreId.Session,
  text: string,
) {
  const messageId = StoreId.newMessageId();
  const createdAt = new Date();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text,
          type: "text",
        },
      ],
      role: "user",
    },
    chatId,
  );
  written._unsafeUnwrap();
  return messageId;
}

/** A turn of the task's, recorded from its begin to its end: one with no reply was stopped before it had any. */
async function taskTurn(
  chatId: ChatId,
  sessionId: StoreId.Session,
  reply: string | undefined,
) {
  const messageId = await writtenTo(chatId, sessionId, "List the notes.");
  const began = await ChatWrites.turnBegan(chatId, sessionId, {
    after: messageId,
  });
  began._unsafeUnwrap();
  if (reply !== undefined) {
    await saidByTask(chatId, sessionId, reply, { at: new Date() });
  }
  const ended = await ChatWrites.turnEnded(
    chatId,
    sessionId,
    reply === undefined ? "stopped" : "finished",
  );
  ended._unsafeUnwrap();
}

/** When the next start is, past every turn that has ended, one this millisecond included. */
function nextStart() {
  return new Date(Date.now() + 1);
}

/** A turn of the task's own that ended on asking for a folder or an app, whose card is up. */
async function askedByTask(
  chatId: ChatId,
  sessionId: StoreId.Session,
  kind: "app" | "folder",
  target: string,
) {
  const reason = "So I can list what is there.";
  const at = new Date(2026, 9, 13, 9, 0);
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  const written = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: {
        createdAt: at,
        finishReason: "tool-calls",
        modelId: "glm-5.3-flash",
        providerId: "openai-compatible",
        sessionId,
      },
      parts: [
        {
          input: { kind, reason, target },
          metadata: {
            createdAt: at,
            endedAt: at,
            id: partId,
            messageId,
            sessionId,
          },
          output: { kind, state: "asked", target },
          state: "output-available",
          toolCallId: "call_ask",
          type: "tool-ask_permission",
        },
      ],
      role: "assistant",
    },
    chatId,
  );
  if (written.isErr()) {
    throw written.error;
  }
  await recordAsk(
    { chatId, partId, reason, sessionId, signal: undefined },
    kind,
    target,
  );
}

/** The task notes in the chat, once there are `count`. */
async function partsIn(chatId: ChatId, count: number) {
  return vi.waitFor(async () => {
    const messages = await ChatReads.transcript({
      chatId,
      sessionId: sessionOfChat(chatId) ?? StoreId.newSessionId(),
    });
    const parts = messages
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .flatMap((part) => (part.type === "data-taskEvent" ? [part.data] : []));
    expect(parts).toHaveLength(count);
    // Named last changed first, which for tasks made together is whichever
    // the clock ticked between.
    return parts.map((part) =>
      part.stillWorking
        ? { ...part, stillWorking: part.stillWorking.toSorted() }
        : part,
    );
  }, 5000);
}

describe("a stopped task", () => {
  // A stop that wakes nothing never counts as a wake on its way, however
  // long the stop's processes take to go: the chat is at rest once the
  // task's turn is over.
  it.each([
    ["the person", { by: "person", wakesChat: true }],
    ["the chat", { by: "agent", wakesChat: false }],
    ["the app's quit", { by: "app", wakesChat: false }],
  ] as const)(
    "stopped by %s has no wake on its way from its end",
    async (_who, notice) => {
      const { chatId, taskSession } = await chatWithTask();

      publisher.publish("session.done", {
        id: chatId,
        notice,
        sessionId: taskSession,
      });
      expect(hasWakeOnItsWay(chatId)).toBe(false);
      await vi.waitFor(async () => {
        expect((await childTask(chatId, taskSession))?.stoppedBy).toBe(
          notice.by,
        );
      });
    },
  );

  it("writes the chat a note that the user stopped it, starts no turn, and keeps who did on its row", async () => {
    const { chatId, taskSession } = await chatWithTask();

    publisher.publish("session.done", {
      id: chatId,
      notice: { by: "person", wakesChat: true },
      sessionId: taskSession,
    });

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    expect((await notesIn(chatId))[0]).not.toHaveProperty("resumable");
    expect((await notesIn(chatId))[0]).toMatchObject({
      sessionId: taskSession,
      stoppedBy: "person",
      title: "Audit the vault",
    });
    expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("person");
    // Nothing is on its way to start a turn, and nothing was sent.
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(wakesOf(chatId)).toEqual([]);
  });

  it("tells the chat nothing of what an earlier turn said when it was stopped before replying", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await taskTurn(chatId, taskSession, "The vault has 40 notes.");
    await taskTurn(chatId, taskSession, undefined);

    publisher.publish("session.done", {
      id: chatId,
      notice: { by: "person", wakesChat: true },
      sessionId: taskSession,
    });

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    const [event] = await notesIn(chatId);
    expect(event?.summary).toBeUndefined();
    expect(event).toMatchObject({ ended: "Stopped by the user" });
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toEqual({ kind: "done", line: "Stopped" });
  });

  it("is not stopped once it is sent more while its processes are going", async () => {
    const { chatId, taskSession } = await chatWithTask();
    let gone = () => {};
    vi.mocked(processStopsSettled).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          gone = resolve;
        }),
    );
    publisher.publish("session.done", {
      id: chatId,
      notice: { by: "person", wakesChat: true },
      sessionId: taskSession,
    });
    const stoppedAt = Date.now();
    await vi.waitFor(() => {
      expect(processStopsSettled).toHaveBeenCalledWith(taskSession);
      expect(Date.now()).toBeGreaterThan(stoppedAt);
    });

    await taskTurn(chatId, taskSession, "Carrying on.");
    gone();

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    expect(await childTask(chatId, taskSession)).not.toHaveProperty(
      "stoppedBy",
    );
  });

  it("wakes nothing when the chat stopped it, and hears its next turn's end as news", async () => {
    const { chatId, taskSession } = await chatWithTask();

    publisher.publish("session.done", {
      id: chatId,
      notice: { by: "agent", wakesChat: false },
      sessionId: taskSession,
    });
    await vi.waitFor(async () => {
      expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("agent");
    });

    // Its next turn ended on words rather than on a stop, so the note the
    // chat hears names no stop. The stop itself stays on the record until a
    // message starts a turn after it (`session-of.ts`).
    await saidByTask(chatId, taskSession, "Carrying on.");
    publisher.publish("session.done", { id: chatId, sessionId: taskSession });
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    }, 5000);
    expect(wakesOf(chatId)[0]).not.toHaveProperty("stoppedBy");
  });
});

describe("a chat nobody has written in", () => {
  // It has a model for its task to run on, but no conversation to report to.
  // The person's Stop writes its note without the wake's wait, so what a
  // finish would have said shows at once.
  it("hears nothing from its task until someone writes in it", async () => {
    const { chatId, taskSession } = await chatNobodyWroteIn();

    await noteTaskStoppedOnCard(chatId, taskSession, services, "person");
    expect(await notesIn(chatId)).toEqual([]);
    expect(hasWakeOnItsWay(chatId)).toBe(false);

    await writtenIn(chatId);
    await noteTaskStoppedOnCard(chatId, taskSession, services, "person");
    expect(await notesIn(chatId)).toHaveLength(1);
  });
});

describe("a task whose request timed out", () => {
  // A timeout is nobody's decision: the chat reads it as a failure it can
  // send the task on from, not as the user's stop.
  it("wakes the chat with a failure that says it timed out", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const now = new Date();
    const labeled = StoreId.newMessageId();
    await ChatWrites.saveMessageWithParts(
      {
        id: labeled,
        metadata: {
          createdAt: now,
          finishReason: "tool-calls",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            input: {
              activity: "Reading the vault",
              command: "ls vault",
              explanation: "List the vault",
              yieldMs: 30_000,
            },
            metadata: {
              createdAt: now,
              endedAt: now,
              id: StoreId.newPartId(),
              messageId: labeled,
              sessionId: taskSession,
            },
            output: {
              command: "ls vault",
              commands: ["ls vault"],
              durationMs: 0,
              exitCode: 0,
              omittedBytes: 0,
              output: "notes.md",
            },
            state: "output-available",
            toolCallId: "call_1",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    const cutOff = StoreId.newMessageId();
    await ChatWrites.saveMessageWithParts(
      {
        id: cutOff,
        metadata: {
          createdAt: now,
          error: { kind: "aborted", message: "Aborted", reason: "timeout" },
          finishReason: "aborted",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [],
        role: "assistant",
      },
      chatId,
    );

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    }, 5000);
    const [event] = wakesOf(chatId);
    expect(event).toMatchObject({
      ended: "Timed out while reading the vault",
      resumable: true,
      status: "error",
    });
    expect(event).not.toHaveProperty("stoppedBy");
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toEqual({ kind: "failed", line: "Timed out while reading the vault" });
  });
});

describe("a task whose reply fell into a loop", () => {
  // What it streamed is the loop, which is not words it meant: the chat hears
  // a failure it can act on, not a finish quoting the repetition.
  it("wakes the chat with a failure rather than the loop as its summary", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const now = new Date();
    const looped = StoreId.newMessageId();
    await ChatWrites.saveMessageWithParts(
      {
        id: looped,
        metadata: {
          createdAt: now,
          error: {
            kind: "repetition",
            message: "The reply kept repeating itself and was stopped",
          },
          finishReason: "error",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            metadata: {
              createdAt: now,
              id: StoreId.newPartId(),
              messageId: looped,
              sessionId: taskSession,
            },
            state: "streaming",
            text: "I need to load the spreadsheet skill first. ".repeat(300),
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    );

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    }, 5000);
    const [event] = wakesOf(chatId);
    expect(event).toMatchObject({
      ended: "Model got stuck repeating itself",
      resumable: true,
      status: "error",
      summary: undefined,
    });
  });
});

describe("a task whose reply an error cut off", () => {
  it("wakes the chat with the failure, its words as what it had written", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const now = new Date();
    const cutOff = StoreId.newMessageId();
    await ChatWrites.saveMessageWithParts(
      {
        id: cutOff,
        metadata: {
          createdAt: now,
          error: {
            classification: "content-policy",
            kind: "unknown",
            message: "Blocked",
          },
          finishReason: "error",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            metadata: {
              createdAt: now,
              id: StoreId.newPartId(),
              messageId: cutOff,
              sessionId: taskSession,
            },
            state: "done",
            text: "The form is filled in. Pressing Send now",
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    );

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    }, 5000);
    expect(wakesOf(chatId)[0]).toMatchObject({
      resumable: true,
      status: "error",
      summary: "The form is filled in. Pressing Send now",
    });
  });
});

describe("a task whose turn ended on a card", () => {
  // The card it ran into outlives its turn, and the person's answer wakes it:
  // the chat is told the task waits on that answer rather than that it
  // finished, and the task reads as waiting until the card goes.
  it("wakes the chat with the card it waits on, and reads as waiting rather than done", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await recordAsk(
      { chatId, sessionId: taskSession, signal: undefined },
      "folder",
      "/Users/me/Pantry",
    );
    await saidByTask(
      chatId,
      taskSession,
      "I can't read /Users/me/Pantry until the person allows it.",
    );

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    const events = await notesIn(chatId);
    expect(events[0]?.needs).toEqual([
      "folder: /Users/me/Pantry, on the card in this chat waiting for the person's answer, which wakes it",
    ]);
    expect(taskEventModelNote({ events })).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created is waiting on you:
      - t1 ("Audit the vault") is waiting on you (1 second of work, 0 tokens so far). It said:
            I can't read /Users/me/Pantry until the person allows it.
        It cannot go on without:
            folder: /Users/me/Pantry, on the card in this chat waiting for the person's answer, which wakes it
      Nobody typed anything; this note woke you. Give one waiting on you what you can with \`instrument task send\`. Ask the user, in one message, only for what their own words leave open, and pass the answer on with \`instrument task send <id> --answer\`, which adds what they picked or wrote on your card. Set up and connect an app it needs with \`connect_app\`, and once a note says it is connected, \`instrument task send\` the task on rather than doing its work yourself.
      </instrument-system-note>"
    `);
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    });
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toEqual({ kind: "waiting", line: "Waiting for your OK to use “Pantry”" });
  });

  it("leaves the chat a note and starts no turn when the turn ended by asking for the folder", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await askedByTask(chatId, taskSession, "folder", "/Users/me/Pantry");

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    expect(await partsIn(chatId, 1)).toMatchObject([
      {
        events: [
          {
            needs: [
              "folder: /Users/me/Pantry, on the card in this chat waiting for the person's answer, which wakes it",
            ],
          },
        ],
        quiet: true,
      },
    ]);
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(wakesOf(chatId)).toEqual([]);
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toMatchObject({ kind: "waiting" });
  });

  // The stall was noticed just before the turn ended, and still waits out the
  // debounce as the quiet note is written.
  it("takes back the news that it stalled, and still tells of another's", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const other = await chatTaskFor(chatId, { title: "Sort the inbox" });
    const stalled = (sessionId: StoreId.Session) => ({
      sessionId,
      status: "overdue" as const,
      title: "",
    });
    wait.ms = 60_000;
    onTestFinished(() => {
      wait.ms = 20;
    });
    wakeChatWithTaskEvent(chatId, stalled(taskSession), services);
    await askedByTask(chatId, taskSession, "folder", "/Users/me/Pantry");
    publisher.publish("session.done", { id: chatId, sessionId: taskSession });
    await partsIn(chatId, 1);
    await vi.waitFor(() => {
      expect(hasWakeOnItsWay(chatId)).toBe(false);
    });

    wakeChatWithTaskEvent(chatId, stalled(taskSession), services);
    wakeChatWithTaskEvent(chatId, stalled(other), services);
    publisher.publish("session.done", { id: chatId, sessionId: taskSession });
    await partsIn(chatId, 2);
    wait.ms = 20;
    wakeChatWithTaskEvent(chatId, stalled(other), services);
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toMatchObject([{ sessionId: other }]);
    });
  });

  // Its task often has other work the chat can send it back to.
  it("wakes the chat when the turn ended by asking for a Mac app", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await askedByTask(chatId, taskSession, "app", "Notes");

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });

    const [part] = await partsIn(chatId, 1);
    expect(part).not.toHaveProperty("quiet");
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    });
  });
});

describe("a wake on its way", () => {
  // A wake writes its note before it has the chat's model to start a turn
  // with, which can take a few tries. The chat is at work all that time, and
  // its row is read again once nothing is on its way.
  it("counts from its note until it reaches the session, then has the chat's row read again", async () => {
    const { chatId } = await chatWithTask();
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("expected the chat's session");
    }
    let found: (() => void) | undefined;
    vi.mocked(fetchModel).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          found = () => {
            resolve({ ok: true, value: {} } as never);
          };
        }),
    );
    const changes: string[] = [];
    const unsubscribe = publisher.subscribe("record.changed", (change) => {
      if (change.id === chatId) {
        changes.push(change.kind);
      }
    });

    const woken = enqueueWake({
      chatId,
      part: {
        data: { answer: "allowed", kind: "folder", target: "/Users/me/Pantry" },
        type: "data-permissionAnswer",
      },
      sessionId,
      services,
    });
    // The person's message, then the note.
    await vi.waitFor(async () => {
      const messages = await ChatReads.transcript({ chatId, sessionId });
      expect(messages._unsafeUnwrap()).toHaveLength(2);
    });
    expect(hasWakeOnItsWay(chatId)).toBe(true);

    // The model is looked up just after the note is written.
    await vi.waitFor(() => {
      expect(found).toBeDefined();
    });
    found?.();
    await woken;
    unsubscribe();
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(changes.at(-1)).toBe("agent");
  });
});

describe("a wake whose news goes stale while it waits", () => {
  // Nothing says so as it goes stale, so a row read while it was news would
  // go on reading as at work.
  it("has the chat's row read again once it is dropped", async () => {
    const { chatId } = await chatWithTask();
    let isNews = true;
    const working: boolean[] = [];
    const unsubscribe = publisher.subscribe("record.changed", (change) => {
      if (change.id === chatId) {
        working.push(hasWakeOnItsWay(chatId));
      }
    });

    const dropped = enqueueWake({
      chatId,
      debounceMs: 20,
      key: "jobs",
      part: () => undefined,
      stillNews: () => isNews,
      services,
    });
    isNews = false;
    await dropped;
    unsubscribe();

    expect(working).toEqual([true, false]);
  });
});

describe("a wake whose chat's model cannot be found", () => {
  // The person answered a card, and the chat's model is not in its
  // provider's catalog after every retry: the answer's note stays, and a
  // failed turn after it says why nothing answered, as a turn's own failure
  // would, so Try again runs the turn with the note in it.
  it("writes the failure after the note and starts no turn", async () => {
    const { chatId } = await chatWithTask();
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("expected the chat's session");
    }
    // As `fetchModel` reports a model its provider's catalog left out.
    const notListed = new AIGatewayTypedError.NotListed(
      "Model zai-org/glm-5.3-flash not found",
    );
    vi.mocked(fetchModel).mockImplementation(() =>
      Promise.resolve({ error: notListed, ok: false } as never),
    );
    const sentBefore = sent.length;

    await expect(
      enqueueWake({
        chatId,
        part: {
          data: {
            answer: "allowed",
            kind: "folder",
            target: "/Users/me/Pantry",
          },
          type: "data-permissionAnswer",
        },
        sessionId,
        services,
      }),
    ).rejects.toThrow("not found");
    vi.mocked(fetchModel).mockReset();

    expect(sent.slice(sentBefore)).toEqual([]);
    const history = (
      await ChatReads.history({ chatId, sessionId })
    )._unsafeUnwrap().messages;
    const failure = history.at(-1);
    expect(failure?.role === "assistant" && failure.parts).toEqual([]);
    expect(
      failure?.role === "assistant" && {
        error: failure.metadata.error,
        finishReason: failure.metadata.finishReason,
        synthetic: failure.metadata.synthetic,
      },
    ).toMatchInlineSnapshot(`
      {
        "error": {
          "classification": "transient",
          "kind": "unknown",
          "message": "Model zai-org/glm-5.3-flash not found",
          "noModel": true,
        },
        "finishReason": "error",
        "synthetic": true,
      }
    `);
    // Another computer reads it as over, whichever way it reads turns.
    expect(
      (await ChatReads.turns({ chatId, sessionId }))._unsafeUnwrap().at(-1),
    ).toMatchObject({
      ended: { how: "failed" },
      message: history.at(-2)?.id,
      standing: "over",
    });
    // What Try again's turn sends: the failure dropped, the note last.
    expect(
      dropTrailingFailedMessages(history)
        .at(-1)
        ?.parts.map((part) => part.type),
    ).toEqual(["data-permissionAnswer"]);
  });
});

describe("a wake whose chat's settings name no model", () => {
  // The chat's session already ran on a model, so the wake runs on that one
  // rather than ending the chat on "The chat has no model chosen".
  it("starts the turn on the model the session's last reply ran on", async () => {
    const chatId = await chatFor(StoreId.newSessionId());
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("expected the chat's session");
    }
    const ranOn = createMockAIGatewayModel({ canonicalId: "ran-on" });
    const reply = StoreId.newMessageId();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: reply,
        metadata: {
          aiGatewayModel: ranOn,
          createdAt: new Date(),
          finishReason: "stop",
          modelId: "glm-5.3-flash",
          providerId: "openrouter",
          sessionId,
        },
        parts: [
          {
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: reply,
              sessionId,
            },
            text: "Which folder should I look in?",
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    written._unsafeUnwrap();
    vi.mocked(fetchModel).mockImplementation(() =>
      Promise.resolve({ ok: true, value: {} } as never),
    );
    const sentBefore = sent.length;

    await enqueueWake({
      chatId,
      part: {
        data: { answer: "allowed", kind: "folder", target: "/Users/me/Pantry" },
        type: "data-permissionAnswer",
      },
      sessionId,
      services,
    });

    expect(vi.mocked(fetchModel).mock.lastCall?.[0].modelURI).toBe(ranOn.uri);
    expect(
      sent.slice(sentBefore).map((event) => (event as { type: string }).type),
    ).toEqual(["addMessage"]);
  });
});

describe("what a task has used", () => {
  // Nearly all of a long task's tokens are cached reads, so a total without
  // them named reads as far more spent than was.
  it.each([
    [
      "finishes",
      (chatId: ChatId, sessionId: StoreId.Session) => {
        publisher.publish("session.done", { id: chatId, sessionId });
      },
    ],
    [
      "is cut off by the app closing",
      (chatId: ChatId, sessionId: StoreId.Session) => {
        publisher.publish("sessions.cutOff", {
          at: new Date(),
          id: chatId,
          sessionIds: [sessionId],
        });
      },
    ],
  ])("names the cached reads when it %s", async (_, end) => {
    const { chatId, taskSession } = await chatWithTask();
    await saidByTask(chatId, taskSession, "The vault is tidy.", {
      usage: {
        inputTokenDetails: {
          cacheReadTokens: 99_000,
          cacheWriteTokens: 0,
          noCacheTokens: 500,
        },
        inputTokens: 99_500,
        outputTokenDetails: { reasoningTokens: 0, textTokens: 500 },
        outputTokens: 500,
        totalTokens: 100_000,
      },
    });

    end(chatId, taskSession);

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    expect(taskEventModelNote({ events: await notesIn(chatId) })).toContain(
      "100K tokens so far, 99% of them cached reads",
    );
  });
});

describe("a task's finish", () => {
  // The chat is at work from the moment the task's turn ends: what the task
  // said is read for the note before the debounce even starts.
  it("is on its way from the task's end until the chat's turn is asked for", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await saidByTask(chatId, taskSession, "The vault is tidy.");

    publisher.publish("session.done", { id: chatId, sessionId: taskSession });
    expect(hasWakeOnItsWay(chatId)).toBe(true);

    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    }, 5000);
    await vi.waitFor(() => {
      expect(hasWakeOnItsWay(chatId)).toBe(false);
    });
  });

  // Two tasks finishing together arrive as one note, and a "still at it"
  // composed before a finish never covers the finish.
  it("takes in what lands during the debounce, keeping a finish over a stale report", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const other = await chatTaskFor(chatId, { title: "Sort the inbox" });
    const event = (sessionId: StoreId.Session, status: "done" | "overdue") => ({
      activeMs: 1000,
      handle: sessionId === taskSession ? "t1" : "t2",
      sessionId,
      status,
      summary: status,
      title: "",
      tokens: 0,
    });

    wakeChatWithTaskEvent(chatId, event(taskSession, "done"), services);
    wakeChatWithTaskEvent(chatId, event(other, "overdue"), services);
    wakeChatWithTaskEvent(chatId, event(taskSession, "overdue"), services);
    wakeChatWithTaskEvent(chatId, event(other, "done"), services);

    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(2);
    }, 5000);
    expect(
      wakesOf(chatId).map((each) => (each as { summary: string }).summary),
    ).toEqual(["done", "done"]);
  });
});

describe("tasks started together", () => {
  /** A chat whose agent started three tasks in one call, all at work. */
  async function chatWithBox() {
    const { chatId, taskSession } = await chatWithTask();
    const tasks = [
      taskSession,
      await chatTaskFor(chatId, { title: "Sort the inbox" }),
      await chatTaskFor(chatId, { title: "List the shelves" }),
    ] as const;
    const sessionId = sessionOfChat(chatId) ?? taskSession;
    const now = new Date();
    const messageId = StoreId.newMessageId();
    const partMetadata = () => ({
      createdAt: now,
      endedAt: now,
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    });
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: now,
          finishedAt: now,
          finishReason: "stop",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [
          {
            input: {
              command: "instrument task new",
              explanation: "Start the tasks",
              yieldMs: 1000,
            },
            metadata: partMetadata(),
            output: {
              command: "instrument task new",
              commands: ["instrument task new"],
              durationMs: 0,
              exitCode: 0,
              handOffs: tasks.map((id) => ({
                kind: "created" as const,
                sessionId: id,
              })),
              omittedBytes: 0,
              output: "",
            },
            state: "output-available",
            toolCallId: "call_1",
            type: "tool-bash",
          },
          {
            metadata: partMetadata(),
            text: "Started all three.",
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    expect(written.isOk()).toBe(true);
    for (const id of tasks) {
      atWork.add(id);
    }
    return { chatId, tasks };
  }

  async function finishes(
    chatId: ChatId,
    sessionId: StoreId.Session,
    text: string,
  ) {
    await saidByTask(chatId, sessionId, text);
    atWork.delete(sessionId);
    publisher.publish("session.done", { id: chatId, sessionId });
  }

  async function asksForPantry(chatId: ChatId, sessionId: StoreId.Session) {
    await askedByTask(chatId, sessionId, "folder", "/Users/me/Pantry");
    atWork.delete(sessionId);
    publisher.publish("session.done", { id: chatId, sessionId });
  }

  function stopped(
    chatId: ChatId,
    sessionId: StoreId.Session,
    wholeChat: boolean,
  ) {
    atWork.delete(sessionId);
    publisher.publish("session.done", {
      id: chatId,
      notice: {
        by: "person",
        wakesChat: true,
        ...(wholeChat ? { wholeChat } : {}),
      },
      sessionId,
    });
  }

  it("wake the chat once, as the last of them finishes, for what all of them found", async () => {
    const { chatId, tasks } = await chatWithBox();

    await finishes(chatId, tasks[1], "The inbox is sorted.");
    await partsIn(chatId, 1);
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 2);
    // The end holds the chat's wake until just after its note is written.
    await vi.waitFor(() => {
      expect(hasWakeOnItsWay(chatId)).toBe(false);
    });
    expect(wakesOf(chatId)).toEqual([]);

    await finishes(chatId, tasks[2], "Nine shelves.");
    const parts = await partsIn(chatId, 3);
    expect(
      parts.map(({ earlier, quiet, stillWorking }) => ({
        earlier,
        quiet,
        stillWorking,
      })),
    ).toEqual([
      { quiet: true, stillWorking: ["t1", "t3"] },
      { quiet: true, stillWorking: ["t3"] },
      { earlier: ["t1", "t2"] },
    ]);
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    });
  });

  // Sent on after its box was answered for, a task is news of its own.
  it("name only the tasks no wake has answered for", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);
    await finishes(chatId, tasks[1], "The inbox is sorted.");
    await partsIn(chatId, 2);
    await finishes(chatId, tasks[2], "Nine shelves.");
    await partsIn(chatId, 3);

    await finishes(chatId, tasks[2], "Ten shelves.");
    expect((await partsIn(chatId, 4)).at(-1)).not.toHaveProperty("earlier");
  });

  it("wake the chat at once for one that needs something, and hold the rest", async () => {
    const { chatId, tasks } = await chatWithBox();

    await finishes(
      chatId,
      tasks[0],
      "Which vault?\n\n```needs\nwhich vault to tidy\n```",
    );
    const [part] = await partsIn(chatId, 1);
    expect(part).toMatchObject({
      events: [{ needs: ["which vault to tidy"] }],
      stillWorking: ["t2", "t3"],
    });
    expect(part).not.toHaveProperty("quiet");
  });

  it("leave one waiting on a folder card out of those the last one's wake says are through", async () => {
    const { chatId, tasks } = await chatWithBox();
    await asksForPantry(chatId, tasks[0]);
    await partsIn(chatId, 1);
    await finishes(chatId, tasks[1], "The inbox is sorted.");
    await partsIn(chatId, 2);
    expect(wakesOf(chatId)).toEqual([]);

    await finishes(chatId, tasks[2], "Nine shelves.");
    expect(
      (await partsIn(chatId, 3)).map(({ earlier, quiet, stillWorking }) => ({
        earlier,
        quiet,
        stillWorking,
      })),
    ).toEqual([
      { quiet: true, stillWorking: ["t2", "t3"] },
      { quiet: true, stillWorking: ["t3"] },
      { earlier: ["t2"] },
    ]);
  });

  it("wake nothing for a folder card while one works on, though another finished before it", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);

    await asksForPantry(chatId, tasks[1]);
    expect((await partsIn(chatId, 2)).at(-1)).toMatchObject({
      quiet: true,
      stillWorking: ["t3"],
    });
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(wakesOf(chatId)).toEqual([]);
  });

  it("wake the chat for the finished ones when the last ends on a folder card", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);
    await finishes(chatId, tasks[1], "The inbox is sorted.");
    await partsIn(chatId, 2);

    await asksForPantry(chatId, tasks[2]);
    const last = (await partsIn(chatId, 3)).at(-1);
    expect(last).toMatchObject({ earlier: ["t1", "t2"] });
    expect(last).not.toHaveProperty("quiet");
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    });
  });

  it("wake the chat for the finished ones when the person stops the last", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);
    stopped(chatId, tasks[1], false);
    await partsIn(chatId, 2);
    expect(wakesOf(chatId)).toEqual([]);

    stopped(chatId, tasks[2], false);
    expect((await partsIn(chatId, 3)).at(-1)).toMatchObject({
      earlier: ["t1"],
      events: [{ stoppedBy: "person" }],
    });
    await vi.waitFor(() => {
      expect(wakesOf(chatId)).toHaveLength(1);
    });
  });

  // The launch note's Continue asks for its answer, so no later end owes it.
  it("wake nothing for one a launch told of when the person stops another", async () => {
    const { chatId, tasks } = await chatWithBox();
    for (const id of tasks) {
      atWork.delete(id);
      await taskTurn(chatId, id, "Through.");
    }
    await noteTasksLeftUntold(workspace, nextStart());
    expect((await partsIn(chatId, 1))[0]?.events).toHaveLength(3);

    stopped(chatId, tasks[0], false);
    expect((await partsIn(chatId, 2)).at(-1)).not.toHaveProperty("earlier");
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(wakesOf(chatId)).toEqual([]);
  });

  it("name in a launch's note the ones told of before it, which it answers for", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);
    for (const id of tasks.slice(1)) {
      atWork.delete(id);
      await taskTurn(chatId, id, "Through.");
    }
    await noteTasksLeftUntold(workspace, nextStart());
    expect((await partsIn(chatId, 2)).at(-1)).toMatchObject({
      earlier: ["t1"],
      foundAtLaunch: true,
    });

    stopped(chatId, tasks[1], false);
    expect((await partsIn(chatId, 3)).at(-1)).not.toHaveProperty("earlier");
    expect(wakesOf(chatId)).toEqual([]);
  });

  it("wake nothing when the person stops the whole chat", async () => {
    const { chatId, tasks } = await chatWithBox();
    await finishes(chatId, tasks[0], "The vault is tidy.");
    await partsIn(chatId, 1);

    stopped(chatId, tasks[1], true);
    stopped(chatId, tasks[2], true);
    await partsIn(chatId, 3);
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    expect(wakesOf(chatId)).toEqual([]);
  });
});

describe("a task a crash cut off", () => {
  it("leaves the chat the quit's note once the next launch finds it, without starting a turn", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const chatSession = sessionOfChat(chatId) ?? taskSession;
    const sentBefore = sent.length;

    // As the store's open-time sweep names what it settled, the chat's own
    // session among them.
    publisher.publish("sessions.cutOff", {
      at: new Date(),
      id: chatId,
      sessionIds: [chatSession, taskSession],
    });

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("app");
    expect(sent.slice(sentBefore)).toEqual([]);
    const chatMessages = await ChatReads.transcript({
      chatId,
      sessionId: chatSession,
    });
    expect(
      chatMessages
        ._unsafeUnwrap()
        .flatMap((message) => message.parts)
        .flatMap((part) =>
          part.type === "data-taskEvent" ? [taskEventModelNote(part.data)] : [],
        ),
    ).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      The app closed while a task you created was working:
      - t1 ("Audit the vault") did not finish: the app closed before it finished (1 second of work, 0 tokens so far). \`instrument task send t1\` picks it up again.
      The app has been opened again since, and nothing ran while it was closed. Pick up what the user still wants before starting anything over.
      </instrument-system-note>",
      ]
    `);
  });

  it("says chats restarted, in the note and the task's line, where the sweep found it cut off with the app open", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const chatSession = sessionOfChat(chatId) ?? taskSession;
    // The call as the next run's sweep settles it.
    const messageId = StoreId.newMessageId();
    const now = new Date();
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: now,
          finishReason: "tool-calls",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            errorText: RESTARTED_TOOL_CALL_ERROR_TEXT,
            input: {
              activity: "Counting to a million",
              command: "python count.py",
              yieldMs: 30_000,
              explanation: "Count",
            },
            metadata: {
              createdAt: now,
              endedAt: now,
              id: StoreId.newPartId(),
              messageId,
              sessionId: taskSession,
            },
            state: "output-error",
            toolCallId: "call_1",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      chatId,
    );

    publisher.publish("sessions.cutOff", {
      at: new Date(),
      id: chatId,
      sessionIds: [taskSession],
    });

    await vi.waitFor(async () => {
      expect(await notesIn(chatId)).toHaveLength(1);
    }, 5000);
    const notes = (
      await ChatReads.transcript({ chatId, sessionId: chatSession })
    )
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .flatMap((part) => (part.type === "data-taskEvent" ? [part.data] : []));
    expect(notes.map((data) => data.events[0]?.restarted)).toEqual([true]);
    expect(notes.map(taskEventModelNote)).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      Instrument ran into a problem while a task you created was working: the process that runs chats crashed and started again, with the app open throughout.
      - t1 ("Audit the vault") did not finish: Instrument ran into a problem while counting to a million (1 second of work, 0 tokens so far). \`instrument task send t1\` picks it up again.
      Pick up what the user still wants before starting anything over.
      </instrument-system-note>",
      ]
    `);
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toEqual({
      kind: "failed",
      line: "Instrument ran into a problem while counting to a million",
    });
  });

  it("is left as it is where it was sent more before the note was written", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const at = new Date();
    await vi.waitFor(() => {
      expect(Date.now()).toBeGreaterThan(at.getTime());
    });
    await taskTurn(chatId, taskSession, "Carrying on.");
    publisher.publish("sessions.cutOff", {
      at,
      id: chatId,
      sessionIds: [taskSession],
    });
    // Behind it in the same queue.
    const { chatId: other, taskSession: otherTask } = await chatWithTask();
    publisher.publish("sessions.cutOff", {
      at: new Date(),
      id: other,
      sessionIds: [otherTask],
    });
    await vi.waitFor(async () => {
      expect(await notesIn(other)).toHaveLength(1);
    }, 5000);

    expect(await notesIn(chatId)).toEqual([]);
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toEqual({ kind: "done", line: "Carrying on." });
  });

  it("says nothing of a task whose turn a stop already ended", async () => {
    const { chatId, taskSession } = await chatWithTask();
    publisher.publish("session.done", {
      id: chatId,
      notice: { by: "agent", wakesChat: false },
      sessionId: taskSession,
    });
    await vi.waitFor(async () => {
      expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("agent");
    });

    publisher.publish("sessions.cutOff", {
      at: new Date(),
      id: chatId,
      sessionIds: [taskSession],
    });
    // Behind the stop's handling in the same queue, so a second cut-off
    // that does write lands after this one would have.
    const { chatId: other, taskSession: otherTask } = await chatWithTask();
    publisher.publish("sessions.cutOff", {
      at: new Date(),
      id: other,
      sessionIds: [otherTask],
    });
    await vi.waitFor(async () => {
      expect(await notesIn(other)).toHaveLength(1);
    }, 5000);

    expect(await notesIn(chatId)).toEqual([]);
    expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("agent");
  });
});

describe("a task cut off by a crash whose note was never written", () => {
  it("is told to its chat at the next start, once, and marked as stopped by the app", async () => {
    const { chatId, taskSession } = await chatWithTask();
    // As a start's sweep leaves it where that start ended too, before the
    // note it queued.
    const begun = await ChatWrites.turnBegan(chatId, taskSession, {
      after: await writtenTo(chatId, taskSession, "List the notes."),
    });
    begun._unsafeUnwrap();
    const ended = await ChatWrites.turnEnded(chatId, taskSession, "cutOff");
    ended._unsafeUnwrap();
    const stopped = ChatWrites.stopped;
    const notesAsMarked: number[] = [];
    const marking = vi
      .spyOn(ChatWrites, "stopped")
      .mockImplementation((...args) =>
        ResultAsync.fromSafePromise(notesIn(chatId)).andThen((notes) => {
          notesAsMarked.push(notes.length);
          return stopped(...args);
        }),
      );
    onTestFinished(() => {
      marking.mockRestore();
    });

    await noteTasksLeftUntold(workspace, nextStart());
    await noteTasksLeftUntold(workspace, nextStart());

    expect(await partsIn(chatId, 1)).toMatchObject([
      { events: [{ sessionId: taskSession, stoppedBy: "app" }] },
    ]);
    expect((await childTask(chatId, taskSession))?.stoppedBy).toBe("app");
    // A start that ends between the two leaves the note.
    expect(notesAsMarked).toEqual([1]);
  });
});

describe("a task that ended just before the app closed", () => {
  it("is told to its chat at the next launch, once, without starting a turn", async () => {
    const { chatId, taskSession } = await chatWithTask();
    await taskTurn(chatId, taskSession, "The vault has 40 notes.");
    const sentBefore = sent.length;

    await noteTasksLeftUntold(workspace, nextStart());
    await noteTasksLeftUntold(workspace, nextStart());

    const [note, ...more] = await partsIn(chatId, 1);
    expect(more).toEqual([]);
    expect(note).toMatchObject({
      events: [
        {
          sessionId: taskSession,
          status: "done",
          summary: "The vault has 40 notes.",
        },
      ],
      foundAtLaunch: true,
      quiet: true,
    });
    expect(sent.slice(sentBefore)).toEqual([]);
    expect(hasWakeOnItsWay(chatId)).toBe(false);
    const chat = await ChatReads.chatSession({
      chatId,
      sessionId: sessionOfChat(chatId) ?? taskSession,
    });
    expect(chat._unsafeUnwrap().unreadAt).toBeDefined();
    if (note) {
      const { events, ...rest } = note;
      expect(
        taskEventModelNote({
          ...rest,
          events: events.map((event) => ({ ...event, activeMs: 95_000 })),
        }),
      ).toMatchInlineSnapshot(`
        "
        <instrument-system-note>
        A task you created ended just before the app closed, so nothing told you:
        - t1 ("Audit the vault") finished a turn (2 minutes of work, 0 tokens so far). It said:
              The vault has 40 notes.
        The app has been opened again since. All the user has seen of this is that the task ended. What came of it is yours to pass on in this answer, beside anything else they ask: what it means for them, with what they asked for or will open in the files fence.
        </instrument-system-note>"
      `);
    }
  });

  it("is told as chats restarting where the app stayed open", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const launched = vi
      .spyOn(chatRecords(), "launchedAt", "get")
      .mockReturnValue(new Date());
    onTestFinished(() => {
      launched.mockRestore();
    });
    await taskTurn(chatId, taskSession, "The vault has 40 notes.");

    await noteTasksLeftUntold(workspace, nextStart());

    const [note] = await partsIn(chatId, 1);
    if (!note) {
      throw new Error("expected the note");
    }
    expect(
      taskEventModelNote({
        ...note,
        events: note.events.map((event) => ({ ...event, activeMs: 95_000 })),
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created ended just before the process that runs chats started again, with the app open throughout, so nothing told you:
      - t1 ("Audit the vault") finished a turn (2 minutes of work, 0 tokens so far). It said:
            The vault has 40 notes.
      All the user has seen of this is that the task ended. What came of it is yours to pass on in this answer, beside anything else they ask: what it means for them, with what they asked for or will open in the files fence.
      </instrument-system-note>"
    `);
  });

  it("is left out when it ended since the launch, was stopped, or ended a day before", async () => {
    const launchedAt = new Date();
    const since = await chatWithTask();
    await taskTurn(since.chatId, since.taskSession, "The vault has 40 notes.");
    await noteTasksLeftUntold(workspace, launchedAt);
    expect(await notesIn(since.chatId)).toEqual([]);

    const stopped = await chatWithTask();
    await taskTurn(stopped.chatId, stopped.taskSession, undefined);
    await noteTasksLeftUntold(workspace, nextStart());
    expect(await notesIn(stopped.chatId)).toEqual([]);

    const old = await chatWithTask();
    await taskTurn(old.chatId, old.taskSession, "The vault has 40 notes.");
    await noteTasksLeftUntold(workspace, new Date(Date.now() + ms("25 hours")));
    expect(await notesIn(old.chatId)).toEqual([]);
  });

  it("is left out when the note its chat got of it went with an edited message", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const chatSession = sessionOfChat(chatId) ?? taskSession;
    await taskTurn(chatId, taskSession, "The vault has 40 notes.");
    publisher.publish("session.done", { id: chatId, sessionId: taskSession });
    await partsIn(chatId, 1);
    const written = await ChatReads.messageIds({
      chatId,
      sessionId: chatSession,
    });
    const ids = written._unsafeUnwrap();
    const taken = await ChatWrites.retract(chatId, chatSession, ids, ids[0]);
    taken._unsafeUnwrap();
    // The edited message's new version.
    await writtenIn(chatId);

    await noteTasksLeftUntold(workspace, nextStart());

    expect(await notesIn(chatId)).toEqual([]);
  });
});

describe("a follow-up that ended before it did anything", () => {
  /** A task whose finished turn ran a command, sent more, its turn begun. */
  async function sentMore() {
    const { chatId, taskSession } = await chatWithTask();
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const metadata = () => ({
      createdAt,
      endedAt: createdAt,
      id: StoreId.newPartId(),
      messageId,
      sessionId: taskSession,
    });
    const asked = await writtenTo(chatId, taskSession, "Count to a million.");
    const began = await ChatWrites.turnBegan(chatId, taskSession, {
      after: asked,
    });
    began._unsafeUnwrap();
    const repliedAt = new Date();
    const reply = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: repliedAt,
          finishedAt: repliedAt,
          finishReason: "stop",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            input: {
              activity: "Counting to a million",
              command: "python count.py",
              explanation: "Count",
              yieldMs: 30_000,
            },
            metadata: metadata(),
            output: {
              command: "python count.py",
              commands: ["python"],
              durationMs: 0,
              exitCode: 0,
              omittedBytes: 0,
              output: "",
            },
            state: "output-available",
            toolCallId: "call_1",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    reply._unsafeUnwrap();
    const ended = await ChatWrites.turnEnded(chatId, taskSession, "finished");
    ended._unsafeUnwrap();
    // A reply is the newest turn's begun by its time, so the next turn begins
    // past the millisecond this one's reply was made in.
    while (Date.now() <= repliedAt.getTime()) {
      await setImmediate();
    }
    const next = await writtenTo(chatId, taskSession, "Now email it.");
    const begun = await ChatWrites.turnBegan(chatId, taskSession, {
      after: next,
    });
    begun._unsafeUnwrap();
    return { chatId, taskSession };
  }

  /** The empty reply a turn stopped or cut off before the model answered ends on. */
  async function endedEmpty(
    chatId: ChatId,
    sessionId: StoreId.Session,
    how: "cutOff" | "stopped",
  ) {
    const now = new Date();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: now,
          error: {
            ...(how === "cutOff" && { appClosed: true as const }),
            kind: "aborted",
            message: "Aborted",
            reason: "unknown",
          },
          finishedAt: now,
          finishReason: "aborted",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [],
        role: "assistant",
      },
      chatId,
    );
    written._unsafeUnwrap();
    const ended = await ChatWrites.turnEnded(chatId, sessionId, how);
    ended._unsafeUnwrap();
  }

  it.each([
    [
      "a crash",
      async (chatId: ChatId, taskSession: StoreId.Session) => {
        await endedEmpty(chatId, taskSession, "cutOff");
        publisher.publish("sessions.cutOff", {
          at: new Date(),
          id: chatId,
          sessionIds: [taskSession],
        });
      },
      "The app closed before it finished",
      "The app closed before it finished",
    ],
    [
      "the person's stop",
      async (chatId: ChatId, taskSession: StoreId.Session) => {
        await endedEmpty(chatId, taskSession, "stopped");
        publisher.publish("session.done", {
          id: chatId,
          notice: { by: "person", wakesChat: true },
          sessionId: taskSession,
        });
      },
      "Stopped by the user",
      "Stopped",
    ],
    [
      // Its note is written ahead of the stop.
      "the app's quit",
      async (chatId: ChatId, taskSession: StoreId.Session) => {
        await noteTasksInterruptedByQuit([{ chatId, sessionId: taskSession }]);
        await endedEmpty(chatId, taskSession, "stopped");
      },
      "The app closed before it finished",
      "The app closed before it finished",
    ],
  ])(
    "names no step of the turn before it: %s",
    async (_, end, inNote, inList) => {
      const { chatId, taskSession } = await sentMore();
      await end(chatId, taskSession);

      await vi.waitFor(async () => {
        expect(await notesIn(chatId)).toHaveLength(1);
      }, 5000);
      expect((await notesIn(chatId))[0]?.ended).toBe(inNote);
      // The task is marked after its note is written.
      await vi.waitFor(async () => {
        expect(
          (
            await taskStatus({
              chatId,
              isRunning: false,
              sessionId: taskSession,
            })
          ).line,
        ).toBe(inList);
      }, 5000);
    },
  );
});

describe("a task the app's quit cut off", () => {
  it("reads as cut off after relaunch, and leaves the chat a note naming what the quit ended, without starting a turn", async () => {
    const { chatId, taskSession } = await chatWithTask();
    // Mid-turn as the quit lands: a step labeled, its command still going.
    const messageId = StoreId.newMessageId();
    const now = new Date();
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: now,
          finishReason: "tool-calls",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            input: {
              activity: "Counting to a million",
              command: "fg bg_1",
              yieldMs: 30_000,
              explanation: "Wait for the count",
            },
            metadata: {
              createdAt: now,
              id: StoreId.newPartId(),
              messageId,
              sessionId: taskSession,
            },
            state: "input-available",
            toolCallId: "call_1",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    vi.mocked(leftRunning).mockReturnValueOnce([
      { command: "python count.py", id: "bg_1", runningForMs: 600_000 },
    ]);
    const sentBefore = sent.length;

    await noteTasksInterruptedByQuit([
      { chatId, sessionId: taskSession },
      // The chat's own session is alive too, and is no task to report.
      { chatId, sessionId: sessionOfChat(chatId) ?? taskSession },
    ]);

    // The relaunched app reads the task from its store alone.
    expect(
      await taskStatus({ chatId, isRunning: false, sessionId: taskSession }),
    ).toMatchInlineSnapshot(`
      {
        "kind": "failed",
        "line": "The app closed while counting to a million",
      }
    `);
    expect(sent.slice(sentBefore)).toEqual([]);
    const chatMessages = await ChatReads.transcript({
      chatId,
      sessionId: sessionOfChat(chatId) ?? taskSession,
    });
    const notes = chatMessages
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "data-taskEvent" ? [taskEventModelNote(part.data)] : [],
      );
    expect(notes).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      The app closed while a task you created was working:
      - t1 ("Audit the vault") did not finish: the app closed while counting to a million (1 second of work, 0 tokens so far). \`instrument task send t1\` picks it up again.
        The app's closing also ended what it had running in the background: bg_1 \`python count.py\` (10 minutes). None of it is running now.
      The app has been opened again since, and nothing ran while it was closed. Pick up what the user still wants before starting anything over.
      </instrument-system-note>",
      ]
    `);
  });

  it("is told to its chat at the next start where the quit ended before its note was saved", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const begun = await ChatWrites.turnBegan(chatId, taskSession, {
      after: await writtenTo(chatId, taskSession, "List the notes."),
    });
    begun._unsafeUnwrap();
    // Stands in for the process going as the note is saved.
    const saving = vi
      .spyOn(ChatWrites, "sendMessage")
      .mockImplementationOnce(() => {
        throw new Error("The process ended");
      });
    onTestFinished(() => {
      saving.mockRestore();
    });
    await expect(
      noteTasksInterruptedByQuit([{ chatId, sessionId: taskSession }]),
    ).rejects.toThrow("The process ended");
    // As the next start's sweep leaves it.
    const ended = await ChatWrites.turnEnded(chatId, taskSession, "cutOff");
    ended._unsafeUnwrap();

    await noteTasksLeftUntold(workspace, nextStart());

    expect(await notesIn(chatId)).toMatchObject([
      { sessionId: taskSession, stoppedBy: "app" },
    ]);
  });

  // A loop writing a line a second for two minutes is one call open the
  // whole time: the run is the step that asked for it and the call, up to
  // the quit, not the step alone.
  it("counts the call the quit cut off in how long the task worked", async () => {
    const { chatId, taskSession } = await chatWithTask();
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const now = Date.now();
    const stepAt = new Date(now - 120_000);
    const callAt = new Date(now - 118_000);
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: stepAt,
          finishedAt: callAt,
          finishReason: "tool-calls",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId: taskSession,
        },
        parts: [
          {
            input: {
              activity: "Writing the log",
              command:
                "for i in $(seq 200); do echo $i >> log.txt; sleep 1; done",
              explanation: "Write a line a second",
              yieldMs: 300_000,
            },
            metadata: {
              createdAt: callAt,
              id: partId,
              messageId,
              sessionId: taskSession,
              startedAt: callAt,
            },
            state: "input-available",
            toolCallId: "call_1",
            type: "tool-bash",
          },
        ],
        role: "assistant",
      },
      chatId,
    );

    await noteTasksInterruptedByQuit([{ chatId, sessionId: taskSession }]);

    const notes = (
      await ChatReads.transcript({
        chatId,
        sessionId: sessionOfChat(chatId) ?? taskSession,
      })
    )
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "data-taskEvent" ? [taskEventModelNote(part.data)] : [],
      );
    expect(notes).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      The app closed while a task you created was working:
      - t1 ("Audit the vault") did not finish: the app closed while writing the log (2 minutes of work, 0 tokens so far). \`instrument task send t1\` picks it up again.
      The app has been opened again since, and nothing ran while it was closed. Pick up what the user still wants before starting anything over.
      </instrument-system-note>",
      ]
    `);
    const call = (
      await ChatReads.transcript({
        chatId,
        only: new Set([messageId]),
        sessionId: taskSession,
      })
    )
      ._unsafeUnwrap()
      .flatMap((message) => message.parts)
      .find((part) => part.metadata.id === partId);
    expect(call).toMatchObject({
      errorText:
        "This action was interrupted when the app closed. It may have finished anyway, so check before doing it again.",
      metadata: { endedAt: expect.any(Date) },
      state: "output-error",
    });
  });
});

describe("a message another computer asked this one to answer", () => {
  /** A chat whose message this computer took and set going, with no turn of it that ended. */
  async function chatAskedOfHere() {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    const createdAt = new Date();
    const message = StoreId.newMessageId();
    await ChatWrites.saveMessageWithParts(
      {
        id: message,
        metadata: { createdAt, sessionId },
        parts: [],
        role: "user",
      },
      chatId,
    );
    await ChatWrites.deviceAsk(chatId, sessionId, {
      at: createdAt,
      device: chatRecords().device,
      from: DEVICE_B,
      id: StoreId.newSessionId(),
      kind: "turn",
      turn: { message },
    });
    await answerAsksHere(workspace, chatId, {
      ...askActionsFor(services),
      runTurn: () => Promise.resolve(),
      turnModel: () => Promise.resolve(createMockAIGatewayModel()),
    });
    return { chatId, sessionId };
  }

  async function saidOf(chat: Awaited<ReturnType<typeof chatAskedOfHere>>) {
    const [state] = (await ChatReads.deviceAsks(chat))._unsafeUnwrap();
    return state?.status === "taken" ? (state.done?.how ?? "nothing") : "";
  }

  it("is said to be done when the chat comes to rest by itself, and left for the next launch at a quit", async () => {
    const quit = await chatAskedOfHere();
    const rested = await chatAskedOfHere();

    publisher.publish("session.done", {
      id: quit.chatId,
      notice: { by: "app", wakesChat: false },
      sessionId: quit.sessionId,
    });
    // Handled after the quit's, so what it says is the sign both were.
    publisher.publish("session.done", {
      id: rested.chatId,
      sessionId: rested.sessionId,
    });

    await vi.waitFor(async () => {
      expect(await saidOf(rested)).toBe("dropped");
    });
    expect(await saidOf(quit)).toBe("nothing");
  });
});
