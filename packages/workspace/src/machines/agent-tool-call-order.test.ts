import { noop } from "radashi";
import { describe, expect, it } from "vitest";
import { type AnyActorRef, createActor, fromPromise, waitFor } from "xstate";

import { instrumentAgent } from "../agents/instrument";
import { NeedsItsTurn } from "../lib/capabilities/define";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { isToolPart } from "../lib/is-tool-part";
import { ChatIdSchema } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import {
  agentMachine,
  type AgentParentEvent,
  type ShouldContinueResult,
} from "./agent";
import { executeToolCallMachine } from "./execute-tool-call";

const model = createMockAIGatewayModel();
const { chatId, services } = createMockChatConfig(ChatIdSchema.parse("order"), {
  model,
});
const createdAt = new Date("2026-01-01T00:00:00.000Z");

const LABELS = { activity: "Working", explanation: "Working" };
const INPUTS = {
  bash: { ...LABELS, command: "true", yieldMs: 1000 },
  edit: { ...LABELS, content: "text", filePath: "./a.txt" },
  fetch: { ...LABELS, url: "https://example.com/" },
  fetchFresh: {
    ...LABELS,
    maxAgeSeconds: 0,
    url: "https://example.com/",
  },
  fetchHere: { ...LABELS, url: "http://localhost:4000/" },
  read: { ...LABELS, filePath: "./a.txt" },
  search: { ...LABELS, query: "tides" },
};
const TYPES = {
  bash: "tool-bash",
  edit: "tool-write_file",
  fetch: "tool-web_fetch",
  fetchFresh: "tool-web_fetch",
  fetchHere: "tool-web_fetch",
  read: "tool-read_file",
  search: "tool-web_search",
} as const;

type Kind = keyof typeof INPUTS;

/**
 * A turn whose one reply makes these calls, each running until the test ends
 * it: a call is named by its kind and its place, as `bash 0`.
 */
