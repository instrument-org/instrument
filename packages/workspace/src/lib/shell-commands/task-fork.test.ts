import { createMemoryAppsConfig } from "../apps/memory-config";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { encodeUtf8ToBytes } from "just-bash";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema, type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { capabilityRunner } from "../../test/helpers/run-capability";
import { instrumentAgent } from "../../agents/instrument";
import { createSession } from "../create-session";
import { prepareModelMessages } from "../prepare-model-messages";
import { SESSION_CONTEXT_VERSION } from "../session-baseline";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatDir } from "../record-folders";
import { handoffNotesPath } from "../chat-dir-utils";
import { readHandoffNotes } from "../handoff-notes";
import { setChatModel } from "../chat-settings";
import { chatGrants } from "../chat/grants";
import { workspacePlaces } from "../workspace-places";
import { type CapabilityScope } from "../capabilities/context";
import { type HandOff, withHandOffs } from "./task-hand-off";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

const runNew = capabilityRunner("task", "new");

const sent = vi.hoisted(() => ({ events: [] as unknown[] }));

const workspace = recordingWorkspace({
  onCall: (event) => {
    sent.events.push(event);
  },
});

const jobs = vi.hoisted(() => ({
  handed: [] as unknown[],
  running: [] as { id: string; status: string }[],
}));

vi.mock(import("../background-processes"), async (importOriginal) => ({
  ...(await importOriginal()),
  handOverBackgroundProcesses: (handOver: unknown) => {
    jobs.handed.push(handOver);
  },
  listBackgroundProcesses: () => jobs.running as never,
}));

const chatsModel = vi.hoisted(() => ({
  contextLength: undefined as number | undefined,
}));

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () =>
    Promise.resolve({
      ok: true,
      value: createMockAIGatewayModel(chatsModel),
    }) as never,
}));

let counter = 0;
let rootDir: string;
let context: CapabilityScope;
let chatSessionId: StoreId.Session;
let chatMessages: SessionMessage.WithParts[];
let chatStepRequest: Awaited<ReturnType<typeof request>>;

beforeEach(async () => {
  counter += 1;
  sent.events = [];
  jobs.handed = [];
  jobs.running = [];
  chatsModel.contextLength = undefined;
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "task-fork-"));
  // The chat reaches the home folder read and write, so a test that writes
  // into what it reaches would otherwise write into the real one.
  const home = path.join(rootDir, "home");
  await fs.mkdir(path.join(home, "Documents", "Instrument"), {
    recursive: true,
  });
  vi.spyOn(os, "homedir").mockReturnValue(home);
  createMockChatConfigForDir(path.join(rootDir, "tasks", "unused"), {
    unplaced: true,
  });
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(
      path.join(path.join(rootDir, "workspace"), "chats"),
    ),
    rootDir: WorkspaceDirSchema.parse(path.join(rootDir, "workspace")),
  });
  chatSessionId = StoreId.newSessionId();
  const chatId = await chatFor(
    chatSessionId,
    ChatIdSchema.parse(`2026-10-06-files-${counter}`),
  );
  chatMessages = conversation(chatSessionId);
  context = {
    // The `bash` part `instrument task new` runs in: the last call of the reply in
    // flight.
    chatId,
    partId: callOf(chatMessages).metadata.id,
    remainingYieldMs: () => Number.POSITIVE_INFINITY,
    role: "chat",
    services: createMockServices({
      models: NO_MODELS,
      browser,
      tabHost: {},
      apps,
      workspace,
    }),
    sessionId: chatSessionId,
  };
  await setChatModel(
    NO_MODELS,
    chatId,
    AIGatewayModelURI.Schema.parse(
      "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
    ),
  );
  const session = await createSession({
    sessionId: chatSessionId,
    chatId,
  });
  if (session.isErr()) {
    throw session.error;
  }
  await fs.mkdir(path.join(chatDir(chatId), "attachments"), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(chatDir(chatId), "attachments", "list.csv"),
    "a,b\n",
  );
  for (const message of chatMessages.slice(0, -1)) {
    await save(message);
  }
  // What the chat sent for the step that calls `instrument task new`: the
  // request that wrote the reply, before the reply was recorded.
  chatStepRequest = await request(chatSessionId);
  const reply = chatMessages.at(-1);
  if (reply) {
    await save(reply);
  }
});

