import fs from "node:fs/promises";
import path from "node:path";

import ms from "ms";
import { noop } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AnyActorRef,
  createActor,
  fromPromise,
  type InputFrom,
  SimulatedClock,
  waitFor,
} from "xstate";

import { instrumentAgent } from "../agents/instrument";
import { resetAwakeClock, startAwakeClock } from "../lib/awake-clock";
import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { undoReplyFiles } from "../lib/chat/file-version-history";
import { noteConnection, resetConnectionDrops } from "../lib/connection-drops";
import { isToolPart } from "../lib/is-tool-part";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { workDir } from "../lib/work-dir";
import { chatFor } from "../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { REQUEST_ABORT_BACKSTOP_MS } from "../lib/chat/stop-failsafe";
import { agentMachine, type ShouldContinueResult } from "./agent";
import { executeToolCallMachine } from "./execute-tool-call";
import { llmRequestLogic } from "../logic/llm-request";
import { createMockServices } from "../test/helpers/mock-services";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";
import { type ModelAccess } from "../lib/model-access/model-access";

describe("agentMachine", () => {
  const model = createMockAIGatewayModel();
  const { chatId, services } = createMockChatConfig(
    ChatIdSchema.parse("test"),
    {
      model,
    },
  );
  const sessionId = StoreId.newSessionId();
  const messageId = StoreId.newMessageId();
  const createdAt = new Date("2025-01-01T00:00:00.000Z");

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const assistantMessage: SessionMessage.Assistant = {
    id: messageId,
    metadata: {
      createdAt,
      finishReason: "tool-calls",
      modelId: model.canonicalId,
      providerId: model.params.provider,
      sessionId,
    },
    role: "assistant",
  };

  const noParts: SessionMessagePart.Type[] = [];

  const parts: SessionMessagePart.Type[] = [
    {
      input: { explanation: "reading", filePath: "./test.txt" },
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      state: "input-available",
      toolCallId: "test-call-1",
      type: "tool-read_file",
    },
  ];

  it("lets the running tool call cancel itself before finishing", async () => {
    let cancellationReason: string | undefined;

    const actor = createActor(
      agentMachine.provide({
        actors: {
          // The real child machine, with a tool execution that never settles so
          // the test can stop the agent mid-call, and a cancellation write that
          // records the reason instead of touching the store.
          executeToolCallMachine: executeToolCallMachine.provide({
            actors: {
              cancelToolCallLogic: fromPromise(({ input }) => {
                cancellationReason = input.reason;
                return Promise.resolve();
              }),
              executeToolLogic: fromPromise(() => new Promise<void>(noop)),
            },
          }),
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({ message: assistantMessage, parts }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: {
          agent: instrumentAgent,
          baseLLMRetryDelayMs: 1,
          llmRequestChunkTimeoutMs: 120_000,
          model,
          parentMessageId: messageId,
          parentRef: { send: noop } as unknown as AnyActorRef,
          services,
          sessionId,
          chatId,
        },
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("ExecutingToolCalls"));

    actor.send({ type: "stop" });
    await waitFor(actor, (state) => state.matches("Done"));

    expect(cancellationReason).toBe("manual");
  });

  function createAgentInput(ids: {
    parentMessageId: StoreId.Message;
    sessionId: StoreId.Session;
  }) {
    return {
      agent: instrumentAgent,
      baseLLMRetryDelayMs: 1,
      llmRequestChunkTimeoutMs: 120_000,
      model,
      parentRef: { send: noop } as unknown as AnyActorRef,
      chatId,
      services: createMockServices({ models: services.models }),
      ...ids,
    };
  }

  function createAssistantMessage(
    id: StoreId.Message,
    runSessionId: StoreId.Session,
  ): SessionMessage.Assistant {
    return {
      id,
      metadata: {
        createdAt,
        finishReason: "tool-calls",
        modelId: model.canonicalId,
        providerId: model.params.provider,
        sessionId: runSessionId,
      },
      role: "assistant",
    };
  }

  function createQueuedReadFilePart(
    n: number,
    ids: { messageId: StoreId.Message; sessionId: StoreId.Session },
  ): SessionMessagePart.Type {
    return {
      input: { explanation: "reading", filePath: `./file-${n}.txt` },
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId: ids.messageId,
        sessionId: ids.sessionId,
      },
      state: "input-available",
      toolCallId: `call-${n}`,
      type: "tool-read_file",
    };
  }

  type PartIdsForTest = {
    messageId: StoreId.Message;
    sessionId: StoreId.Session;
  };

  function createQueuedWriteFilePart(
    n: number,
    ids: { messageId: StoreId.Message; sessionId: StoreId.Session },
  ): SessionMessagePart.Type {
    return {
      input: {
        content: "written",
        explanation: "writing",
        filePath: `./file-${n}.txt`,
      },
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId: ids.messageId,
        sessionId: ids.sessionId,
      },
      state: "input-available",
      toolCallId: `call-${n}`,
      type: "tool-write_file",
    };
  }

  /** A session of the chat's, which a message of a run's goes into. */
  async function startedSession(): Promise<StoreId.Session> {
    const id = StoreId.newSessionId();
    (await ChatWrites.startSession(chatId, { createdAt, id }))._unsafeUnwrap();
    return id;
  }

  async function readToolParts(runSessionId: StoreId.Session) {
    const messagesResult = await ChatReads.transcript({
      chatId,
      sessionId: runSessionId,
    });
    return messagesResult
      ._unsafeUnwrap()
      .flatMap((message) => message.parts.filter(isToolPart))
      .map((part) => ({
        errorText: part.state === "output-error" ? part.errorText : undefined,
        state: part.state,
        toolCallId: part.toolCallId,
      }));
  }

  it("runs consecutive read-only calls together and a write on its own", async () => {
    const runSessionId = await startedSession();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const ids = { messageId: runMessage.id, sessionId: runSessionId };
    const calls = [
      createQueuedReadFilePart(1, ids),
      createQueuedReadFilePart(2, ids),
      createQueuedWriteFilePart(3, ids),
      createQueuedReadFilePart(4, ids),
    ];
    const log: string[] = [];

    const actor = createActor(
      agentMachine.provide({
        actors: {
          executeToolCallMachine: executeToolCallMachine.provide({
            actors: {
              executeToolLogic: fromPromise(async ({ input }) => {
                log.push(`start ${input.part.toolCallId}`);
                await new Promise((resolve) => setTimeout(resolve, 10));
                log.push(`end ${input.part.toolCallId}`);
              }),
            },
          }),
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({ message: runMessage, parts: calls }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: createAgentInput({
          parentMessageId: StoreId.newMessageId(),
          sessionId: runSessionId,
        }),
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(log).toMatchInlineSnapshot(`
      [
        "start call-1",
        "start call-2",
        "end call-1",
        "end call-2",
        "start call-3",
        "end call-3",
        "start call-4",
        "end call-4",
      ]
    `);
  });

  it.each([
    {
      calls: (ids: PartIdsForTest) =>
        [1, 1].map((n) => createQueuedReadFilePart(n, ids)),
      name: "two calls a provider gave the same id",
    },
    {
      calls: (ids: PartIdsForTest) =>
        Array.from({ length: 10 }, (_, n) => createQueuedReadFilePart(n, ids)),
      name: "more read-only calls than run at once",
    },
  ])("runs every one of $name", async ({ calls }) => {
    const runSessionId = await startedSession();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const runParts = calls({
      messageId: runMessage.id,
      sessionId: runSessionId,
    });
    let running = 0;
    let mostRunning = 0;
    let finished = 0;

    const actor = createActor(
      agentMachine.provide({
        actors: {
          executeToolCallMachine: executeToolCallMachine.provide({
            actors: {
              executeToolLogic: fromPromise(async (): Promise<void> => {
                running++;
                mostRunning = Math.max(mostRunning, running);
                await new Promise((resolve) => setTimeout(resolve, 10));
                running--;
                finished++;
              }),
            },
          }),
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({ message: runMessage, parts: runParts }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: createAgentInput({
          parentMessageId: StoreId.newMessageId(),
          sessionId: runSessionId,
        }),
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect({ finished, mostRunning }).toEqual({
      finished: runParts.length,
      mostRunning: Math.min(runParts.length, 8),
    });
  });

  it("keeps an answer's file versions as a message sent while it was being written joins the turn", async () => {
    const runSessionId = StoreId.newSessionId();
    const runChatId = await chatFor(runSessionId);
    const plan = path.join(workDir(runChatId), "plan.md");
    await fs.mkdir(path.dirname(plan), { recursive: true });
    await fs.writeFile(plan, "original");
    const asked = (words: string): SessionMessage.UserWithParts => {
      const id = StoreId.newMessageId();
      return {
        id,
        metadata: { createdAt: new Date(), sessionId: runSessionId },
        parts: [
          {
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: id,
              sessionId: runSessionId,
            },
            text: words,
            type: "text",
          },
        ],
        role: "user",
      };
    };
    const save = async (message: SessionMessage.WithParts) =>
      (
        await ChatWrites.saveMessageWithParts(message, runChatId)
      )._unsafeUnwrap();
    const first = asked("Add a budget to plan.md");
    await save(first);
    const replies: StoreId.Message[] = [];

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(
            async (): Promise<{
              message: SessionMessage.Assistant;
              parts: SessionMessagePart.Type[];
            }> => {
              const id = StoreId.newMessageId();
              const message: SessionMessage.Assistant = {
                ...createAssistantMessage(id, runSessionId),
                metadata: {
                  ...createAssistantMessage(id, runSessionId).metadata,
                  finishReason: "stop",
                },
              };
              await fs.appendFile(plan, ` + ${String(replies.push(id))}`);
              const words = {
                metadata: {
                  createdAt: new Date(),
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId: runSessionId,
                },
                text: `Done.\n\n\`\`\`files\n${plan}\n\`\`\``,
                type: "text" as const,
              };
              await save({ ...message, parts: [words] });
              if (replies.length === 1) {
                const second = asked("Add dates too");
                await save(second);
                actor.send({ saved: true, type: "steer", value: second });
              }
              return { message, parts: [words] };
            },
          ),
        },
      }),
      {
        input: {
          ...createAgentInput({
            parentMessageId: first.id,
            sessionId: runSessionId,
          }),
          chatId: runChatId,
          services: createMockServices({
            apps: createMemoryAppsConfig(),
            browser: createStubBrowserConfig(),
            models: services.models,
            tabHost: {},
          }),
        },
      },
    );
    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    await expect(fs.readFile(plan, "utf8")).resolves.toBe("original + 1 + 2");
    await undoReplyFiles({ chatId: runChatId, messageId: replies[1]! });
    await expect(fs.readFile(plan, "utf8")).resolves.toBe("original + 1");
  });

  it("finalizes queued sibling tool calls when the turn is stopped mid-queue", async () => {
    const runSessionId = await startedSession();
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const queuedParts = [1, 2, 3].map((n) =>
      createQueuedReadFilePart(n, {
        messageId: runMessage.id,
        sessionId: runSessionId,
      }),
    );

    const actor = createActor(
      agentMachine.provide({
        actors: {
          // The real child machine, with a tool execution that never settles so
          // the stop lands while call 1 runs and calls 2-3 are still queued.
          // Its cancellation write is the real one, which needs the parts in
          // the store; the llmRequestLogic stub saves them the way the real
          // stream does.
          executeToolCallMachine: executeToolCallMachine.provide({
            actors: {
              executeToolLogic: fromPromise(() => new Promise<void>(noop)),
            },
          }),
          llmRequestLogic: fromPromise(async () => {
            const savedResult = await ChatWrites.saveMessageWithParts(
              { ...runMessage, parts: queuedParts },
              chatId,
            );
            savedResult._unsafeUnwrap();
            return { message: runMessage, parts: queuedParts };
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("ExecutingToolCalls"));

    actor.send({ type: "stop" });
    await waitFor(actor, (state) => state.matches("Done"));

    const toolParts = await readToolParts(runSessionId);
    expect(toolParts.filter((part) => part.state !== "output-error")).toEqual(
      [],
    );
    expect(toolParts).toMatchInlineSnapshot(`
      [
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-1",
        },
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-2",
        },
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-3",
        },
      ]
    `);
  });

  // `onFinish` consumes the turn's skill changes as it reads them, so a run
  // that misses it loses them, while a sweep that misses leaves parts as they
  // were. A stop gives all of `Finishing` about a second, so the order is what
  // decides which one can be cut off: `onFinish` sees the run as it ended,
  // with the queued calls still dangling.
  it("persists what the turn produced before sweeping its dangling parts", async () => {
    const runSessionId = await startedSession();
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    // Writes, so they wait behind the read rather than running beside it.
    const ids = { messageId: runMessage.id, sessionId: runSessionId };
    const queuedParts = [
      createQueuedReadFilePart(1, ids),
      createQueuedWriteFilePart(2, ids),
      createQueuedWriteFilePart(3, ids),
    ];
    const statesDuringOnFinish: string[] = [];

    const actor = createActor(
      agentMachine.provide({
        actors: {
          executeToolCallMachine: executeToolCallMachine.provide({
            actors: {
              executeToolLogic: fromPromise(() => new Promise<void>(noop)),
            },
          }),
          llmRequestLogic: fromPromise(async () => {
            const savedResult = await ChatWrites.saveMessageWithParts(
              { ...runMessage, parts: queuedParts },
              chatId,
            );
            savedResult._unsafeUnwrap();
            return { message: runMessage, parts: queuedParts };
          }),
          onFinish: fromPromise(async () => {
            const partsAtFinish = await readToolParts(runSessionId);
            statesDuringOnFinish.push(
              ...partsAtFinish.map((part) => part.state),
            );
          }),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("ExecutingToolCalls"));

    actor.send({ type: "stop" });
    await waitFor(actor, (state) => state.matches("Done"));

    // The executing call cancels itself on the way in, so what proves the
    // sweep had not run yet is the queued pair it would have finalized.
    expect(statesDuringOnFinish).toContain("input-available");
    const toolParts = await readToolParts(runSessionId);
    expect(toolParts.map((part) => part.state)).toEqual([
      "output-error",
      "output-error",
      "output-error",
    ]);
  });

  it("finalizes saved parts when the turn is stopped during input streaming", async () => {
    const runSessionId = await startedSession();
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const savedParts: SessionMessagePart.Type[] = [
      {
        input: undefined,
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: runMessage.id,
          sessionId: runSessionId,
        },
        state: "input-streaming",
        toolCallId: "call-streaming",
        type: "tool-read_file",
      },
      createQueuedReadFilePart(2, {
        messageId: runMessage.id,
        sessionId: runSessionId,
      }),
    ];

    let resolveSaved!: () => void;
    const saved = new Promise<void>((resolve) => {
      resolveSaved = resolve;
    });

    const actor = createActor(
      agentMachine.provide({
        actors: {
          // A stream that saves parts and never finishes, not even when the
          // stop aborts it: the parts are in the store but reach no context
          // array, because the machine stops waiting for it at the backstop
          // and leaves LLMStreaming before the invoke's onDone runs.
          llmRequestLogic: fromPromise(async () => {
            const savedResult = await ChatWrites.saveMessageWithParts(
              { ...runMessage, parts: savedParts },
              chatId,
            );
            savedResult._unsafeUnwrap();
            resolveSaved();
            return new Promise<{
              message: SessionMessage.Assistant;
              parts: SessionMessagePart.Type[];
            }>(noop);
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
        delays: { requestAbortBackstop: 10 },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await saved;

    actor.send({ type: "stop" });
    await waitFor(actor, (state) => state.matches("Done"));

    const toolParts = await readToolParts(runSessionId);
    expect(toolParts.filter((part) => part.state !== "output-error")).toEqual(
      [],
    );
    expect(toolParts).toMatchInlineSnapshot(`
      [
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-streaming",
        },
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-2",
        },
      ]
    `);
  });

  describe("with no answer from the provider", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      noteConnection(true);
      resetConnectionDrops();
      resetAwakeClock();
      vi.useRealTimers();
    });

    type StoredError = NonNullable<
      SessionMessage.Assistant["metadata"]["error"]
    >;

    /** As the gateway relays a connection that never opened. */
    const unreachable: StoredError = {
      classification: "transient",
      kind: "api-call",
      message: "fetch failed",
      name: "AI_APICallError",
      statusCode: 500,
      url: "https://example.com",
    };

    /** A turn whose requests end as `answer` says, by how many it has made: an error, or a reply. */
    function turn(
      answer: (request: number) => Promise<StoredError | undefined>,
      {
        models = services.models,
        provider = model.params.provider,
      }: { models?: ModelAccess; provider?: typeof model.params.provider } = {},
    ) {
      const runSessionId = StoreId.newSessionId();
      const run = { requests: 0 };
      const actor = createActor(
        agentMachine.provide({
          actors: {
            llmRequestLogic: fromPromise(async () => {
              run.requests += 1;
              const error = await answer(run.requests);
              const base = createAssistantMessage(
                StoreId.newMessageId(),
                runSessionId,
              );
              const message: SessionMessage.Assistant = {
                ...base,
                metadata: {
                  ...base.metadata,
                  aiGatewayModel: {
                    ...model,
                    params: { ...model.params, provider },
                  },
                  error,
                },
              };
              return { message, parts: noParts };
            }),
            endTurn: fromPromise(() => Promise.resolve()),
            onFinish: fromPromise(() => Promise.resolve()),
            onStart: fromPromise(() => Promise.resolve()),
            shouldContinue: fromPromise(
              (): Promise<ShouldContinueResult> =>
                Promise.resolve({
                  continue: false,
                  outputLimitContinuations: 0,
                }),
            ),
            finalizeDanglingToolCalls: fromPromise(() => Promise.resolve()),
          },
        }),
        {
          input: {
            ...createAgentInput({
              parentMessageId: StoreId.newMessageId(),
              sessionId: runSessionId,
            }),
            services: createMockServices({ models }),
          },
        },
      );
      actor.start();
      return { actor, run };
    }

    const failing = (error: StoredError) => () => Promise.resolve(error);

    it.each([
      { error: unreachable, heardAt: 4, provider: undefined },
      // Claude Code's own retries spent, which ends the turn online.
      {
        error: { ...unreachable, message: "API Error", statusCode: 502 },
        heardAt: 1,
        provider: "claude-account" as const,
      },
    ])(
      "waits out a lost connection past the retry budget, then has all of it ($provider)",
      async ({ error, heardAt, provider }) => {
        const failsUntil = { request: Infinity };
        const { actor, run } = turn(
          (request) => {
            // The app hears of a drop some tries into it.
            if (request === heardAt) {
              noteConnection(false);
            }
            return Promise.resolve(
              request < failsUntil.request ? error : undefined,
            );
          },
          { provider },
        );

        await vi.advanceTimersByTimeAsync(ms("1 hour"));
        expect(actor.getSnapshot().matches("WaitingForConnection")).toBe(true);
        // Tried now and then all the same, at least every 8 minutes.
        expect(run.requests - heardAt).toBe(11);

        failsUntil.request = run.requests + (provider ? 1 : 6);
        noteConnection(true);
        await vi.advanceTimersByTimeAsync(ms("1 minute"));
        expect(actor.getSnapshot().matches("Done")).toBe(true);
        expect(run.requests).toBe(failsUntil.request);
      },
    );

    it("goes on when a provider answers a computer that reads as offline", async () => {
      noteConnection(false);
      const { actor, run } = turn((request) =>
        Promise.resolve(request === 1 ? unreachable : undefined),
      );
      await vi.advanceTimersByTimeAsync(ms("30 seconds"));
      expect(actor.getSnapshot().matches("Done")).toBe(true);
      expect(run.requests).toBe(2);
    });

    it("ends at once when stopped while it waits", async () => {
      noteConnection(false);
      const { actor, run } = turn(failing(unreachable));
      await vi.advanceTimersByTimeAsync(ms("10 seconds"));
      actor.send({ type: "stop" });
      await vi.advanceTimersByTimeAsync(0);
      expect(actor.getSnapshot().matches("Done")).toBe(true);

      noteConnection(true);
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(run.requests).toBe(1);
    });

    it("ends on the error once it has waited six hours", async () => {
      noteConnection(false);
      const { actor } = turn(failing(unreachable));
      await vi.advanceTimersByTimeAsync(ms("5.5 hours"));
      expect(actor.getSnapshot().matches("Done")).toBe(false);
      await vi.advanceTimersByTimeAsync(ms("1 hour"));
      expect(actor.getSnapshot().matches("Done")).toBe(true);
    });

    it("spends its tries on a service that is down, and on a local model whatever the connection", async () => {
      const down = turn(failing(unreachable));
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(down.actor.getSnapshot().matches("Done")).toBe(true);
      expect(down.run.requests).toBe(6);

      noteConnection(false);
      const local = turn(failing(unreachable), {
        models: {
          ...services.models,
          getAIProviderConfigs: () =>
            services.models.getAIProviderConfigs().map((connection) => ({
              ...connection,
              baseURL: "http://localhost:11434/v1",
            })),
        },
      });
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(local.actor.getSnapshot().matches("Done")).toBe(true);
      expect(local.run.requests).toBe(6);
    });

    it("spends no try on a request the computer slept through", async () => {
      startAwakeClock();
      const { actor, run } = turn((request) => {
        if (request <= 3) {
          vi.setSystemTime(Date.now() + ms("15 minutes"));
        }
        return Promise.resolve(unreachable);
      });
      // The last sleep's end, and the moments after it, spend none either.
      await vi.advanceTimersByTimeAsync(ms("20 seconds"));
      expect(run.requests).toBeGreaterThan(6);
      expect(actor.getSnapshot().matches("Done")).toBe(false);

      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      expect(actor.getSnapshot().matches("Done")).toBe(true);
    });
  });

  // The retry after a refusal for size is the one that rolls the window over;
  // a refusal of that retry would get the same request back on every attempt.
  it("stops after a second refusal for size in a row", async () => {
    const runSessionId = StoreId.newSessionId();
    const base = createAssistantMessage(StoreId.newMessageId(), runSessionId);
    const refused: SessionMessage.Assistant = {
      ...base,
      metadata: {
        ...base.metadata,
        error: {
          classification: "context-overflow",
          kind: "api-call",
          message:
            "request (30024 tokens) exceeds the available context size (8192 tokens), try increasing it",
          name: "APIError",
          statusCode: 400,
          url: "https://example.com",
        },
        finishReason: "error",
      },
    };
    let requests = 0;

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(() => {
            requests += 1;
            return Promise.resolve({ message: refused, parts: noParts });
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: createAgentInput({
          parentMessageId: StoreId.newMessageId(),
          sessionId: runSessionId,
        }),
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(requests).toBe(2);
  });

  // A preliminary output lives only in the turn's memory, so the record under
  // it still waits on an answer the stop says will never come.
  it("finalizes a saved call that had only offered a preliminary output when the turn is stopped", async () => {
    const runSessionId = await startedSession();
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const call = createQueuedReadFilePart(1, {
      messageId: runMessage.id,
      sessionId: runSessionId,
    });

    let resolveSaved!: () => void;
    const saved = new Promise<void>((resolve) => {
      resolveSaved = resolve;
    });

    const actor = createActor(
      agentMachine.provide({
        actors: {
          // As above: the call reaches the store and no context array, so the
          // sweep is the only thing that can finish it.
          llmRequestLogic: fromPromise(async () => {
            (
              await ChatWrites.saveMessageWithParts(
                { ...runMessage, parts: [call] },
                chatId,
              )
            )._unsafeUnwrap();
            (
              await ChatWrites.updatePart(
                {
                  chatId,
                  messageId: runMessage.id,
                  partId: call.metadata.id,
                  sessionId: runSessionId,
                },
                () =>
                  ({
                    ...call,
                    output: { content: "partial" },
                    preliminary: true,
                    state: "output-available",
                  }) as SessionMessagePart.ToolPart,
              )
            )._unsafeUnwrap();
            resolveSaved();
            return new Promise<{
              message: SessionMessage.Assistant;
              parts: SessionMessagePart.Type[];
            }>(noop);
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
        delays: { requestAbortBackstop: 10 },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await saved;

    actor.send({ type: "stop" });
    await waitFor(actor, (state) => state.matches("Done"));

    expect(await readToolParts(runSessionId)).toMatchInlineSnapshot(`
      [
        {
          "errorText": "This action was stopped by you.",
          "state": "output-error",
          "toolCallId": "call-1",
        },
      ]
    `);
  });

  it("reads nothing back when a completed turn leaves the queues empty", async () => {
    const runSessionId = await startedSession();
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const runParts: SessionMessagePart.Type[] = [
      {
        metadata: {
          createdAt,
          endedAt: createdAt,
          id: StoreId.newPartId(),
          messageId: runMessage.id,
          sessionId: runSessionId,
        },
        state: "done",
        text: "All done.",
        type: "text",
      },
    ];
    const messageIds = vi.spyOn(ChatReads, "messageIds");
    const transcript = vi.spyOn(ChatReads, "transcript");

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(async () => {
            const runResult = await ChatWrites.saveMessageWithParts(
              { ...runMessage, parts: runParts },
              chatId,
            );
            runResult._unsafeUnwrap();
            return { message: runMessage, parts: runParts };
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    // Nothing this turn produced can be unresolved, so finishing costs no read.
    expect(messageIds).not.toHaveBeenCalled();
    expect(transcript).not.toHaveBeenCalled();
  });

  it("leaves finished and prior-run parts alone on a turn that ends without a stop", async () => {
    const runSessionId = await startedSession();
    // A dangling part on a message from before this run: outside what the run
    // owns, so finishing must not rewrite it.
    const earlierMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const earlierDanglingPart = createQueuedReadFilePart(1, {
      messageId: earlierMessage.id,
      sessionId: runSessionId,
    });
    const parentMessageId = StoreId.newMessageId();
    const runMessage = createAssistantMessage(
      StoreId.newMessageId(),
      runSessionId,
    );
    const completedPart: SessionMessagePart.Type = {
      input: { command: "echo done", explanation: "echoing", yieldMs: 1000 },
      metadata: {
        createdAt,
        endedAt: createdAt,
        id: StoreId.newPartId(),
        messageId: runMessage.id,
        sessionId: runSessionId,
      },
      output: {
        command: "echo done",
        commands: ["echo"],
        durationMs: 0,
        exitCode: 0,
        omittedBytes: 0,
        output: "done",
      },
      state: "output-available",
      toolCallId: "call-completed",
      type: "tool-bash",
    };
    const earlierParts: SessionMessagePart.Type[] = [earlierDanglingPart];
    const runParts: SessionMessagePart.Type[] = [completedPart];

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(async () => {
            const earlierResult = await ChatWrites.saveMessageWithParts(
              { ...earlierMessage, parts: earlierParts },
              chatId,
            );
            earlierResult._unsafeUnwrap();
            const runResult = await ChatWrites.saveMessageWithParts(
              { ...runMessage, parts: runParts },
              chatId,
            );
            runResult._unsafeUnwrap();
            return { message: runMessage, parts: runParts };
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(await readToolParts(runSessionId)).toMatchInlineSnapshot(`
      [
        {
          "errorText": undefined,
          "state": "input-available",
          "toolCallId": "call-1",
        },
        {
          "errorText": undefined,
          "state": "output-available",
          "toolCallId": "call-completed",
        },
      ]
    `);
  });

  it("runs the finish once when a stop lands while the turn finishes", async () => {
    let finishes = 0;
    let releaseFinish!: () => void;
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve;
    });
    const parent: { send: (event: { type: string }) => void } = {
      send: vi.fn(),
    };

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({ message: assistantMessage, parts: noParts }),
          ),
          onFinish: fromPromise(async () => {
            finishes++;
            await finishGate;
          }),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: {
          ...createAgentInput({ parentMessageId: messageId, sessionId }),
          parentRef: parent as unknown as AnyActorRef,
          services,
        },
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Finishing"));
    actor.send({ reason: "quit", type: "stop" });
    releaseFinish();
    await waitFor(actor, (state) => state.matches("Done"));
    actor.send({ type: "stop" });

    expect(finishes).toBe(1);
    expect(parent.send).toHaveBeenCalledTimes(1);
  });

  it("says it is done only once the turn's end is written", async () => {
    let land!: () => void;
    const landing = new Promise<void>((resolve) => {
      land = resolve;
    });
    const parent: { send: (event: { type: string }) => void } = {
      send: vi.fn(),
    };

    const actor = createActor(
      agentMachine.provide({
        actors: {
          endTurn: fromPromise(() => landing),
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({ message: assistantMessage, parts: noParts }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: {
          ...createAgentInput({ parentMessageId: messageId, sessionId }),
          parentRef: parent as unknown as AnyActorRef,
          services,
        },
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches({ Finishing: "EndingTurn" }));
    expect(parent.send).not.toHaveBeenCalled();
    land();
    await waitFor(actor, (state) => state.matches("Done"));
    expect(parent.send).toHaveBeenCalledWith({
      type: "agent.done",
      value: { error: undefined },
    });
  });

  it("ends as stopped when the stop comes as a request that timed out is given up on", async () => {
    const clock = new SimulatedClock();
    let wasStopped: boolean | undefined;
    const actor = createActor(
      agentMachine.provide({
        actors: {
          endTurn: fromPromise(({ input }) => {
            wasStopped = input.wasStopped;
            return Promise.resolve();
          }),
          // Never returns, so the turn waits it out.
          llmRequestLogic: fromPromise(
            () =>
              new Promise<{
                message: SessionMessage.Assistant;
                parts: SessionMessagePart.Type[];
              }>(noop),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
        },
      }),
      {
        clock,
        input: createAgentInput({ parentMessageId: messageId, sessionId }),
      },
    );

    actor.start();
    await waitFor(actor, (state) =>
      state.matches({ LLMStreaming: "Streaming" }),
    );
    clock.increment(actor.getSnapshot().context.llmRequestChunkTimeoutMs);
    expect(actor.getSnapshot().matches({ LLMStreaming: "Aborting" })).toBe(
      true,
    );
    actor.send({ type: "stop" });
    clock.increment(REQUEST_ABORT_BACKSTOP_MS);
    await waitFor(actor, (state) => state.matches("Done"));

    expect(wasStopped).toBe(true);
  });

  it("ends without an error when a retry recovers from an attempt that threw", async () => {
    let attempts = 0;
    const parent: { send: (event: { type: string }) => void } = {
      send: vi.fn(),
    };

    const actor = createActor(
      agentMachine.provide({
        actors: {
          // The first attempt hears nothing until its chunk timeout aborts
          // it, then throws; the retry answers.
          llmRequestLogic: fromPromise<
            {
              message: SessionMessage.Assistant;
              parts: SessionMessagePart.Type[];
            },
            InputFrom<typeof llmRequestLogic>
          >(({ input }) => {
            attempts++;
            if (attempts > 1) {
              return Promise.resolve({
                message: assistantMessage,
                parts: noParts,
              });
            }
            return new Promise((_, reject) => {
              input.stop?.addEventListener("abort", () => {
                reject(new Error("socket hang up"));
              });
            });
          }),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      {
        input: {
          ...createAgentInput({ parentMessageId: messageId, sessionId }),
          llmRequestChunkTimeoutMs: 20,
          parentRef: parent as unknown as AnyActorRef,
          services,
        },
      },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(attempts).toBe(2);
    expect(parent.send).toHaveBeenCalledWith({
      type: "agent.done",
      value: { error: undefined },
    });
  });

  it("records how many replies the output limit cut off when it ends the turn", async () => {
    const runSessionId = StoreId.newSessionId();
    const parentMessageId = StoreId.newMessageId();
    let recorded: number | undefined;

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({
              message: createAssistantMessage(
                StoreId.newMessageId(),
                runSessionId,
              ),
              parts: noParts,
            }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          saveOutputLimitMessage: fromPromise(({ input }) => {
            recorded = input.continuations;
            return Promise.resolve();
          }),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 1 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(recorded).toBe(1);
  });

  it("ends the turn with nothing written when the output limit was not why", async () => {
    const runSessionId = StoreId.newSessionId();
    const parentMessageId = StoreId.newMessageId();
    let saved = false;

    const actor = createActor(
      agentMachine.provide({
        actors: {
          llmRequestLogic: fromPromise(() =>
            Promise.resolve({
              message: createAssistantMessage(
                StoreId.newMessageId(),
                runSessionId,
              ),
              parts: noParts,
            }),
          ),
          onFinish: fromPromise(() => Promise.resolve()),
          onStart: fromPromise(() => Promise.resolve()),
          saveOutputLimitMessage: fromPromise(() => {
            saved = true;
            return Promise.resolve();
          }),
          shouldContinue: fromPromise(
            (): Promise<ShouldContinueResult> =>
              Promise.resolve({ continue: false, outputLimitContinuations: 0 }),
          ),
        },
      }),
      { input: createAgentInput({ parentMessageId, sessionId: runSessionId }) },
    );

    actor.start();
    await waitFor(actor, (state) => state.matches("Done"));

    expect(saved).toBe(false);
  });
});
