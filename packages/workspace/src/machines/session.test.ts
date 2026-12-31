import {
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
  type LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { ok, ResultAsync } from "neverthrow";
import fs from "node:fs/promises";
import path from "node:path";
import { noop, pick } from "radashi";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  onTestFinished,
  vi,
} from "vitest";
import {
  type ActorOptions,
  type ActorRefFrom,
  type AnyActorRef,
  createActor,
  SimulatedClock,
  waitFor,
} from "xstate";

import { setupAgent } from "../agents/create-agent";
import { instrumentAgent } from "../agents/instrument";
import { type AnyAgent } from "../agents/types";
import { joinHostedLine } from "../lib/hosted-line";
import {
  killSessionBackgroundProcesses,
  listBackgroundProcesses,
} from "../lib/background-processes";
import { openAsks } from "../lib/chat/open-asks";
import { stopAgentsForQuit } from "../lib/chat/stop-for-quit";
import * as children from "../lib/chat/children";
import * as bashEnv from "../lib/create-bash-env";
import * as recordFolders from "../lib/record-folders";
import * as turnRequests from "../lib/turn-request";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { getCurrentDate } from "../lib/get-current-date";
import { newMessage, pickSentModel } from "../lib/new-message";
import { chatRecords } from "../lib/records/chat-records";
import { foldChatInFolder } from "../lib/records/fold-folder";
import { publisher } from "../rpc/publisher";
import { type RelativePath } from "../schemas/paths";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema, type ChatId } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { NO_MODELS } from "../test/helpers/no-models";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../test/helpers/mock-chat-config";
import { resetMockWorkspace } from "../test/helpers/mock-workspace-files";
import { sessionToShorthand } from "../test/helpers/session-to-shorthand";
import { type WhenDoneSend } from "../lib/chat/when-done";
import { onAgentNews } from "../lib/agent-news";
import { TOOLS } from "../tools/all";
import { sessionMachine, type SessionMachineParentEvent } from "./session";
import {
  REQUEST_ABORT_BACKSTOP_MS,
  STOP_FAILSAFE_MS,
} from "../lib/chat/stop-failsafe";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { stopAndSendQueued } from "../lib/chat/when-done-sends";

vi.mock(import("ulid"));
vi.mock(import("../lib/get-current-date"));
vi.mock(import("dugite"));
// Shorter than the product's, so a command a message moves to the background
// goes there without a real wait.
vi.mock(import("../lib/wait-interrupts"), async (importOriginal) => ({
  ...(await importOriginal()),
  MESSAGE_GRACE_MS: 100,
}));
vi.mock(import("execa"), () => ({
  execa: vi.fn(),
}));

type Part =
  Awaited<
    ReturnType<MockLanguageModelV4["doStream"]>
  >["stream"] extends ReadableStream<infer T>
    ? T
    : never;

/**
 * A model stream the test feeds by hand. Nothing arrives until the test pushes
 * it, so a test can hold a request open for as long as it likes without
 * relying on wall-clock delays to outrun the machine.
 */
function createManualModelStream() {
  const { readable, writable } = new TransformStream<Part, Part>();
  const writer = writable.getWriter();
  return {
    close: () => void writer.close().catch(noop),
    push: (chunk: Part) => void writer.write(chunk).catch(noop),
    stream: readable,
  };
}