async function replyOf(kinds: Kind[]) {
  const sessionId = StoreId.newSessionId();
  (
    await ChatWrites.startSession(chatId, { createdAt, id: sessionId })
  )._unsafeUnwrap();
  const parentMessageId = StoreId.newMessageId();
  const messageId = StoreId.newMessageId();
  const message: SessionMessage.Assistant = {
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
  const parts = kinds.map(
    (kind, index) =>
      ({
        input: INPUTS[kind],
        metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
        state: "input-available",
        toolCallId: `${kind} ${index.toString()}`,
        type: TYPES[kind],
        // The tables above pair each type with its own input, which the part
        // union cannot see through an index.
      }) as SessionMessagePart.ToolPartInputAvailable,
  );
  const noParts: SessionMessagePart.Type[] = [];
  const calls: SessionMessagePart.Type[] = parts;
  const ends = new Map<string, Ends>();
  const started: string[] = [];
  const toParent: AgentParentEvent[] = [];
  let requests = 0;
  let isTurnJudged = false;

  const actor = createActor(
    agentMachine.provide({
      actors: {
        executeToolCallMachine: executeToolCallMachine.provide({
          actors: {
            executeToolLogic: fromPromise(({ input }) => {
              const end = deferred();
              started.push(input.part.toolCallId);
              ends.set(input.part.toolCallId, end);
              return end.promise;
            }),
          },
        }),
        llmRequestLogic: fromPromise(async () => {
          requests += 1;
          if (requests > 1) {
            return { message, parts: noParts };
          }
          (
            await ChatWrites.saveMessageWithParts({ ...message, parts }, chatId)
          )._unsafeUnwrap();
          return { message, parts: calls };
        }),
        onFinish: fromPromise(() => Promise.resolve()),
        onStart: fromPromise(() => Promise.resolve()),
        shouldContinue: fromPromise((): Promise<ShouldContinueResult> => {
          isTurnJudged = true;
          return Promise.resolve({
            continue: false,
            outputLimitContinuations: 0,
          });
        }),
      },
    }),
    {
      input: {
        agent: instrumentAgent,
        baseLLMRetryDelayMs: 1,
        chatId,
        llmRequestChunkTimeoutMs: 120_000,
        model,
        parentMessageId,
        // Only `send` is called on it.
        parentRef: {
          send: (event: AgentParentEvent) => toParent.push(event),
        } as unknown as AnyActorRef,
        services,
        sessionId,
      },
    },
  );
  actor.start();
  await waitFor(actor, (state) => state.matches("ExecutingToolCalls"));

  const isRunning = (name: string) => {
    const id = parts.find((part) => part.toolCallId === name)?.metadata.id;
    return actor
      .getSnapshot()
      .context.runningToolCallActorIds.some((actorId) =>
        actorId.endsWith(`:${String(id)}`),
      );
  };
  /** Ends a call, and waits for the turn to have acted on it. */
  const settle = async (name: string, end: (of: Ends) => void) => {
    const call = ends.get(name);
    if (!call) {
      throw new Error(`${name} never started`);
    }
    const before = actor.getSnapshot().context;
    end(call);
    await waitFor(actor, ({ context }) => context !== before);
  };
  return {
    actor,
    done: () => waitFor(actor, (state) => state.matches("Done")),
    fail: (name: string) =>
      settle(name, ({ reject }) => {
        reject(new Error("broke"));
      }),
    finish: (name: string) =>
      settle(name, ({ resolve }) => {
        resolve();
      }),
    needTurn: (name: string) =>
      settle(name, ({ reject }) => {
        reject(new NeedsItsTurn());
      }),
    isTurnJudged: () => isTurnJudged,
    requests: () => requests,
    running: () =>
      parts.map((part) => part.toolCallId).filter((name) => isRunning(name)),
    started,
    states: async () =>
      Object.fromEntries(
        (await ChatReads.transcript({ chatId, sessionId }))
          ._unsafeUnwrap()
          .flatMap((each) => each.parts.filter(isToolPart))
          .map((part) => [part.toolCallId, part.state]),
      ),
    toParent,
  };
}

interface Ends {
  promise: Promise<void>;
  reject: (reason: Error) => void;
  resolve: () => void;
}

function deferred(): Ends {
  let resolve: Ends["resolve"] = noop;
  let reject: Ends["reject"] = noop;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

describe("the order a reply's calls run in", () => {
  it("starts web lookups at once, and holds nothing up for them", async () => {
    const reply = await replyOf(["bash", "search", "edit", "fetch", "read"]);
    expect(reply.running()).toEqual(["bash 0", "search 1", "fetch 3"]);

    await reply.finish("bash 0");
    expect(reply.running()).toEqual(["search 1", "edit 2", "fetch 3"]);

    await reply.finish("edit 2");
    expect(reply.running()).toEqual(["search 1", "fetch 3", "read 4"]);

    // The next request waits for every call, whichever ended last.
    await reply.finish("read 4");
    await reply.finish("fetch 3");
    expect(reply.requests()).toBe(1);
    await reply.finish("search 1");
    await reply.done();
  });

  it.each(["fetchHere", "fetchFresh"] as const)(
    "keeps a fetch a command ahead can change in its turn: %s",
    async (kind) => {
      const reply = await replyOf(["bash", kind, "bash"]);
      expect(reply.running()).toEqual(["bash 0"]);

      await reply.finish("bash 0");
      expect(reply.running()).toEqual([`${kind} 1`]);

      await reply.finish(`${kind} 1`);
      expect(reply.running()).toEqual(["bash 2"]);
    },
  );

  it("runs a lookup again in its turn when it turns out to need it", async () => {
    const reply = await replyOf(["bash", "fetch", "bash"]);
    await reply.needTurn("fetch 1");
    expect(reply.running()).toEqual(["bash 0"]);

    await reply.finish("bash 0");
    expect(reply.running()).toEqual(["fetch 1"]);

    await reply.finish("fetch 1");
    expect(reply.running()).toEqual(["bash 2"]);
    expect(reply.started).toEqual(["bash 0", "fetch 1", "fetch 1", "bash 2"]);
  });

  it("runs at most eight lookups at once, and a command beside them", async () => {
    const reply = await replyOf([
      ...Array.from({ length: 10 }, () => "search" as const),
      "bash",
    ]);
    expect(reply.running()).toHaveLength(9);
    expect(reply.running()).toContain("bash 10");
    expect(reply.running()).not.toContain("search 8");

    await reply.finish("search 3");
    expect(reply.running()).toContain("search 8");
    expect(reply.running()).not.toContain("search 9");
  });

  it("goes on with the rest after a lookup fails", async () => {
    const reply = await replyOf(["bash", "search", "bash"]);
    await reply.fail("search 1");
    expect(reply.running()).toEqual(["bash 0"]);
    await reply.finish("bash 0");
    expect(reply.running()).toEqual(["bash 2"]);
  });

  // A card a call raised ends the turn, read off the calls' results.
  it("judges whether the turn is over only once the lookups beside a command have ended", async () => {
    const reply = await replyOf(["bash", "search"]);
    await reply.finish("bash 0");
    expect(reply.running()).toEqual(["search 1"]);
    expect(reply.isTurnJudged()).toBe(false);
    await reply.finish("search 1");
    await reply.done();
    expect(reply.isTurnJudged()).toBe(true);
  });

  it("starts nothing more once stopped, and settles every call", async () => {
    const reply = await replyOf(["bash", "search", "bash", "edit"]);
    reply.actor.send({ type: "stop" });
    await reply.done();
    expect(reply.started).toEqual(["bash 0", "search 1"]);
    expect(await reply.states()).toEqual({
      "bash 0": "output-error",
      "bash 2": "output-error",
      "edit 3": "output-error",
      "search 1": "output-error",
    });
  });

  it("hears a message sent mid-step once every call has ended", async () => {
    const reply = await replyOf(["search", "bash"]);
    const id = StoreId.newMessageId();
    reply.actor.send({
      type: "steer",
      value: {
        id,
        metadata: {
          createdAt,
          sessionId: reply.actor.getSnapshot().context.sessionId,
        },
        parts: [],
        role: "user",
      },
    });
    await reply.finish("bash 1");
    expect(reply.toParent).toEqual([]);
    expect(reply.requests()).toBe(1);

    await reply.finish("search 0");
    await reply.done();
    expect(reply.toParent[0]).toEqual({
      type: "agent.consumedSteer",
      value: { messageIds: [id] },
    });
    expect(reply.requests()).toBe(2);
  });
});