async function save(message: SessionMessage.WithParts) {
  (
    await ChatWrites.saveMessageWithParts(message, context.chatId)
  )._unsafeUnwrap();
}

/** What a session sends for its next request, without the cache options. */
async function request(sessionId: StoreId.Session) {
  return (
    (
      await prepareModelMessages({
        agent: instrumentAgent,
        model: createMockAIGatewayModel(chatsModel),
        services: createMockServices({
          models: NO_MODELS,
          browser,
          tabHost: {},
          apps,
          workspace,
        }),
        sessionId,
        signal: new AbortController().signal,
        chatId: context.chatId,
      })
    )
      ._unsafeUnwrap()
      // Where the cache breakpoints sit moves with the newest message, and
      // is a request option rather than bytes of the prefix.
      .map(({ providerOptions: _options, ...message }) => message)
  );
}

afterEach(async () => {
  vi.restoreAllMocks();
  await removeChatsDir(rootDir);
});

/**
 * A chat mid-turn: its baseline, the user's ask, a finished command, and the
 * reply in flight whose last call is the `instrument task new` itself, still unanswered.
 */
function conversation(sessionId: StoreId.Session): SessionMessage.WithParts[] {
  const createdAt = new Date();
  const message = <T extends SessionMessage.WithParts>(
    build: (id: StoreId.Message) => T,
  ) => build(StoreId.newMessageId());
  const meta = (messageId: StoreId.Message) => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId,
    sessionId,
  });
  const assistantMeta = {
    createdAt,
    finishReason: "tool-calls" as const,
    modelId: "mock-model",
    msToFinish: 1200,
    providerId: "instrument",
    sessionId,
    usage: {
      inputTokenDetails: {},
      inputTokens: 900,
      outputTokenDetails: {},
      outputTokens: 40,
      totalTokens: 940,
    },
  };
  return [
    message((id) => ({
      id,
      metadata: {
        agentName: "instrument" as const,
        contextVersion: SESSION_CONTEXT_VERSION,
        createdAt,
        realRole: "system" as const,
        sessionId,
      },
      parts: [
        {
          metadata: meta(id),
          text: instrumentAgent.systemPrompt(),
          type: "text",
        },
      ],
      role: "session-context" as const,
    })),
    message((id) => ({
      id,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: meta(id),
          text: "Rename all fifty photos by date",
          type: "text",
        },
      ],
      role: "user" as const,
    })),
    message((id) => ({
      id,
      metadata: assistantMeta,
      parts: [
        {
          input: { command: "ls", explanation: "Listing", yieldMs: 1000 },
          metadata: { ...meta(id), endedAt: createdAt },
          output: {
            command: "ls",
            commands: ["ls"],
            durationMs: 1,
            exitCode: 0,
            omittedBytes: 0,
            output: "a.jpg",
          },
          state: "output-available",
          toolCallId: "call-ls",
          type: "tool-bash",
        },
      ],
      role: "assistant" as const,
    })),
    message((id) => ({
      id,
      metadata: assistantMeta,
      parts: [
        {
          metadata: meta(id),
          state: "done",
          text: "Renaming them in the background.",
          type: "text",
        },
        {
          input: {
            command: "instrument task new --name 'Rename photos'",
            explanation: "Forking",
            yieldMs: 1000,
          },
          metadata: meta(id),
          state: "input-available",
          toolCallId: "call-fork",
          type: "tool-bash",
        },
      ],
      role: "assistant" as const,
    })),
  ];
}

/** The `instrument task new` call of the reply in flight at the conversation's end. */
function callOf(messages: SessionMessage.WithParts[]) {
  const call = messages.at(-1)?.parts.find((part) => part.type === "tool-bash");
  if (!call) {
    throw new Error("the conversation ends on a fork call");
  }
  return call;
}