describe("sessionMachine", () => {
  // A chat of each case's own: one case's last writes can land after it ends,
  // and would be read back as the next one's messages.
  let caseNumber = 0;
  let chatFolder = "";

  /**
   * Runs the session as a chat's, where a question goes on a card; a task's
   * question has nobody to see it, and fails.
   */
  function answersAsChat() {
    vi.spyOn(recordFolders, "resolveChat").mockImplementation((id) =>
      id === chatFolder ? ChatIdSchema.parse(chatFolder) : undefined,
    );
    vi.spyOn(children, "sessionRole").mockImplementation((id) =>
      id === chatFolder ? "chat" : undefined,
    );
  }
  const defaultSessionId = StoreId.newSessionId();
  const mockDate = new Date("2025-01-01T00:00:00.000Z");
  /** A message the user sent, as a session's queue takes it. */
  function userMessage(
    text: string,
    sessionId: StoreId.Session = defaultSessionId,
    messageId: StoreId.Message = StoreId.newMessageId(),
  ): SessionMessage.UserWithParts {
    return {
      id: messageId,
      metadata: { createdAt: mockDate, sessionId },
      parts: [
        {
          metadata: {
            createdAt: mockDate,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text,
          type: "text",
        },
      ],
      role: "user",
    };
  }
  const defaultQueuedMessage = userMessage(
    "Hello, I need help with something.",
  );
  const mockUsage = {
    inputTokens: {
      cacheRead: 1,
      cacheWrite: undefined,
      noCache: undefined,
      total: 2,
    },
    outputTokens: {
      reasoning: 4,
      text: undefined,
      total: 3,
    },
  };

  const readFileChunks = [
    {
      id: "test-call-1",
      toolName: "read_file",
      type: "tool-input-start",
    },
    {
      input: JSON.stringify({
        filePath: "test.txt",
      }),
      toolCallId: "test-call-1",
      toolName: "read_file",
      type: "tool-call",
    },
  ] as const satisfies LanguageModelV4StreamPart[];

  const writeFileChunks = [
    {
      id: "test-call-2",
      toolName: "write_file",
      type: "tool-input-start",
    },
    {
      input: JSON.stringify({
        content: "console.log('Hello, world!');",
        filePath: "test.txt",
      }),
      toolCallId: "test-call-2",
      toolName: "write_file",
      type: "tool-call",
    },
  ] as const satisfies LanguageModelV4StreamPart[];

  const finishChunks = [
    { id: "1", type: "text-start" },
    { delta: "I'm done.", id: "1", type: "text-delta" },
    { id: "1", type: "text-end" },
    {
      finishReason: { raw: "stop", unified: "stop" },
      type: "finish",
      usage: mockUsage,
    },
  ] as const satisfies LanguageModelV4StreamPart[];

  /** A model step that only replies with `text`. */
  const replying = (text: string) =>
    [
      { id: "1", type: "text-start" },
      { delta: text, id: "1", type: "text-delta" },
      { id: "1", type: "text-end" },
    ] as const satisfies LanguageModelV4StreamPart[];

  // Appended to every mocked chunk set so each model turn ends the same way.
  const streamFinishChunk = {
    finishReason: { raw: "stop", unified: "stop" },
    type: "finish",
    usage: {
      inputTokens: {
        cacheRead: undefined,
        cacheWrite: undefined,
        noCache: undefined,
        total: 3,
      },
      outputTokens: {
        reasoning: undefined,
        text: undefined,
        total: 10,
      },
    },
  } as const satisfies LanguageModelV4StreamPart;

  const chooseToolCallId = "test-call-choose";
  const chooseChunks = [
    {
      id: chooseToolCallId,
      toolName: "choose",
      type: "tool-input-start",
    },
    {
      input: JSON.stringify({
        questions: [
          {
            choices: [
              { label: "Continue" },
              { label: "Stop" },
              { label: "Restart" },
            ],
            header: "Next step",
            question: "What would you like to do next?",
          },
        ],
      }),
      toolCallId: chooseToolCallId,
      toolName: "choose",
      type: "tool-call",
    },
  ] as const satisfies LanguageModelV4StreamPart[];

  beforeEach(async () => {
    const { execa } = await import("execa");
    (execa as unknown as Mock).mockImplementation(
      () => () =>
        Promise.resolve({
          exitCode: 0,
          stderr: "mocked stderr",
          stdout: "mocked stdout",
        }),
    );
  });

  afterEach(async () => {
    await chatRecords().close(ChatIdSchema.parse(chatFolder));
    vi.restoreAllMocks();
  });

  async function createActorAndTask({
    actorOptions,
    agent = instrumentAgent,
    aiSDKModel,
    baseLLMRetryDelayMs = 1000,
    chunkDelayMs,
    chunkSets = [],
    initialChunkDelaysMs = [],
    llmRequestChunkTimeoutMs = 120_000,
    machine = sessionMachine,
    modelFeatures,
    providerConfigId = "mock-provider-config-id",
    queuedMessages = [defaultQueuedMessage],
    runRequested,
    sessionId = defaultSessionId,
  }: {
    actorOptions?: Pick<
      ActorOptions<typeof sessionMachine>,
      "clock" | "inspect"
    >;
    agent?: AnyAgent;
    aiSDKModel?: LanguageModelV4;
    baseLLMRetryDelayMs?: number;
    /** Between every chunk, for a test about something landing mid-stream. */
    chunkDelayMs?: number;
    chunkSets?: Part[][];
    initialChunkDelaysMs?: number[];
    llmRequestChunkTimeoutMs?: number;
    /** The session machine with test stand-ins provided. */
    machine?: typeof sessionMachine;
    /** What the model takes and gives; the mock's text-and-tools default otherwise. */
    modelFeatures?: AIGatewayModel.ModelFeatures[];
    providerConfigId?: string;
    queuedMessages?: SessionMessage.UserWithParts[];
    runRequested?: boolean;
    sessionId?: StoreId.Session;
  }) {
    let currentChunkIndex = 0;
    const mockLanguageModel = new MockLanguageModelV4({
      doStream: async () => {
        const currentChunks = chunkSets[currentChunkIndex];
        if (!currentChunks) {
          throw new Error("No chunks left");
        }

        const chunkIndex = currentChunkIndex;
        currentChunkIndex++;

        return {
          rawCall: { rawPrompt: null, rawSettings: {} },
          stream: simulateReadableStream({
            chunkDelayInMs: chunkDelayMs,
            chunks: [...currentChunks, streamFinishChunk],
            initialDelayInMs: initialChunkDelaysMs[chunkIndex],
          }),
        };
      },
    });

    // Provider config id defaults to the shared mock; the parallel-sessions
    // test passes distinct ids so each session resolves its own model override
    // (`mockProviderConfigs`).
    const model = createMockAIGatewayModel({
      features: modelFeatures,
      providerConfigId,
    });

    const { chatId: testTaskConfig, services } = createMockChatConfig(
      ChatIdSchema.parse(chatFolder),
      {
        aiSDKModel: aiSDKModel ?? mockLanguageModel,
        model,
      },
    );

    await ChatWrites.startSession(testTaskConfig, {
      createdAt: mockDate,
      id: sessionId,
    });
    await ChatWrites.setting(testTaskConfig, sessionId, {
      field: "title",
      value: { auto: true, text: "Test session" },
    });

    const actor = createActor(machine, {
      ...actorOptions,
      input: {
        agent,
        baseLLMRetryDelayMs,
        choice: null,
        llmRequestChunkTimeoutMs,
        model,
        parentRef: {
          send: vi
            .fn()
            .mockImplementation((event: SessionMachineParentEvent) => {
              if (event.value.error) {
                console.error("session.done error", event.value.error);
              }
            }),
        } as unknown as AnyActorRef,
        queuedMessages,
        runRequested,
        savedMessageIds: [],
        services,
        sessionId,
        chatId: testTaskConfig,
      },
    });

    return { actor, sessionId, chatId: testTaskConfig };
  }

  async function runTestMachine({
    actor,
    sessionId,
    chatId,
  }: {
    actor: ActorRefFrom<typeof sessionMachine>;
    sessionId: StoreId.Session;
    chatId: ChatId;
  }) {
    actor.start();
    await waitFor(actor, (state) => state.status === "done");
    return ChatReads.sessionWithMessages({ chatId, sessionId });
  }

  /**
   * The session's shape without the tools' input and output bodies, which
   * the tools' own tests pin: who spoke, each step, each call and how it
   * ended.
   */
  function outline(session: Awaited<ReturnType<typeof runTestMachine>>) {
    return sessionToShorthand(session)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) =>
        /^<(user|assistant|step-start|tool|text|error|data-)/.test(line),
      );
  }

  /** How each turn a chat's records on disk hold ended, oldest first. */
  async function writtenEnds(chatId: ChatId) {
    const { sessions } = await foldChatInFolder(
      path.join(MOCK_WORKSPACE_DIRS.chats, chatId),
    );
    return sessions.flatMap(({ turnRecords = [] }) =>
      turnRecords.flatMap((record) =>
        record.t === "turnEnded" ? [record.how] : [],
      ),
    );
  }

  async function createAndRunTestMachine(
    options: Parameters<typeof createActorAndTask>[0],
  ) {
    const result = await createActorAndTask(options);
    return runTestMachine(result);
  }

  beforeEach(async () => {
    caseNumber += 1;
    chatFolder = `pj-test-${caseNumber}`;
    await resetMockWorkspace({
      [path.join(MOCK_WORKSPACE_DIRS.chats, chatFolder)]: {},
      [path.join(MOCK_WORKSPACE_DIRS.work, chatFolder)]: {
        "image.png": await fs.readFile(
          path.resolve(import.meta.dirname, "../../fixtures/assets/image.png"),
        ),
        "test.txt": "Hello, world!",
      },
    });
  });

  it("runs a step per tool call until the model replies with text alone", async () => {
    const session = await createAndRunTestMachine({
      chunkSets: [readFileChunks, writeFileChunks, finishChunks],
    });
    expect(sessionToShorthand(session)).toMatchInlineSnapshot(
      `
      "<session title="Test session" count="6">
        <user>
          <text>Hello, I need help with something.</text>
        </user>
        <assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">
          <step-start step="1" />
          <tool tool="read_file" state="output-available" callId="test-call-1">
            <input>
              {
                "filePath": "test.txt"
              }
            </input>
            <output>
              {
                "content": "Hello, world!",
                "displayedLines": 1,
                "filePath": "./test.txt",
                "hasMoreLines": false,
                "offset": 1,
                "state": "exists",
                "totalLines": 1,
                "truncatedByBytes": false
              }
            </output>
          </tool>
        </assistant>
        <session-context instrument realRole="system" />
        <session-context instrument realRole="user" />
        <assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">
          <step-start step="2" />
          <tool tool="write_file" state="output-available" callId="test-call-2">
            <input>
              {
                "filePath": "test.txt",
                "content": "console.log('Hello, world!');"
              }
            </input>
            <output>
              {
                "content": "console.log('Hello, world!');",
                "filePath": "./test.txt",
                "isNewFile": false
              }
            </output>
          </tool>
        </assistant>
        <assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">
          <step-start step="3" />
          <text state="done">I'm done.</text>
        </assistant>
      </session>"
    `,
    );
  });

  it("keeps two sessions running at once to their own messages", async () => {
    const secondSessionId = StoreId.newSessionId();
    const first = await createActorAndTask({
      chunkSets: [replying("First reply")],
      providerConfigId: "mock-provider-config-1",
    });
    const second = await createActorAndTask({
      chunkSets: [replying("Second reply")],
      providerConfigId: "mock-provider-config-2",
      queuedMessages: [userMessage("Second question", secondSessionId)],
      sessionId: secondSessionId,
    });
    const sessions = await Promise.all([
      runTestMachine(first),
      runTestMachine(second),
    ]);
    expect(sessions.map(outline)).toMatchInlineSnapshot(`
      [
        [
          "<user>",
          "<text>Hello, I need help with something.</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<text state="done">First reply</text>",
        ],
        [
          "<user>",
          "<text>Second question</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<text state="done">Second reply</text>",
        ],
      ]
    `);
  });

  it("gives a reply naming a file that is not there one step to correct it, and no more", async () => {
    answersAsChat();
    const dead = "Made it.\n\n```files\nsquares.csv\n```";
    const prompts: string[] = [];
    const replies = [dead, dead];
    const aiSDKModel = new MockLanguageModelV4({
      doStream: (options) => {
        prompts.push(JSON.stringify(options.prompt.at(-1)));
        const text = replies.shift();
        if (text === undefined) {
          throw new Error("No chunks left");
        }
        return Promise.resolve({
          rawCall: { rawPrompt: null, rawSettings: {} },
          stream: simulateReadableStream({
            chunks: [...replying(text), streamFinishChunk],
          }),
        });
      },
    });

    const session = await runTestMachine(
      await createActorAndTask({ aiSDKModel }),
    );

    expect(
      session
        ._unsafeUnwrap()
        .messages.filter((message) => message.role === "assistant").length,
    ).toBe(2);
    expect(prompts.map((prompt) => prompt.includes("open nothing"))).toEqual([
      false,
      true,
    ]);
  });

  it("says on the record change feed when its agent moves, as well as what it writes", async () => {
    const result = await createActorAndTask({ chunkSets: [finishChunks] });
    const kinds = new Set<string>();
    const stop = publisher.subscribe("record.changed", (change) => {
      if (change.id === result.chatId) {
        kinds.add(change.kind);
      }
    });
    await runTestMachine(result);
    stop();
    // Its messages, its agent, and its begin and end.
    expect([...kinds].toSorted()).toEqual(["agent", "messages", "session"]);
  });

  it("writes that a turn began before its first request, and that it ended before its session is done", async () => {
    const result = await createActorAndTask({
      aiSDKModel: new MockLanguageModelV4({
        doStream: async () => {
          atRequest = await turns();
          return {
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: simulateReadableStream({ chunks: [...finishChunks] }),
          };
        },
      }),
    });
    const turns = async (): Promise<string[]> =>
      (await ChatReads.turns(result))
        ._unsafeUnwrap()
        .map(({ ended, message, standing }) =>
          [message, standing, ended?.how].join(" ").trim(),
        );
    let atRequest: string[] = [];
    let atDone: ReturnType<typeof writtenEnds> | undefined;
    const unsubscribe = publisher.subscribe("session.done", (payload) => {
      if (payload.id === result.chatId) {
        atDone ??= writtenEnds(result.chatId);
      }
    });

    await runTestMachine(result);
    unsubscribe();

    expect(atRequest).toEqual([`${defaultQueuedMessage.id} atWork`]);
    expect(await atDone).toEqual(["finished"]);
    expect(await turns()).toEqual([`${defaultQueuedMessage.id} over finished`]);
  });

  it("writes that a turn finished though its message's id sorts after its reply's, as one a computer with a clock ahead wrote does", async () => {
    const id = StoreId.MessageSchema.parse(`msg_${"7".padEnd(26, "Z")}`);
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
      queuedMessages: [userMessage("What do ferns need?", undefined, id)],
    });
    await runTestMachine(result);
    expect(await writtenEnds(result.chatId)).toEqual(["finished"]);
  });

  it("writes that a turn finished though a second message was stored as it began", async () => {
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
      queuedMessages: [],
    });
    const [first, second] = ["One", "And two"].map((text) => {
      const message = userMessage(text);
      return {
        ...message,
        metadata: { ...message.metadata, createdAt: getCurrentDate() },
      };
    });
    if (!first || !second) throw new Error("No messages");
    for (const message of [first, second]) {
      await ChatWrites.saveMessageWithParts(message, result.chatId);
    }
    const send = (value: SessionMessage.UserWithParts) => {
      result.actor.send({
        model: createMockAIGatewayModel(),
        saved: true,
        type: "addMessage",
        value,
      });
    };
    result.actor.start();
    send(first);
    await waitFor(result.actor, (state) =>
      state.matches("SavingMessageAndSpawningAgent"),
    );
    send(second);
    await runTestMachine(result);

    expect(await writtenEnds(result.chatId)).toEqual(["finished"]);
    const turns = await ChatReads.turns(result);
    expect(turns._unsafeUnwrap().map(({ standing }) => standing)).toEqual([
      "over",
    ]);
  });

  it("writes that a turn whose requests all fail ended so", async () => {
    const result = await createActorAndTask({
      baseLLMRetryDelayMs: 0,
      chunkSets: [],
    });
    await runTestMachine(result);
    expect(await writtenEnds(result.chatId)).toEqual(["failed"]);
  });

  it("writes no reply when stopped as its agent starts", async () => {
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
    });
    result.actor.start();
    await waitFor(result.actor, (state) => state.matches({ Agent: "Running" }));
    result.actor.send({ type: "stop" });
    await waitFor(result.actor, (state) => state.status === "done");

    const session = await runTestMachine(result);
    expect(sessionToShorthand(session)).toMatchInlineSnapshot(`
        "<session title="Test session" count="1">
          <user>
            <text>Hello, I need help with something.</text>
          </user>
        </session>"
      `);
    expect(await writtenEnds(result.chatId)).toEqual(["stopped"]);
  });

  it("keeps a message stopped before its turn starts unanswered, and says whose stop it was", async () => {
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
    });
    const done: unknown[] = [];
    const unsubscribe = publisher.subscribe("session.done", (payload) => {
      done.push(payload);
    });
    result.actor.start();
    expect(result.actor.getSnapshot().matches("FindingSession")).toBe(true);
    result.actor.send({
      notice: { by: "person", wakesChat: false },
      type: "stop",
    });

    const session = await runTestMachine(result);
    unsubscribe();
    expect(sessionToShorthand(session)).toMatchInlineSnapshot(`
      "<session title="Test session" count="1">
        <user>
          <text>Hello, I need help with something.</text>
        </user>
      </session>"
    `);
    expect(done).toEqual([
      {
        id: result.chatId,
        notice: { by: "person", wakesChat: false },
        sessionId: result.sessionId,
      },
    ]);
  });

  it("keeps the user's stop when the chat's own stop lands after it", async () => {
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
    });
    const done: unknown[] = [];
    const unsubscribe = publisher.subscribe("session.done", (payload) => {
      done.push(payload);
    });
    result.actor.start();
    result.actor.send({
      notice: { by: "person", wakesChat: true },
      type: "stop",
    });
    result.actor.send({
      notice: { by: "agent", wakesChat: false },
      type: "stop",
    });

    await runTestMachine(result);
    unsubscribe();
    expect(done).toEqual([
      {
        id: result.chatId,
        notice: { by: "person", wakesChat: true },
        sessionId: result.sessionId,
      },
    ]);
  });

  /** The one agent, finishing its turn with `onFinish` in place of its own. */
  function agentFinishingWith(onFinish: () => Promise<void>) {
    return setupAgent({
      agentTools: pick(TOOLS, ["ReadFile"]),
      name: "instrument",
    }).create(() => ({
      getMessages: instrumentAgent.getMessages,
      onFinish,
      onJoin: instrumentAgent.onJoin,
      onStart: instrumentAgent.onStart,
      shouldContinue: instrumentAgent.shouldContinue,
      systemPrompt: instrumentAgent.systemPrompt,
    }));
  }

  // A quit stops every session still alive, a stopped one winding down
  // included, and a stop that lands while the turn finishes must not run
  // the finish again: it consumes the turn's skill changes as it reads them.
  it("finishes a stopped turn once when the app's quit stops it again", async () => {
    const stream = createManualModelStream();
    let finishes = 0;
    let releaseFinish!: () => void;
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve;
    });
    const result = await createActorAndTask({
      agent: agentFinishingWith(async () => {
        finishes++;
        await finishGate;
      }),
      aiSDKModel: new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: stream.stream,
          }),
      }),
    });
    const done: unknown[] = [];
    const unsubscribe = publisher.subscribe("session.done", (payload) => {
      done.push(payload);
    });
    result.actor.start();
    await waitFor(result.actor, (state) => state.matches({ Agent: "Running" }));
    const agentRef = result.actor.getSnapshot().context.agentRef;
    if (!agentRef) {
      throw new Error("Expected agent ref");
    }
    await waitFor(agentRef, (state) => state.matches("LLMStreaming"));

    result.actor.send({
      notice: { by: "person", wakesChat: false },
      type: "stop",
    });
    await vi.waitFor(() => {
      expect(finishes).toBe(1);
    });
    result.actor.send({
      notice: { by: "app", wakesChat: false },
      reason: "quit",
      type: "stop",
    });
    releaseFinish();
    await waitFor(result.actor, (state) => state.status === "done");
    unsubscribe();

    expect(finishes).toBe(1);
    expect(done).toEqual([
      {
        id: result.chatId,
        notice: { by: "person", wakesChat: false },
        sessionId: result.sessionId,
      },
    ]);
  });

  // The failsafe bounds the whole stop from the moment it was asked for; a
  // second stop pushing it out would let a turn that never winds down hold
  // the session for as long as stops keep arriving.
  it("keeps the stop failsafe's deadline when the chat's stop follows the user's", async () => {
    const clock = new SimulatedClock();
    const result = await createActorAndTask({
      actorOptions: { clock },
      agent: agentFinishingWith(() => new Promise<void>(noop)),
      chunkSets: [finishChunks],
    });
    result.actor.start();
    await waitFor(result.actor, (state) => state.matches({ Agent: "Running" }));
    const agentRef = result.actor.getSnapshot().context.agentRef;
    if (!agentRef) {
      throw new Error("Expected agent ref");
    }
    await waitFor(agentRef, (state) => state.matches("Finishing"));

    result.actor.send({
      notice: { by: "person", wakesChat: false },
      type: "stop",
    });
    clock.increment(STOP_FAILSAFE_MS - 100);
    result.actor.send({
      notice: { by: "agent", wakesChat: false },
      reason: "chat",
      type: "stop",
    });
    clock.increment(100);

    await waitFor(result.actor, (state) => state.status === "done", {
      timeout: 1000,
    });
    expect(agentRef.getSnapshot().status).toBe("stopped");
    expect(await writtenEnds(result.chatId)).toEqual(["stopped"]);
  });

  // A turn stopped outright leaves nothing of the agent to write what its
  // request was holding, so the session writes it before it says it is done.
  it("writes what a force-stopped turn held as cut off before the session ends", async () => {
    const clock = new SimulatedClock();
    const stream = createManualModelStream();
    const result = await createActorAndTask({
      actorOptions: { clock },
      agent: agentFinishingWith(() => new Promise<void>(noop)),
      aiSDKModel: new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: stream.stream,
          }),
      }),
    });
    // A save that ignores the abort, holding the request past its backstop
    // with its reply still arriving.
    let stuck = false;
    const savePart = ChatWrites.savePart;
    vi.spyOn(ChatWrites, "savePart").mockImplementation((part, chatId) => {
      if (part.type === "text" && part.text.endsWith("held up")) {
        stuck = true;
        return ResultAsync.fromSafePromise(new Promise<void>(noop)).andThen(
          () => savePart(part, chatId),
        );
      }
      return savePart(part, chatId);
    });
    async function replyParts() {
      const transcript = await ChatReads.transcript({
        chatId: result.chatId,
        sessionId: result.sessionId,
      });
      return transcript
        ._unsafeUnwrap()
        .flatMap((message) =>
          message.role === "assistant" ? message.parts : [],
        )
        .flatMap((part): object[] => {
          if (part.type === "text") {
            return [pick(part, ["state", "text"])];
          }
          if (part.type === "tool-read_file") {
            return [
              {
                errorText:
                  part.state === "output-error" ? part.errorText : undefined,
                state: part.state,
              },
            ];
          }
          return [];
        });
    }
    let partsAtDone: ReturnType<typeof replyParts> | undefined;
    const unsubscribe = publisher.subscribe("session.done", () => {
      partsAtDone ??= replyParts();
    });

    result.actor.start();
    stream.push({ id: "1", type: "text-start" });
    stream.push({ delta: "Reading it", id: "1", type: "text-delta" });
    stream.push({
      id: "call-1",
      toolName: "read_file",
      type: "tool-input-start",
    });
    stream.push({ delta: ", held up", id: "1", type: "text-delta" });
    await vi.waitFor(() => {
      expect(stuck).toBe(true);
    });

    result.actor.send({
      notice: { by: "person", wakesChat: false },
      type: "stop",
    });
    clock.increment(STOP_FAILSAFE_MS);
    await waitFor(result.actor, (state) => state.status === "done");
    unsubscribe();

    expect(await partsAtDone).toMatchInlineSnapshot(`
      [
        {
          "state": "done",
          "text": "Reading it, held up",
        },
        {
          "errorText": "This action was cut off before it could run.",
          "state": "output-error",
        },
      ]
    `);
  });

  it("ends the turn on a chat's choose and leaves the question open", async () => {
    answersAsChat();
    const result = await createActorAndTask({
      agent: setupAgent({
        agentTools: pick(TOOLS, ["Choose"]),
        name: "instrument",
      }).create(() => ({
        getMessages: instrumentAgent.getMessages,
        onFinish: instrumentAgent.onFinish,
        onJoin: instrumentAgent.onJoin,
        onStart: instrumentAgent.onStart,
        shouldContinue: instrumentAgent.shouldContinue,
        systemPrompt: instrumentAgent.systemPrompt,
      })),
      // No step follows the call: the answer's wake is the next word.
      chunkSets: [chooseChunks],
    });

    const session = await runTestMachine(result);
    expect(outline(session)).toMatchInlineSnapshot(`
      [
        "<user>",
        "<text>Hello, I need help with something.</text>",
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="1" />",
        "<tool tool="choose" state="output-available" callId="test-call-choose">",
      ]
    `);
    // The open question is read from the chat's own session.
    vi.spyOn(recordFolders, "sessionOfChat").mockReturnValue(result.sessionId);
    expect(
      (await openAsks(ChatIdSchema.parse(chatFolder))).map((ask) =>
        ask.kind === "question" ? ask.question : ask.kind,
      ),
    ).toEqual(["What would you like to do next?"]);
    expect(await writtenEnds(result.chatId)).toEqual(["card"]);
  });

  /** Why each reply a session's turn cut off was cut off, oldest first. */
  function abortReasons(
    session: Awaited<ReturnType<typeof ChatReads.sessionWithMessages>>,
  ) {
    return session
      ._unsafeUnwrap()
      .messages.flatMap((message) =>
        message.role === "assistant" &&
        message.metadata.error?.kind === "aborted"
          ? [message.metadata.error.reason]
          : [],
      );
  }

  it("says a reply the user stopped was cut off by their stop", async () => {
    const result = await createActorAndTask({
      chunkSets: [finishChunks],
      initialChunkDelaysMs: [5000],
    });
    result.actor.start();
    // The reply is stored as its request goes out, before any of it arrives.
    await vi.waitFor(async () => {
      const session = await ChatReads.sessionWithMessages({
        chatId: result.chatId,
        sessionId: result.sessionId,
      });
      expect(
        session
          ._unsafeUnwrap()
          .messages.some((message) => message.role === "assistant"),
      ).toBe(true);
    });
    result.actor.send({ type: "stop" });
    await waitFor(result.actor, (state) => state.status === "done");

    await vi.waitFor(async () => {
      expect(
        abortReasons(
          await ChatReads.sessionWithMessages({
            chatId: result.chatId,
            sessionId: result.sessionId,
          }),
        ),
      ).toEqual(["manual"]);
    });
  });

  // Whatever reads a chat when its turn ends (an export, another chat) reads
  // the records on disk, so the words a stopped reply had reached have to be
  // written by then. Read once this session is done, not on the first
  // `session.done` the process publishes, which any session can send.
  it("writes a stopped reply's words before its turn ends", async () => {
    const stream = createManualModelStream();
    const result = await createActorAndTask({
      aiSDKModel: new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: stream.stream,
          }),
      }),
    });
    // The records as they are on disk, read afresh each time.
    const transcript = async () =>
      JSON.stringify(
        (
          await foldChatInFolder(
            path.join(MOCK_WORKSPACE_DIRS.chats, result.chatId),
          )
        ).sessions,
      );
    result.actor.start();
    stream.push({ id: "1", type: "text-start" });
    stream.push({ delta: "Half of the answer", id: "1", type: "text-delta" });
    // Held by the turn, which every read sees and nothing has written yet.
    // The reply's own words: the user's message and the session's context
    // are text too, and are there before the request has read a chunk.
    await vi.waitFor(async () => {
      const messages = await ChatReads.transcript({
        chatId: result.chatId,
        sessionId: result.sessionId,
      });
      expect(
        messages
          ._unsafeUnwrap()
          .filter((message) => message.role === "assistant")
          .flatMap((message) => message.parts)
          .some(
            (part) =>
              part.type === "text" && part.text.includes("Half of the answer"),
          ),
      ).toBe(true);
    });

    result.actor.send({ type: "stop" });
    await waitFor(result.actor, (state) => state.status === "done");

    const atDone = await transcript();
    if (!atDone.includes("Half of the answer")) {
      // Which of two causes: the words landing after the turn ended, or
      // never landing at all.
      const landedLater = await vi
        .waitFor(async () => {
          expect(await transcript()).toContain("Half of the answer");
        })
        .then(
          () => true,
          () => false,
        );
      expect.fail(
        landedLater
          ? "The stopped reply's words reached the disk only after its session was done."
          : `The stopped reply's words never reached the disk:\n${atDone}`,
      );
    }
  });

  it("writes the words a chat was in the middle of as the app quits", async () => {
    answersAsChat();
    const stream = createManualModelStream();
    const result = await createActorAndTask({
      aiSDKModel: new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: stream.stream,
          }),
      }),
    });
    result.actor.start();
    stream.push({ id: "1", type: "text-start" });
    stream.push({ delta: "Half of the answer", id: "1", type: "text-delta" });
    await vi.waitFor(async () => {
      const messages = await ChatReads.transcript({
        chatId: result.chatId,
        sessionId: result.sessionId,
      });
      expect(JSON.stringify(messages._unsafeUnwrap())).toContain(
        "Half of the answer",
      );
    });

    await stopAgentsForQuit(
      recordingWorkspace({
        state: {
          sessionRefsByChatId: new Map([[result.chatId, [result.actor]]]),
        },
      }),
    ); // the quit reads only its sessions

    expect(result.actor.getSnapshot().status).toBe("done");
    const { sessions } = await foldChatInFolder(
      path.join(MOCK_WORKSPACE_DIRS.chats, result.chatId),
    );
    const reply = sessions
      .flatMap((session) => session.messages)
      .findLast((message) => message.role === "assistant");
    expect(reply).toMatchObject({
      metadata: { error: { appClosed: true, kind: "aborted", reason: "quit" } },
    });
    expect(
      reply?.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    ).toEqual(["Half of the answer"]);
    expect(await writtenEnds(result.chatId)).toEqual(["stopped"]);
  });

  it("retries a request that times out, each attempt cut off for the timeout", async () => {
    const clock = new SimulatedClock();
    const chunkTimeoutMs = 200;
    let asked = 0;
    const result = await createActorAndTask({
      actorOptions: { clock },
      aiSDKModel: new MockLanguageModelV4({
        doStream: () => {
          asked += 1;
          const chunks = asked === 3 ? readFileChunks : finishChunks;
          return Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream:
              asked <= 2
                ? createManualModelStream().stream
                : simulateReadableStream<Part>({
                    chunks: [...chunks, streamFinishChunk],
                  }),
          });
        },
      }),
      baseLLMRetryDelayMs: 0,
      llmRequestChunkTimeoutMs: chunkTimeoutMs,
    });
    result.actor.start();
    for (const attempt of [1, 2]) {
      await vi.waitFor(() => {
        // Lets the retry's delay of nothing pass.
        clock.increment(0);
        expect(asked).toBe(attempt);
      });
      clock.increment(chunkTimeoutMs);
    }
    await vi.waitFor(() => {
      clock.increment(0);
      expect(asked).toBeGreaterThanOrEqual(3);
    });
    const session = await runTestMachine(result);
    // Cut off by its request timing out, which nobody asked for.
    expect(abortReasons(session)).toEqual(["timeout", "timeout"]);

    expect(outline(session)).toMatchInlineSnapshot(`
      [
        "<user>",
        "<text>Hello, I need help with something.</text>",
        "<assistant finishReason="aborted" model="mock-model-id" provider="instrument" errorKind="aborted" errorMessage="Aborted">",
        "<step-start step="1" />",
        "<assistant finishReason="aborted" model="mock-model-id" provider="instrument" errorKind="aborted" errorMessage="Aborted">",
        "<step-start step="1" />",
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="1" />",
        "<tool tool="read_file" state="output-available" callId="test-call-1">",
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="2" />",
        "<text state="done">I'm done.</text>",
      ]
    `);
  });

  it("starts a request's allowed silence once it leaves the app's own line", async () => {
    const clock = new SimulatedClock();
    const chunkTimeoutMs = 100;
    let asked = 0;
    const result = await createActorAndTask({
      actorOptions: { clock },
      aiSDKModel: new MockLanguageModelV4({
        doStream: () => {
          asked += 1;
          return Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: createManualModelStream().stream,
          });
        },
      }),
      llmRequestChunkTimeoutMs: chunkTimeoutMs,
    });
    const leaveLine = joinHostedLine(result.sessionId);
    result.actor.start();
    await vi.waitFor(() => {
      expect(asked).toBe(1);
    });
    const agentRef = result.actor.getSnapshot().context.agentRef;
    if (!agentRef) {
      throw new Error("Expected agent ref");
    }
    const isStreaming = () =>
      agentRef.getSnapshot().matches({ LLMStreaming: "Streaming" });

    clock.increment(chunkTimeoutMs);
    clock.increment(chunkTimeoutMs - 1);
    expect(isStreaming()).toBe(true);

    leaveLine();
    clock.increment(chunkTimeoutMs - 1);
    expect(isStreaming()).toBe(true);
    clock.increment(1);
    expect(isStreaming()).toBe(false);

    result.actor.send({ type: "stop" });
    clock.increment(REQUEST_ABORT_BACKSTOP_MS);
    await waitFor(result.actor, (state) => state.status === "done");
  });

  // A request held up past its backstop is left behind still running, and the
  // retry streams beside it. What the late one writes on its way out is its
  // own reply's, never the retry's.
  it("leaves the retry's reply arriving when the attempt before it returns late", async () => {
    const clock = new SimulatedClock();
    const chunkTimeoutMs = 100;
    const retryDelayMs = 10;
    const attempts: ReturnType<typeof createManualModelStream>[] = [];
    const result = await createActorAndTask({
      actorOptions: { clock },
      aiSDKModel: new MockLanguageModelV4({
        doStream: () => {
          const attempt = createManualModelStream();
          attempts.push(attempt);
          return Promise.resolve({
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: attempt.stream,
          });
        },
      }),
      baseLLMRetryDelayMs: retryDelayMs,
      llmRequestChunkTimeoutMs: chunkTimeoutMs,
    });

    // A save that ignores the abort, the way a write behind a slow disk does,
    // holding the first request past its backstop.
    let stuck = false;
    let unstick!: () => void;
    const unstuck = new Promise<void>((resolve) => {
      unstick = resolve;
    });
    const savePart = ChatWrites.savePart;
    vi.spyOn(ChatWrites, "savePart").mockImplementation((part, chatId) => {
      if (part.type === "text" && part.text.endsWith("held up")) {
        stuck = true;
        return ResultAsync.fromSafePromise(unstuck).andThen(() =>
          savePart(part, chatId),
        );
      }
      return savePart(part, chatId);
    });

    async function textParts() {
      const transcript = await ChatReads.transcript({
        chatId: result.chatId,
        sessionId: result.sessionId,
      });
      return transcript
        ._unsafeUnwrap()
        .flatMap((message) =>
          message.role === "assistant" ? message.parts : [],
        )
        .flatMap((part) =>
          part.type === "text" ? [pick(part, ["state", "text"])] : [],
        );
    }

    result.actor.start();
    await vi.waitFor(() => {
      expect(attempts).toHaveLength(1);
    });
    const agentRef = result.actor.getSnapshot().context.agentRef;
    if (!agentRef) {
      throw new Error("Expected agent ref");
    }
    const [first] = attempts;
    first?.push({ id: "1", type: "text-start" });
    first?.push({ delta: "First attempt, ", id: "1", type: "text-delta" });
    first?.push({ delta: "held up", id: "1", type: "text-delta" });
    await vi.waitFor(() => {
      expect(stuck).toBe(true);
    });

    clock.increment(chunkTimeoutMs);
    expect(agentRef.getSnapshot().matches({ LLMStreaming: "Aborting" })).toBe(
      true,
    );
    clock.increment(REQUEST_ABORT_BACKSTOP_MS);
    await waitFor(agentRef, (state) => state.matches("RetryingWithDelay"));
    clock.increment(retryDelayMs);
    await vi.waitFor(() => {
      expect(attempts).toHaveLength(2);
    });
    const second = attempts[1];
    second?.push({ id: "2", type: "text-start" });
    second?.push({ delta: "Second attempt", id: "2", type: "text-delta" });
    await vi.waitFor(async () => {
      expect(await textParts()).toContainEqual({
        state: "streaming",
        text: "Second attempt",
      });
    });

    // The first request returns, writing its own reply as it was cut off.
    unstick();
    await vi.waitFor(async () => {
      expect(await textParts()).toContainEqual({
        state: "done",
        text: "First attempt, held up",
      });
    });
    expect(await textParts()).toEqual([
      { state: "done", text: "First attempt, held up" },
      { state: "streaming", text: "Second attempt" },
    ]);

    second?.push({ delta: " finished.", id: "2", type: "text-delta" });
    second?.push({ id: "2", type: "text-end" });
    second?.push(streamFinishChunk);
    second?.close();
    await waitFor(result.actor, (state) => state.status === "done");
    expect(await textParts()).toEqual([
      { state: "done", text: "First attempt, held up" },
      { state: "done", text: "Second attempt finished." },
    ]);
  });

  // Every step waits on something the machine did rather than on elapsed time,
  // so the long test timeout only bounds a genuine hang.
  it("keeps a request streaming for as long as its chunks keep arriving", async () => {
    const chunkTimeoutMs = 100;
    const retryDelayMs = 10;
    // Both the chunk deadline and the retry backoff run on a clock only this
    // test advances, and chunks are fed in by hand, so how long the machine
    // really takes to stream and store one cannot decide whether a request
    // times out.
    const clock = new SimulatedClock();

    const attempts: ReturnType<typeof createManualModelStream>[] = [];
    let chunksReceived = 0;
    let onProgress: (() => void) | undefined;

    const aiSDKModel = new MockLanguageModelV4({
      doStream: () => {
        const attempt = createManualModelStream();
        attempts.push(attempt);
        onProgress?.();
        return Promise.resolve({
          rawCall: { rawPrompt: null, rawSettings: {} },
          stream: attempt.stream,
        });
      },
    });

    const result = await createActorAndTask({
      actorOptions: {
        clock,
        inspect: (event) => {
          if (
            event.type === "@xstate.event" &&
            event.event.type === "llmRequest.chunkReceived"
          ) {
            chunksReceived++;
            onProgress?.();
          }
        },
      },
      aiSDKModel,
      baseLLMRetryDelayMs: retryDelayMs,
      llmRequestChunkTimeoutMs: chunkTimeoutMs,
    });

    // The two signals the test waits on: the model was asked for another
    // stream, and the agent took in another chunk, which is what resets its
    // deadline.
    async function waitForProgress(until: () => boolean) {
      while (!until()) {
        await new Promise<void>((resolve) => {
          onProgress = resolve;
        });
      }
    }

    async function waitForAttempt(index: number) {
      await waitForProgress(() => attempts.length > index);
      const attempt = attempts[index];
      if (!attempt) {
        throw new Error(`Expected attempt ${index}`);
      }
      return attempt;
    }

    result.actor.start();

    // First attempt: one chunk and then silence, so the deadline expires and
    // the agent retries. The clock waits for the turn to be holding the
    // streamed tool call, since the aborted message is expected to carry it.
    const stalled = await waitForAttempt(0);
    const agentRef = result.actor.getSnapshot().context.agentRef;
    if (!agentRef) {
      throw new Error("Expected agent ref");
    }

    stalled.push(readFileChunks[0]);
    await vi.waitFor(
      async () => {
        // The transcript, since a call still arriving is the turn's own
        // memory rather than anything the session's messages hold.
        const transcript = await ChatReads.transcript({
          chatId: result.chatId,
          sessionId: result.sessionId,
        });
        expect(
          transcript._unsafeUnwrap().flatMap((message) => message.parts),
        ).toContainEqual(expect.objectContaining({ state: "input-streaming" }));
      },
      { interval: 5, timeout: 10_000 },
    );
    clock.increment(chunkTimeoutMs);
    // The timed-out request returns before the retry waits out its backoff.
    await waitFor(agentRef, (state) => state.matches("RetryingWithDelay"));
    clock.increment(retryDelayMs);

    // Second attempt: each chunk lands a tick before the deadline and pushes it
    // back out, so the request outlives three timeout windows.
    const retried = await waitForAttempt(1);
    for (const chunk of [...readFileChunks, streamFinishChunk]) {
      clock.increment(chunkTimeoutMs - 1);
      // The deadline is younger than the clock jump, either because the
      // request just started or because the previous pass's chunk reset it, so
      // the agent is still streaming rather than waiting to retry.
      expect(agentRef.getSnapshot().matches("LLMStreaming")).toBe(true);
      const chunksBefore = chunksReceived;
      retried.push(chunk);
      await waitForProgress(() => chunksReceived > chunksBefore);
    }
    retried.close();

    // Third attempt ends the turn. The clock stands still from here, so nothing
    // downstream of the retry can time out.
    const finished = await waitForAttempt(2);
    for (const chunk of [...finishChunks, streamFinishChunk]) {
      finished.push(chunk);
    }
    finished.close();

    const session = await runTestMachine(result);
    expect(outline(session)).toMatchInlineSnapshot(`
      [
        "<user>",
        "<text>Hello, I need help with something.</text>",
        "<assistant finishReason="aborted" model="mock-model-id" provider="instrument" errorKind="aborted" errorMessage="Aborted">",
        "<step-start step="1" />",
        "<tool tool="read_file" state="output-error" callId="test-call-1">",
        "<error>This action was cut off before it could run.</error>",
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="1" />",
        "<tool tool="read_file" state="output-available" callId="test-call-1">",
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="2" />",
        "<text state="done">I'm done.</text>",
      ]
    `);
  }, 30_000);

  describe("with write file delay", () => {
    beforeEach(() => {
      vi.spyOn(TOOLS.WriteFile, "execute").mockImplementation(async () => {
        // Long enough for a case to act while the call is in flight.
        await new Promise((resolve) => setTimeout(resolve, 100));
        return ok({
          content: "console.log('Hello, world!');",
          filePath: "test.js" as RelativePath,
          isNewFile: false,
          modifiedAt: 1_234_567_890,
        });
      });
    });

    /** Starts the session and returns once its first step is running a call. */
    async function startTurn(chunkSets: Part[][]) {
      const result = await createActorAndTask({ chunkSets });
      result.actor.start();
      await waitFor(
        result.actor,
        (state) => state.context.agentRef !== undefined,
      );
      const agentRef = result.actor.getSnapshot().context.agentRef;
      if (!agentRef) {
        throw new Error("The agent never started");
      }
      await waitFor(agentRef, (state) => state.matches("ExecutingToolCalls"));
      return result;
    }

    it("writes the call in flight as stopped by the user", async () => {
      const result = await startTurn([
        readFileChunks,
        writeFileChunks,
        finishChunks,
      ]);
      result.actor.send({ type: "stop" });

      const session = await runTestMachine(result);
      expect(outline(session)).toMatchInlineSnapshot(`
        [
          "<user>",
          "<text>Hello, I need help with something.</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<tool tool="read_file" state="output-error" callId="test-call-1">",
          "<error>This action was stopped by you.</error>",
        ]
      `);
      expect(await writtenEnds(result.chatId)).toEqual(["stopped"]);
    });

    // What waits behind a turn the person stops is kept but not run: a
    // message or a wake note queued then would otherwise start the agent
    // again the moment it winds down. One sent after the Stop runs.
    it.each([{ after: false }, { after: true }])(
      "holds what was queued when the person stopped the turn, and runs what came after (sent after: $after)",
      async ({ after }) => {
        const result = await startTurn([
          readFileChunks,
          writeFileChunks,
          finishChunks,
        ]);
        const stop = () => {
          result.actor.send({
            notice: { by: "person", wakesChat: false },
            type: "stop",
          });
        };
        if (after) {
          stop();
        }
        result.actor.send({
          model: createMockAIGatewayModel(),
          type: "addMessage",
          value: userMessage("One more thing."),
        });
        if (!after) {
          stop();
        }

        const session = await runTestMachine(result);
        const shorthand = sessionToShorthand(session);
        expect(shorthand).toContain("<text>One more thing.</text>");
        // Answered only by a turn of its own after the stopped one.
        expect(shorthand.includes("I'm done.")).toBe(after);
      },
    );

    // A sender that asks to interrupt does not wait for the next step: the
    // step in flight stops, and the message runs as the next turn, on the
    // model it was sent with, so a task the chat messages after the user
    // switched models moves with the picker.
    it("stops the step in flight and runs the message next, on its own model, when it interrupts", async () => {
      const result = await startTurn([writeFileChunks, finishChunks]);
      result.actor.send({
        interrupt: true,
        model: createMockAIGatewayModel({ canonicalId: "switched-model-id" }),
        type: "addMessage",
        value: userMessage("Make it about a submarine captain instead."),
      });

      const session = await runTestMachine(result);
      expect(outline(session)).toMatchInlineSnapshot(`
        [
          "<user>",
          "<text>Hello, I need help with something.</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<tool tool="write_file" state="output-error" callId="test-call-2">",
          "<error>This action was interrupted by a newer message, and may not have finished.</error>",
          "<user>",
          "<text>Make it about a submarine captain instead.</text>",
          "<data-modelChange from="mock-model-id" to="switched-model-id" />",
          "<assistant finishReason="stop" tokens="13" model="switched-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<text state="done">I'm done.</text>",
        ]
      `);
      expect(await writtenEnds(result.chatId)).toEqual(["stopped", "finished"]);
    });

    // A message sent while the agent is inside a tool call is written into
    // the transcript at the next point between steps and seen by the request
    // that follows, and once heard it is not run again as a turn of its own.
    it.each([{ saved: false }, { saved: true }])(
      "hears a message that arrives mid-turn at the next step, once (saved: $saved)",
      async ({ saved }) => {
        const result = await startTurn([writeFileChunks, finishChunks]);
        const steer = userMessage("Make it about a submarine captain instead.");
        if (saved) {
          await ChatWrites.saveMessageWithParts(steer, result.chatId);
        }
        result.actor.send({
          model: createMockAIGatewayModel(),
          saved,
          type: "addMessage",
          value: steer,
        });

        const session = await runTestMachine(result);
        expect(outline(session)).toMatchInlineSnapshot(`
          [
            "<user>",
            "<text>Hello, I need help with something.</text>",
            "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
            "<step-start step="1" />",
            "<tool tool="write_file" state="output-available" callId="test-call-2">",
            "<user>",
            "<text>Make it about a submarine captain instead.</text>",
            "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
            "<step-start step="2" />",
            "<text state="done">I'm done.</text>",
          ]
        `);
      },
    );

    // Stop and send on a queued message: the step it waits on stops, and it
    // runs next. Pressed again once the agent has it, it stops nothing.
    it("stops the step a queued message waits on and answers it next", async () => {
      const result = await startTurn([writeFileChunks, finishChunks]);
      const steer = userMessage("Make it about a submarine captain instead.");
      result.actor.send({
        model: createMockAIGatewayModel(),
        type: "addMessage",
        value: steer,
      });
      const press = () =>
        stopAndSendQueued({
          chatId: result.chatId,
          messageId: steer.id,
          workspace: recordingWorkspace({
            state: {
              sessionRefsByChatId: new Map([[result.chatId, [result.actor]]]),
            },
          }),
        });
      expect(press()).toBe(true);

      const shorthand = sessionToShorthand(await runTestMachine(result));
      expect(shorthand).toContain("interrupted by a newer message");
      expect(shorthand.indexOf("submarine captain")).toBeLessThan(
        shorthand.indexOf("I'm done."),
      );
      expect(await writtenEnds(result.chatId)).toEqual(["stopped", "finished"]);
      expect(press()).toBe(false);
    });

    // Another chat's message runs as a turn of its own, whose request reads
    // the message waiting behind it from the store and answers both.
    it("answers a message queued behind another chat's once after stop and send", async () => {
      const result = await startTurn([
        writeFileChunks,
        finishChunks,
        replying("Done a second time."),
      ]);
      const sent = userMessage("");
      const fromChat: SessionMessage.UserWithParts = {
        ...sent,
        parts: sent.parts.map(({ metadata }) => ({
          data: { kind: "message", text: "The figures are ready." },
          metadata,
          type: "data-fromChat",
        })),
      };
      const typed = userMessage("Make it about a submarine captain instead.");
      for (const value of [fromChat, typed]) {
        await ChatWrites.saveMessageWithParts(value, result.chatId);
        result.actor.send({
          model: createMockAIGatewayModel(),
          saved: true,
          type: "addMessage",
          value,
        });
      }
      result.actor.send({ reason: "superseded", type: "stop" });

      const shorthand = sessionToShorthand(await runTestMachine(result));
      expect(shorthand).not.toContain("Done a second time.");
      expect(shorthand.indexOf("I'm done.")).toBeGreaterThan(
        shorthand.indexOf("submarine captain"),
      );
    });

    // Undo Send: a message taken back before the next step is never heard,
    // and never runs as a turn of its own once this one ends.
    it("drops a message taken back before the next step from the turn and the queue", async () => {
      const result = await startTurn([writeFileChunks, finishChunks]);
      const steer = userMessage("Make it about a submarine captain instead.");
      result.actor.send({
        model: createMockAIGatewayModel(),
        type: "addMessage",
        value: steer,
      });
      result.actor.send({ messageId: steer.id, type: "withdraw" });
      expect(result.actor.getSnapshot().context.queuedMessages).toEqual([]);
      expect(
        result.actor.getSnapshot().context.agentRef?.getSnapshot().context
          .steeringMessages,
      ).toEqual([]);

      const shorthand = sessionToShorthand(await runTestMachine(result));
      expect(shorthand).not.toContain("submarine");
      expect(shorthand.match(/<session-context/g)).toHaveLength(2);
    });

    /** The drafts the app is told are the person's again, from now on. */
    function draftsGivenBack(): string[] {
      const givenBack: string[] = [];
      onTestFinished(
        onAgentNews((news) => {
          if (news.type === "messageTakenBack") {
            givenBack.push(news.draft);
          }
        }),
      );
      return givenBack;
    }

    /** A message sent to go once the turn ends, written into the chat as it goes. */
    function whenDoneSend(
      chatId: ChatId,
      text: string,
      fromDraft?: string,
    ): WhenDoneSend {
      return {
        createdAt: mockDate,
        ...(fromDraft === undefined ? {} : { fromDraft }),
        choice: null,
        id: text,
        model: createMockAIGatewayModel(),
        prompt: text,
        write: async ({ prompt, sentWith }) => {
          const made = userMessage(prompt);
          const message =
            sentWith === undefined
              ? made
              : { ...made, metadata: { ...made.metadata, sentWith } };
          await ChatWrites.saveMessageWithParts(message, chatId);
          return message;
        },
      };
    }

    // Send when done: the turn at work never reads it, and when it ends
    // every message that waited goes to the agent together, one turn
    // answering them all.
    it("keeps what waits for the turn to end out of it, and sends it all as the next turn", async () => {
      const result = await startTurn([
        writeFileChunks,
        finishChunks,
        finishChunks,
      ]);
      for (const text of ["Then summarize it", "And draft an email"]) {
        result.actor.send({
          send: whenDoneSend(result.chatId, text),
          type: "sendWhenDone",
        });
      }
      expect(
        result.actor.getSnapshot().context.whenDone.map(({ id }) => id),
      ).toEqual(["Then summarize it", "And draft an email"]);

      const session = await runTestMachine(result);
      expect(outline(session)).toMatchInlineSnapshot(`
        [
          "<user>",
          "<text>Hello, I need help with something.</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<tool tool="write_file" state="output-available" callId="test-call-2">",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="2" />",
          "<text state="done">I'm done.</text>",
          "<user>",
          "<text>Then summarize it</text>",
          "<user>",
          "<text>And draft an email</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<text state="done">I'm done.</text>",
        ]
      `);
      const [, first, second] = session
        .unwrapOr({ messages: [] })
        .messages.filter((message) => message.role === "user");
      expect(second?.metadata).toMatchObject({ sentWith: first?.id });
    });

    // Messages the agent never read when its turn ended go together too.
    it("answers the messages queued behind a turn with one turn", async () => {
      const session = await createAndRunTestMachine({
        chunkSets: [finishChunks, finishChunks],
        queuedMessages: [userMessage("One"), userMessage("And two")],
      });
      expect(
        outline(session).filter((line) => line.startsWith("<assistant")),
      ).toHaveLength(1);
    });

    it("lets what waits for the turn to end go unsent when the person stops it, giving back its draft", async () => {
      const result = await startTurn([
        writeFileChunks,
        finishChunks,
        finishChunks,
      ]);
      const givenBack = draftsGivenBack();
      result.actor.send({
        send: whenDoneSend(result.chatId, "Then summarize it", "draft-1"),
        type: "sendWhenDone",
      });
      result.actor.send({
        notice: { by: "person", wakesChat: false },
        type: "stop",
      });

      const shorthand = sessionToShorthand(await runTestMachine(result));
      expect(shorthand).not.toContain("summarize");
      expect(givenBack).toEqual(["draft-1"]);
    });

    it("gives back the drafts a failed write leaves unsent, and only those", async () => {
      const result = await startTurn([writeFileChunks, finishChunks]);
      const givenBack = draftsGivenBack();
      result.actor.send({
        send: whenDoneSend(result.chatId, "Then summarize it", "draft-1"),
        type: "sendWhenDone",
      });
      result.actor.send({
        send: {
          ...whenDoneSend(result.chatId, "And draft an email", "draft-2"),
          write: () => Promise.reject(new Error("disk full")),
        },
        type: "sendWhenDone",
      });
      result.actor.send({
        send: whenDoneSend(result.chatId, "Then file it", "draft-3"),
        type: "sendWhenDone",
      });

      await runTestMachine(result);
      expect(givenBack).toEqual(["draft-2", "draft-3"]);
    });

    describe("a message typed into a chat's working turn", () => {
      // Nothing in flight is cut: the call finishes, and the turn's next
      // step reads the message with a note that it arrived mid-turn. A typed
      // "stop" is a message like any other, which only the Stop button cuts
      // off.
      it.each([
        { saved: true, text: "b/c it's for the release notes" },
        { saved: false, text: "stop" },
      ])(
        "joins the turn at its next step, marked as sent mid-turn ($text)",
        async ({ saved, text }) => {
          answersAsChat();
          const result = await startTurn([writeFileChunks, finishChunks]);
          const message = userMessage(text);
          if (saved) {
            await ChatWrites.saveMessageWithParts(message, result.chatId);
          }
          result.actor.send({
            model: createMockAIGatewayModel(),
            saved,
            type: "addMessage",
            value: message,
          });

          const session = await runTestMachine(result);
          const shorthand = sessionToShorthand(session);
          expect(shorthand).not.toContain("interrupted by a newer message");
          expect(shorthand).toContain(
            "The user sent this while you were working on their last message.",
          );
          // One turn: the message is answered by the step after the call.
          expect(shorthand.match(/<session-context/g)).toHaveLength(2);
          expect(shorthand).toContain("I'm done.</text>");
        },
      );

      // Stored as it was sent, a message can be in the history the request is
      // built from, as one sent while a summary was written is. The reply
      // answers it, so it comes after it and is not asked for a second one.
      it("is answered once when the request being built reads it", async () => {
        answersAsChat();
        const result = await createActorAndTask({
          chunkSets: [finishChunks, replying("Done a second time.")],
        });
        const history = ChatReads.history.bind(ChatReads);
        let isSent = false;
        vi.spyOn(ChatReads, "history").mockImplementation((input) =>
          ResultAsync.fromSafePromise(
            (async () => {
              const agent = result.actor.getSnapshot().context.agentRef;
              if (!isSent && agent?.getSnapshot().matches("LLMStreaming")) {
                isSent = true;
                const message = userMessage("Buy the ground one");
                await ChatWrites.saveMessageWithParts(message, result.chatId);
                result.actor.send({
                  model: createMockAIGatewayModel(),
                  saved: true,
                  type: "addMessage",
                  value: message,
                });
              }
            })(),
          ).andThen(() => history(input)),
        );

        const shorthand = sessionToShorthand(await runTestMachine(result));
        expect(isSent).toBe(true);
        expect(shorthand).not.toContain("Done a second time.");
        expect(shorthand.indexOf("I'm done.")).toBeGreaterThan(
          shorthand.indexOf("Buy the ground one"),
        );
      });

      // The next request reads it from the store beside the first one, so
      // the reply answers both.
      it("is answered once when it arrives as the one before it joins the turn", async () => {
        answersAsChat();
        const result = await startTurn([
          writeFileChunks,
          finishChunks,
          replying("Done a second time."),
        ]);
        const send = async (message: SessionMessage.UserWithParts) => {
          await ChatWrites.saveMessageWithParts(message, result.chatId);
          result.actor.send({
            model: createMockAIGatewayModel(),
            saved: true,
            type: "addMessage",
            value: message,
          });
        };
        const first = userMessage("Make it about a submarine captain");
        await send(first);
        const save = ChatWrites.saveMessageWithParts.bind(ChatWrites);
        let isSent = false;
        vi.spyOn(ChatWrites, "saveMessageWithParts").mockImplementation(
          (message, chatId) =>
            ResultAsync.fromSafePromise(
              (async () => {
                if (!isSent && message.id === first.id) {
                  isSent = true;
                  await send(userMessage("Buy the ground one"));
                }
              })(),
            ).andThen(() => save(message, chatId)),
        );

        const shorthand = sessionToShorthand(await runTestMachine(result));
        expect(isSent).toBe(true);
        expect(shorthand).toContain("I'm done.");
        expect(shorthand).toContain("Buy the ground one");
        expect(shorthand).not.toContain("Done a second time.");
      });

      // The turn before has ended, so there is no reply for the message to
      // supersede.
      it("is answered when it is sent on another model as the next turn starts", async () => {
        answersAsChat();
        const result = await startTurn([
          writeFileChunks,
          finishChunks,
          replying("Answered the first."),
          replying("Answered the second."),
        ]);
        const agentRef = result.actor.getSnapshot().context.agentRef;
        const queued = userMessage("Make it about a submarine captain");
        const queue = agentRef?.subscribe((state) => {
          if (state.matches("Finishing")) {
            queue?.unsubscribe();
            result.actor.send({
              model: createMockAIGatewayModel(),
              type: "addMessage",
              value: queued,
            });
          }
        });
        let isSent = false;
        result.actor.subscribe((state) => {
          if (!isSent && state.matches("SavingMessageAndSpawningAgent")) {
            isSent = true;
            result.actor.send({
              model: createMockAIGatewayModel({
                canonicalId: "switched-model-id",
              }),
              type: "addMessage",
              value: userMessage("Buy the ground one"),
            });
          }
        });

        const shorthand = sessionToShorthand(await runTestMachine(result));
        expect(isSent).toBe(true);
        expect(shorthand).toContain("Buy the ground one");
        expect(shorthand).toContain("Answered the first.");
      });

      // Stop before the next step: the agent never read it, so it is stored
      // as sent, for Stop to take back, not as a message that joined the turn.
      it.each(["person", "agent"] as const)(
        "is held unread by the %s's stop before the next step",
        async (by) => {
          answersAsChat();
          const result = await startTurn([writeFileChunks, finishChunks]);
          result.actor.send({
            model: createMockAIGatewayModel(),
            type: "addMessage",
            value: userMessage("Make it about a submarine captain instead."),
          });
          result.actor.send({
            notice: { by, wakesChat: false },
            type: "stop",
          });

          const shorthand = sessionToShorthand(await runTestMachine(result));
          expect(shorthand).toContain("submarine captain");
          // Nor does a new turn start on it once the stopped one winds down.
          expect(shorthand).not.toContain("I'm done.");
          expect(shorthand).not.toContain(
            "The user sent this while you were working on their last message.",
          );
        },
      );

      // The person picked another model and then sent, so that model answers.
      it("stops the turn and runs the message on the model it was sent with", async () => {
        answersAsChat();
        const result = await startTurn([writeFileChunks, finishChunks]);
        result.actor.send({
          model: createMockAIGatewayModel({ canonicalId: "switched-model-id" }),
          type: "addMessage",
          value: userMessage("Make it about a submarine captain instead."),
        });

        const shorthand = sessionToShorthand(await runTestMachine(result));
        expect(shorthand).toContain("interrupted by a newer message");
        expect(shorthand).toContain(
          '<data-modelChange from="mock-model-id" to="switched-model-id" />',
        );
        expect(shorthand).toContain('model="switched-model-id"');
        expect(shorthand).not.toContain(
          "The user sent this while you were working on their last message.",
        );
      });

      // A message keeps the model, account and effort it was sent on. Picking
      // others is for the messages after it.
      describe("with one waiting for the turn to end on the model before", () => {
        const before = createMockAIGatewayModel();
        const switched = createMockAIGatewayModel({
          canonicalId: "switched-model-id",
        });
        const secondAccount = createMockAIGatewayModel({
          providerConfigId: "second-account",
        });
        const effortOn = (model: AIGatewayModel.Type, effort: string) => ({
          effort,
          model: model.canonicalId,
          provider: model.params.provider,
        });

        /** Starts a turn with one message waiting, sent at low effort. */
        async function startWithOneWaiting() {
          answersAsChat();
          createMockChatConfig(ChatIdSchema.parse(chatFolder), {
            aiSDKModel: new MockLanguageModelV4({
              doStream: () =>
                Promise.resolve({
                  stream: simulateReadableStream({
                    chunks: [...finishChunks, streamFinishChunk],
                  }),
                }),
            }),
            model: secondAccount,
          });
          vi.spyOn(recordFolders, "sessionOfChat").mockReturnValue(
            defaultSessionId,
          );
          const result = await startTurn([
            writeFileChunks,
            finishChunks,
            finishChunks,
            finishChunks,
          ]);
          const { actor, chatId, sessionId } = result;
          /** What each request from here on asks: model, connection, effort. */
          const requests: string[] = [];
          const { turnRequest } = turnRequests;
          vi.spyOn(turnRequests, "turnRequest").mockImplementation((input) => {
            requests.push(
              [
                input.model.canonicalId,
                input.model.params.providerConfigId,
                input.choice?.effort ?? "default",
              ].join(" "),
            );
            return turnRequest(input);
          });
          const choice = effortOn(before, "low");
          actor.send({
            send: {
              ...whenDoneSend(chatId, "Then summarize it"),
              choice,
              model: before,
              write: async ({ prompt }) => {
                const message = (
                  await newMessage({
                    chatId,
                    modelChoice: choice,
                    modelURI: before.uri,
                    prompt,
                    services: actor.getSnapshot().context.services,
                    sessionId,
                    waited: true,
                  })
                )._unsafeUnwrap();
                if (!("role" in message)) {
                  throw new Error("expected a message");
                }
                await ChatWrites.saveMessageWithParts(message, chatId);
                return message;
              },
            },
            type: "sendWhenDone",
          });
          return { ...result, requests };
        }

        it.each([
          {
            choice: effortOn(switched, "high"),
            model: switched,
            now: "switched-model-id mock-provider-config-id high",
            what: "another model",
          },
          {
            choice: effortOn(secondAccount, "high"),
            model: secondAccount,
            now: "mock-model-id second-account high",
            what: "another account",
          },
        ])(
          "answers one sent since on $what, then the one waiting on its own",
          async ({ choice, model, now }) => {
            const result = await startWithOneWaiting();
            result.actor.send({
              choice,
              model,
              type: "addMessage",
              value: userMessage("Make it about a submarine captain instead."),
            });
            const shorthand = sessionToShorthand(await runTestMachine(result));
            expect(shorthand).toContain("interrupted by a newer message");
            expect(shorthand.indexOf("submarine")).toBeLessThan(
              shorthand.indexOf("summarize"),
            );
            expect(result.requests).toEqual([
              now,
              "mock-model-id mock-provider-config-id low",
            ]);
          },
        );

        it("answers it on its own model, leaving one picked since as the chat's", async () => {
          const result = await startWithOneWaiting();
          const { chatId, sessionId } = result;
          const choice = effortOn(switched, "high");
          await pickSentModel({
            chatId,
            modelChoice: choice,
            models: NO_MODELS,
            modelURI: switched.uri,
            sessionId,
          });
          await runTestMachine(result);
          expect(result.requests).toEqual([
            "mock-model-id mock-provider-config-id default",
            "mock-model-id mock-provider-config-id low",
          ]);
          const saved = (
            await ChatReads.settings({ chatId, sessionId })
          )._unsafeUnwrap();
          expect(saved.model?.value).toBe(switched.uri);
          expect(saved.choice?.value).toEqual(choice);
        });

        it("answers one waiting on another model, or effort, as a turn after", async () => {
          const result = await startWithOneWaiting();
          for (const [text, choice, model] of [
            ["Then translate it", effortOn(before, "low"), before],
            ["Then check it", effortOn(before, "high"), before],
            ["Then email it", effortOn(switched, "high"), switched],
          ] as const) {
            result.actor.send({
              send: { ...whenDoneSend(result.chatId, text), choice, model },
              type: "sendWhenDone",
            });
          }
          await runTestMachine(result);
          expect(result.requests).toEqual([
            "mock-model-id mock-provider-config-id default",
            "mock-model-id mock-provider-config-id low",
            "mock-model-id mock-provider-config-id high",
            "switched-model-id mock-provider-config-id high",
          ]);
        });

        it("goes on at the effort a message that joins the turn was sent with", async () => {
          const result = await startWithOneWaiting();
          result.actor.send({
            choice: effortOn(before, "high"),
            model: before,
            type: "addMessage",
            value: userMessage("Make it about a submarine captain instead."),
          });
          await runTestMachine(result);
          expect(result.requests).toEqual([
            "mock-model-id mock-provider-config-id high",
            "mock-model-id mock-provider-config-id low",
          ]);
        });
      });

      // A wake carries the chat's model too, which nobody sent it to change.
      it("keeps the turn for a message nobody typed, whatever its model", async () => {
        answersAsChat();
        const typed = userMessage("");
        const wake = {
          ...typed,
          parts: typed.parts.map(({ metadata }) => ({
            data: { kind: "message" as const, text: "Check the logs." },
            metadata,
            type: "data-fromChat" as const,
          })),
        };
        const result = await startTurn([writeFileChunks, finishChunks]);
        result.actor.send({
          model: createMockAIGatewayModel({ canonicalId: "switched-model-id" }),
          type: "addMessage",
          value: wake,
        });

        const shorthand = sessionToShorthand(await runTestMachine(result));
        expect(shorthand).not.toContain("interrupted by a newer message");
      });

      // A foreground command would hold the message until it ended. It is
      // not cut either: it moves to the background, and the message is heard
      // at the step after.
      it("moves a running command to the background and hears the message next", async () => {
        answersAsChat();
        // A command that runs until the case ends it, so the turn can only
        // finish by moving it to the background. The shell's own commands
        // load from disk, which the mocked filesystem hides.
        let stopped = false;
        let finish = () => {};
        vi.spyOn(bashEnv, "createBashEnv").mockResolvedValue({
          exec: (_command, options) =>
            new Promise((resolve, reject) => {
              finish = () => {
                // Only the fields the bash tool reads.
                resolve({
                  exitCode: 0,
                  stderr: "",
                  stdout: "slept\n",
                } as Awaited<ReturnType<bashEnv.BashRunner["exec"]>>);
              };
              options?.signal?.addEventListener("abort", () => {
                stopped = true;
                reject(new Error("aborted"));
              });
            }),
        });
        const bashChunks = [
          { id: "test-call-bash", toolName: "bash", type: "tool-input-start" },
          {
            input: JSON.stringify({
              command: "sleep 5",
              explanation: "Waiting",
              yieldMs: 60_000,
            }),
            toolCallId: "test-call-bash",
            toolName: "bash",
            type: "tool-call",
          },
        ] as const satisfies LanguageModelV4StreamPart[];
        const result = await startTurn([bashChunks, finishChunks]);
        // Past the bash call's start, so its wait is registered.
        await new Promise((resolve) => setTimeout(resolve, 200));
        result.actor.send({
          model: createMockAIGatewayModel(),
          type: "addMessage",
          value: userMessage("also check the logs"),
        });

        try {
          const session = await runTestMachine(result);
          const shorthand = sessionToShorthand(session);
          expect(shorthand).not.toContain("interrupted by a newer message");
          expect(shorthand).toContain('"movedForMessageFrom": "user"');
          expect(shorthand).toContain('"processId": "bg_1"');
          expect(shorthand).toContain(
            "The user sent this while you were working on their last message.",
          );
          expect(shorthand.match(/<session-context/g)).toHaveLength(2);
          expect(
            listBackgroundProcesses(result.sessionId).map(
              (process) => process.status,
            ),
          ).toEqual(["running"]);
          // The turn is over and the command runs on to its own end.
          finish();
          await vi.waitFor(() => {
            expect(
              listBackgroundProcesses(result.sessionId).map(
                (process) => process.status,
              ),
            ).toEqual(["exited"]);
          });
          expect(stopped).toBe(false);
        } finally {
          await killSessionBackgroundProcesses(result.sessionId);
        }
      });
    });
  });

  describe("running a turn over the stored session", () => {
    function createFailedAssistantMessage(): SessionMessage.AssistantWithParts {
      const messageId = StoreId.newMessageId();
      return {
        id: messageId,
        metadata: {
          createdAt: mockDate,
          error: {
            kind: "api-call",
            message: "Overloaded",
            name: "AI_APICallError",
            url: "https://example.com",
          },
          finishReason: "unknown",
          modelId: "mock-model-id",
          providerId: "instrument",
          sessionId: defaultSessionId,
        },
        parts: [
          {
            metadata: {
              createdAt: mockDate,
              id: StoreId.newPartId(),
              messageId,
              sessionId: defaultSessionId,
            },
            state: "done",
            text: "Let me start by",
            type: "text",
          },
        ],
        role: "assistant",
      };
    }

    it("answers the request the session already holds, leaving the failed attempt out of it", async () => {
      const prompts: LanguageModelV4CallOptions["prompt"][] = [];
      const result = await createActorAndTask({
        aiSDKModel: new MockLanguageModelV4({
          doStream: async ({ prompt }) => {
            prompts.push(prompt);
            return {
              rawCall: { rawPrompt: null, rawSettings: {} },
              stream: simulateReadableStream({
                chunks: [...finishChunks, streamFinishChunk],
              }),
            };
          },
        }),
        queuedMessages: [],
        runRequested: true,
      });
      await ChatWrites.saveMessageWithParts(
        defaultQueuedMessage,
        result.chatId,
      );
      await ChatWrites.saveMessageWithParts(
        createFailedAssistantMessage(),
        result.chatId,
      );

      const session = await runTestMachine(result);
      expect(outline(session)).toMatchInlineSnapshot(`
        [
          "<user>",
          "<text>Hello, I need help with something.</text>",
          "<assistant finishReason="unknown" model="mock-model-id" provider="instrument" errorKind="api-call" errorMessage="Overloaded">",
          "<text state="done">Let me start by</text>",
          "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
          "<step-start step="1" />",
          "<text state="done">I'm done.</text>",
        ]
      `);
      expect(prompts.map((prompt) => prompt.map((message) => message.role)))
        .toMatchInlineSnapshot(`
          [
            [
              "system",
              "user",
              "user",
            ],
          ]
        `);
    });

    // A stop as the turn starts calls the turn off; what is sent after the
    // stop runs as usual.
    it("answers a message sent after a stop that called the turn off as it started", async () => {
      const result = await createActorAndTask({
        chunkSets: [finishChunks],
        queuedMessages: [],
        runRequested: true,
      });
      await ChatWrites.saveMessageWithParts(
        defaultQueuedMessage,
        result.chatId,
      );
      let isSent = false;
      result.actor.subscribe((state) => {
        if (!isSent && state.matches("SpawningAgentOverStoredMessages")) {
          isSent = true;
          result.actor.send({
            notice: { by: "person", wakesChat: false },
            type: "stop",
          });
          result.actor.send({
            model: createMockAIGatewayModel(),
            type: "addMessage",
            value: userMessage("Buy the ground one"),
          });
        }
      });

      const shorthand = sessionToShorthand(await runTestMachine(result));
      expect(isSent).toBe(true);
      expect(shorthand).toContain("I'm done.");
    });

    it("finishes without a turn when the session is empty", async () => {
      const session = await createAndRunTestMachine({
        queuedMessages: [],
        runRequested: true,
      });
      expect(sessionToShorthand(session)).toMatchInlineSnapshot(`
        "<session title="Test session" count="0">

        </session>"
      `);
    });
  });

  it("tells a run whose steps repeat that they do, then stops it", async () => {
    const prompts: string[] = [];
    const result = await createActorAndTask({
      aiSDKModel: new MockLanguageModelV4({
        doStream: async ({ prompt }) => {
          prompts.push(JSON.stringify(prompt));
          return {
            rawCall: { rawPrompt: null, rawSettings: {} },
            stream: simulateReadableStream({
              chunks: [...readFileChunks, streamFinishChunk],
            }),
          };
        },
      }),
    });

    const session = await runTestMachine(result);

    expect(
      prompts.map(
        (prompt) =>
          /Your last (\d) steps made the same tool calls/.exec(
            prompt.slice(prompt.lastIndexOf("instrument-system-note") - 400),
          )?.[1],
      ),
    ).toEqual([undefined, undefined, undefined, "3", "4"]);
    expect(outline(session).slice(-4)).toMatchInlineSnapshot(`
      [
        "<assistant finishReason="stop" tokens="13" model="mock-model-id" provider="instrument">",
        "<step-start step="5" />",
        "<tool tool="read_file" state="output-available" callId="test-call-1">",
        "<assistant finishReason="error" model="instrument-synthetic" provider="system" errorKind="repetition" errorMessage="The turn's last 5 steps made the same tool calls and got the same results" />",
      ]
    `);
  });
});