async function fork(args: string[] = []) {
  const handOffs: HandOff[] = [];
  const result = await withHandOffs(handOffs, () =>
    runNew(
      ["--name", "Rename photos", ...args],
      context,
      encodeUtf8ToBytes(
        `Batch ${counter}: rename every photo in Downloads by its date taken.`,
      ),
    ),
  );
  return { handOffs, result };
}

function forkId(handOffs: HandOff[]): StoreId.Session {
  return StoreId.SessionSchema.parse(handOffs[0]?.sessionId);
}

function started() {
  const start = sent.events.find(
    (
      event,
    ): event is {
      type: "createSession";
      value: {
        id: ChatId;
        message: SessionMessage.UserWithParts;
        sessionId: StoreId.Session;
      };
    } =>
      typeof event === "object" &&
      event !== null &&
      "type" in event &&
      event.type === "createSession",
  );
  if (!start) {
    throw new Error("the task did not start");
  }
  return start.value;
}

describe("task new", () => {
  it("starts a session in the chat's store, carrying on from the step that started it", async () => {
    const { handOffs, result } = await fork();
    expect(result.exitCode).toBe(0);
    expect(handOffs.map((handOff) => handOff.kind)).toEqual(["created"]);
    const id = forkId(handOffs);

    const session = (
      await ChatReads.session({ chatId: context.chatId, sessionId: id })
    )._unsafeUnwrap();
    // The step that called `instrument task new`, still in flight.
    expect(session).toMatchObject({
      forkedAtMessageId: chatMessages[3]?.id,
      parentId: chatSessionId,
      title: "Rename photos",
    });
    // Not one of the chat's own sessions, and no record or folder of its own.
    expect(
      (await ChatReads.sessions({ chatId: context.chatId }))
        ._unsafeUnwrap()
        .map((one) => one.id),
    ).toEqual([chatSessionId]);
    expect(await fs.readdir(chatDir(context.chatId))).not.toContain("tasks");

    const start = started();
    expect(start).toMatchObject({ id: context.chatId, sessionId: id });
    // The chat's words, not the user's: no text of the user's, and no folder
    // list the conversation it carries on from already gives.
    const { parts } = start.message;
    expect(parts.filter((part) => part.type === "text")).toEqual([]);
    expect(parts.some((part) => part.type === "data-attachments")).toBe(false);
    expect(parts.find((part) => part.type === "data-fromChat")).toMatchObject({
      data: {
        call: { handle: "t1", partId: context.partId },
        kind: "assignment",
        text: `Batch ${counter}: rename every photo in Downloads by its date taken.`,
      },
    });
  });

  // The chat's rollover boundary, and whether it holds for each model, are
  // the task's: it sends the history the chat's model was sent.
  it("inherits the chat's rollover boundary and the verdicts on it", async () => {
    const chat = (
      await ChatReads.session({
        chatId: context.chatId,
        sessionId: chatSessionId,
      })
    )._unsafeUnwrap();
    const windows = {
      "mock-model-id": { lifted: true, usableTokens: 160_000 },
      small: { lifted: false, usableTokens: 800 },
    };
    const after = chatMessages[1]?.id;
    if (after === undefined) {
      throw new Error("the chat has no second message");
    }
    (
      await ChatWrites.rollover({
        after,
        chatId: context.chatId,
        sessionId: chat.id,
        usableTokens: 800,
        windows,
      })
    )._unsafeUnwrap();

    const { handOffs } = await fork();

    expect(
      (
        await ChatReads.session({
          chatId: context.chatId,
          sessionId: forkId(handOffs),
        })
      )._unsafeUnwrap(),
    ).toMatchObject({
      rolledOverAfterMessageId: chatMessages[1]?.id,
      rolledOverUnderUsableTokens: 800,
      rolloverWindows: windows,
    });
  });

  // A task started after the chat rolled over reads the chat's notes in
  // place of the turns the rollover dropped, from a file of its own, so what
  // it writes there leaves the chat's as they were.
  it("starts the task's notes from the chat's", async () => {
    const own = (session: StoreId.Session) =>
      handoffNotesPath(
        chatDir(context.chatId),
        session,
        workspacePlaces().deviceId,
      );
    await fs.mkdir(path.dirname(own(chatSessionId)), { recursive: true });
    await fs.writeFile(
      own(chatSessionId),
      "Format: the number, then the word.",
    );

    const { handOffs } = await fork();
    const task = forkId(handOffs);

    await expect(fs.readFile(own(task), "utf8")).resolves.toBe(
      "Format: the number, then the word.",
    );
    await fs.writeFile(own(task), "Renamed 40 of 120 photos.");
    expect(await readHandoffNotes(context.chatId, chatSessionId)).toBe(
      "Format: the number, then the word.",
    );
  });

  // On a chat's first turn its baseline is written as the step's request is
  // made, after the step's id was taken, so it sorts after where the task
  // forks. A task that missed it wrote a baseline of its own, whose start
  // time could be a minute on, and lost the chat's cached prefix.
  it("sends the chat's baseline even when the chat wrote it after the step's id", async () => {
    const [first] = chatMessages;
    if (first?.role !== "session-context") {
      throw new Error("the conversation opens on its baseline");
    }
    // The chat's baseline in place of the one it holds, written now, with a
    // line of its own that a baseline the task wrote would not have.
    const rewrite = async (
      replaced: StoreId.Message,
      line: string,
    ): Promise<StoreId.Message> => {
      (
        await ChatWrites.retract(context.chatId, chatSessionId, [replaced])
      )._unsafeUnwrap();
      const id = StoreId.newMessageId();
      await save({
        ...first,
        id,
        parts: first.parts.flatMap((part) =>
          part.type === "text"
            ? [
                {
                  ...part,
                  metadata: {
                    ...part.metadata,
                    id: StoreId.newPartId(),
                    messageId: id,
                  },
                  text: `${part.text}\n${line}`,
                },
              ]
            : [],
        ),
      });
      return id;
    };
    const written = await rewrite(
      first.id,
      "This session started at 11:05 AM local time.",
    );
    const [chatSystem] = await request(chatSessionId);
    expect(JSON.stringify(chatSystem)).toContain("started at 11:05 AM");

    const { handOffs } = await fork();
    const id = forkId(handOffs);
    await save(started().message);
    const forked = await request(id);
    expect(forked[0]).toEqual(chatSystem);
    const own = async () =>
      (
        await ChatReads.transcript({
          inherited: false,
          sessionId: id,
          chatId: context.chatId,
        })
      )
        ._unsafeUnwrap()
        .map((message) => message.role);
    expect(await own()).toEqual(["user"]);

    // A baseline the chat writes once the task has begun is the chat's
    // alone. The one the task began on goes with it, so the task writes its
    // own, once, and keeps it however often the chat writes again.
    const again = await rewrite(
      written,
      "This session started at 2:40 PM local time.",
    );
    const own2 = await request(id);
    expect(JSON.stringify(own2[0])).not.toContain("started at 2:40 PM");
    await rewrite(again, "This session started at 4:10 PM local time.");
    expect(await request(id)).toEqual(own2);
  });

  it("reads the chat's messages as its own history, copying none", async () => {
    const { handOffs } = await fork();
    const id = forkId(handOffs);
    (
      await ChatWrites.saveMessageWithParts(started().message, context.chatId)
    )._unsafeUnwrap();

    const history = (
      await ChatReads.transcript({
        sessionId: id,
        chatId: context.chatId,
      })
    )._unsafeUnwrap();
    expect(history.map((message) => message.id)).toEqual([
      ...chatMessages.map((message) => message.id),
      started().message.id,
    ]);
    // Still the chat's, filed under its session.
    expect(
      history
        .slice(0, chatMessages.length)
        .every((message) => message.metadata.sessionId === chatSessionId),
    ).toBe(true);
    const own = (
      await ChatReads.transcript({
        inherited: false,
        sessionId: id,
        chatId: context.chatId,
      })
    )._unsafeUnwrap();
    expect(own.map((message) => message.id)).toEqual([started().message.id]);
  });

  it("carries on from its step even once its call was answered and a newer step followed", async () => {
    // A call that ran past its yield is answered "still running in the
    // background" while the chat goes on; a task that read that answer would
    // take its own start for the work already under way.
    const last = chatMessages.at(-1);
    if (last?.role !== "assistant") {
      throw new Error("the conversation ends on a reply");
    }
    const answered: SessionMessage.WithParts = {
      ...last,
      parts: last.parts.map(
        (part): SessionMessagePart.Type =>
          part.type === "tool-bash"
            ? {
                input: {
                  command: "instrument task new --name 'Rename photos'",
                  explanation: "Forking",
                  yieldMs: 1000,
                },
                metadata: { ...part.metadata, endedAt: new Date() },
                output: {
                  command: "instrument task new --name 'Rename photos'",
                  commands: ["instrument task new --name 'Rename photos'"],
                  durationMs: 1000,
                  omittedBytes: 0,
                  output: "",
                  processId: "bg_1",
                },
                state: "output-available",
                toolCallId: part.toolCallId,
                type: "tool-bash",
              }
            : part,
      ),
    };
    (
      await ChatWrites.saveMessageWithParts(answered, context.chatId)
    )._unsafeUnwrap();
    const newerId = StoreId.newMessageId();
    (
      await ChatWrites.saveMessageWithParts(
        {
          ...answered,
          id: newerId,
          parts: answered.parts
            .filter((part) => part.type === "text")
            .map((part) => ({
              ...part,
              metadata: {
                ...part.metadata,
                id: StoreId.newPartId(),
                messageId: newerId,
              },
            })),
        },
        context.chatId,
      )
    )._unsafeUnwrap();

    const { handOffs } = await fork();
    const id = forkId(handOffs);
    expect(
      (
        await ChatReads.session({ chatId: context.chatId, sessionId: id })
      )._unsafeUnwrap(),
    ).toMatchObject({ forkedAtMessageId: chatMessages[3]?.id });
    // Its call reads as its own start, never as the work still running.
    await save(started().message);
    const asked = JSON.stringify(await request(id));
    expect(asked).toContain("Started task t1. That is you");
    expect(asked).not.toContain("Still running");
  });

  it("says it started by its handle, with nothing of a task folder", async () => {
    const first = await fork();
    expect(first.result.stdout).toContain('Started task t1 ("Rename photos")');
    expect(first.result.stdout).not.toContain("/tasks");
    // Handed out in the order the chat starts them, and kept.
    const second = await fork();
    expect(second.result.stdout).toContain("Started task t2");
    expect(
      (
        await ChatReads.session({
          chatId: context.chatId,
          sessionId: forkId(first.handOffs),
        })
      )._unsafeUnwrap(),
    ).toMatchObject({ handle: "t1" });
  });

  it("hands it a command of the chat's still running, to wait on", async () => {
    jobs.running = [
      { id: "bg_1", status: "running" },
      { id: "bg_2", status: "exited" },
    ];
    const { handOffs, result } = await fork(["--job", "%1"]);
    const id = forkId(handOffs);
    expect(result.stdout).toContain(
      "bg_1 is t1's now: it waits on it, and fg, kill and jobs here no longer see it.",
    );
    expect(jobs.handed).toMatchObject([
      { from: chatSessionId, ids: ["bg_1"], to: id, toChatId: context.chatId },
    ]);
    const start = JSON.stringify(sent.events.at(-1));
    expect(start).toContain("yours now under the same ids: bg_1");

    await expect(fork(["--job", "bg_2"])).rejects.toThrow(
      /--job bg_2 is not a command of yours still running/,
    );
  });

  it("refuses the flags that would hand a fork what it already has", async () => {
    for (const flag of [
      ["--fresh"],
      ["--folder", "/Users/sam/x"],
      ["--file", "a"],
      ["--app", "linear"],
    ]) {
      await expect(fork(flag)).rejects.toThrow(/unknown flag/);
    }
  });

  it("sends the request that started it as the prefix of its first one, then the step that started it", async () => {
    const { handOffs } = await fork();
    // The session machine saves the assignment before the first request.
    await save(started().message);
    const forked = await request(forkId(handOffs));

    // System prompt, the ask, and the `ls` call and its result.
    expect(chatStepRequest.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
    ]);
    expect(forked.slice(0, chatStepRequest.length)).toEqual(chatStepRequest);
    // Then the step that started it, its call answered as its start, and the
    // assignment.
    expect(
      forked.slice(chatStepRequest.length).map((message) => message.role),
    ).toEqual(["assistant", "tool", "user"]);
    expect(JSON.stringify(forked.at(-2))).toContain(
      "Started task t1. That is you",
    );
    // What the model reads for the chat's words: the fork's note, then the
    // assignment, with nothing fencing it as the user's.
    const assignment = JSON.stringify(forked.at(-1));
    expect(assignment).toContain(
      "You are now a task, doing the assignment below",
    );
    expect(assignment).toContain("name the files you make for this job");
    expect(assignment).toContain("Your assignment:\\nBatch");
    expect(assignment).not.toContain("<user_message>");
    expect(assignment).not.toContain("attached_folders");
  });

  it("reads a request that asked for a task and a question as answered, when the task starts on the turn's first step", async () => {
    const createdAt = new Date();
    const askId = StoreId.newMessageId();
    await save({
      id: askId,
      metadata: { createdAt, sessionId: chatSessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: askId,
            sessionId: chatSessionId,
          },
          text: "Start a task renaming the photos, and ask me which folder to put them in.",
          type: "text",
        },
      ],
      role: "user",
    });
    const chat = await request(chatSessionId);

    const stepId = StoreId.newMessageId();
    const meta = () => ({
      createdAt,
      id: StoreId.newPartId(),
      messageId: stepId,
      sessionId: chatSessionId,
    });
    const call = meta();
    await save({
      id: stepId,
      metadata: {
        createdAt,
        finishReason: "tool-calls",
        modelId: "mock-model",
        msToFinish: 900,
        providerId: "instrument",
        sessionId: chatSessionId,
      },
      parts: [
        {
          input: {
            command: "instrument task new --name 'Rename photos'",
            explanation: "Forking",
            yieldMs: 1000,
          },
          metadata: call,
          state: "input-available",
          toolCallId: "call-task-new",
          type: "tool-bash",
        },
        {
          input: {
            explanation: "Asking",
            questions: [
              {
                choices: [{ label: "Pictures" }, { label: "Desktop" }],
                header: "Folder",
                multiSelect: false,
                question: "Which folder?",
              },
            ],
          },
          metadata: { ...meta(), endedAt: createdAt },
          output: { asked: true },
          state: "output-available",
          // A provider that numbers its calls per step reuses an earlier
          // step's id, whose result the task still reads as it was.
          toolCallId: "call-ls",
          type: "tool-choose",
        },
        {
          metadata: meta(),
          state: "done",
          text: "Starting the rename and asking about the folder.",
          type: "text",
        },
      ],
      role: "assistant",
    });
    context = { ...context, partId: call.id };

    const { handOffs } = await fork();
    const id = forkId(handOffs);
    expect(
      (
        await ChatReads.session({ chatId: context.chatId, sessionId: id })
      )._unsafeUnwrap(),
    ).toMatchObject({ forkedAtMessageId: stepId });
    await save(started().message);
    const forked = await request(id);

    // Byte for byte what the chat sent up to the user's request, which the
    // provider has cached; then the chat's step, both its calls answered for
    // the task, and the assignment.
    expect(forked.slice(0, chat.length)).toEqual(chat);
    expect(forked.slice(chat.length).map((message) => message.role)).toEqual([
      "assistant",
      "tool",
      "user",
    ]);
    const [step, results] = forked.slice(chat.length);
    expect(JSON.stringify(step)).toContain("Which folder?");
    expect(results).toMatchInlineSnapshot(`
      {
        "content": [
          {
            "output": {
              "type": "text",
              "value": "Started task t1. That is you: the conversation goes on without you, and the rest of this step is its own. Your assignment follows.",
            },
            "toolCallId": "call-task-new",
            "toolName": "bash",
            "type": "tool-result",
          },
          {
            "output": {
              "type": "text",
              "value": "The conversation made this call in the step that started you, and has its result.",
            },
            "toolCallId": "call-ls",
            "toolName": "choose",
            "type": "tool-result",
          },
        ],
        "role": "tool",
      }
    `);
    // The same on every later request, whatever the chat's calls and its
    // turn's end wrote onto the step since.
    await save({
      id: stepId,
      metadata: {
        createdAt,
        finishReason: "tool-calls",
        modelId: "mock-model",
        msToFinish: 900,
        providerId: "instrument",
        sessionId: chatSessionId,
      },
      parts: [
        {
          input: {
            command: "instrument task new --name 'Rename photos'",
            explanation: "Forking",
            yieldMs: 1000,
          },
          metadata: { ...call, endedAt: createdAt },
          output: {
            command: "instrument task new --name 'Rename photos'",
            commands: ["instrument"],
            durationMs: 300,
            exitCode: 0,
            omittedBytes: 0,
            output: 'Started task t1 ("Rename photos").',
          },
          state: "output-available",
          toolCallId: "call-task-new",
          type: "tool-bash",
        },
        {
          data: {
            changes: [{ change: "added", kind: "skill", name: "rename" }],
          },
          metadata: meta(),
          type: "data-setupChanges",
        },
      ],
      role: "assistant",
    });
    expect(await request(id)).toEqual(forked);
  });

  it("leaves the chat's folders alone, reaching them as they stand", async () => {
    const before = await chatGrants(context.chatId);
    await fork();
    expect(await chatGrants(context.chatId)).toEqual(before);
  });
});

describe("a chat near its limit", () => {
  /** Saves a finished step that printed `characters`, or a reply starting a task. */
  async function step(command: string, characters?: number) {
    const [, , listed] = conversation(chatSessionId);
    const id = StoreId.newMessageId();
    const call = listed?.parts[0];
    if (listed?.role !== "assistant" || call?.type !== "tool-bash") {
      throw new Error("the conversation's third message is a finished command");
    }
    const metadata = {
      ...call.metadata,
      id: StoreId.newPartId(),
      messageId: id,
    };
    const input = { command, explanation: "", yieldMs: 1000 };
    const toolCallId = StoreId.ToolCallSchema.parse(`call-${id}`);
    await save({
      ...listed,
      id,
      metadata: {
        ...listed.metadata,
        modelId: createMockAIGatewayModel().canonicalId,
      },
      parts: [
        SessionMessagePart.coerce(
          characters === undefined || call.state !== "output-available"
            ? {
                input,
                metadata,
                state: "input-available",
                toolCallId,
                type: "tool-bash",
              }
            : {
                ...call,
                input,
                metadata,
                output: { ...call.output, output: "x".repeat(characters) },
                toolCallId,
              },
        ),
      ],
    });
    context = { ...context, partId: metadata.id };
  }

  // The window's usable 1,000 tokens put every step's reported 900 past the
  // point a chat makes room for its tasks at.
  beforeEach(() => {
    chatsModel.contextLength = 1250;
  });

  it("clears its old results before the tasks of a reply start, and starts them from its next one", async () => {
    for (let index = 0; index < 5; index++) {
      await step("cat notes.txt", 3000);
    }
    await step("instrument task new --name 'Rename photos'");

    await expect(fork()).rejects.toThrow("not started yet");
    await expect(fork()).rejects.toThrow("not started yet");
    expect(sent.events).toEqual([]);

    const chatsNext = await request(chatSessionId);
    await step("instrument task new --name 'Rename photos'");
    const { handOffs } = await fork();

    expect(
      JSON.stringify(chatsNext).match(/cleared from context to save space/g),
    ).toHaveLength(2);
    // What the chat has just sent, so the provider's cache serves it.
    const task = await request(forkId(handOffs));
    expect(task.slice(0, chatsNext.length)).toEqual(chatsNext);
  });

  it("starts them at once with no old results to clear", async () => {
    await step("cat notes.txt", 3000);
    await step("instrument task new --name 'Rename photos'");

    expect((await fork()).handOffs).toHaveLength(1);
  });
});
