import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import { isLocalConnection } from "@instrument-org/ai-gateway/client";
import { SYNTHETIC_MODEL_ID } from "@instrument-org/shared";
import ms from "ms";
import { type Result } from "neverthrow";
import {
  type ActorRef,
  type ActorRefFrom,
  type AnyMachineSnapshot,
  assign,
  type DoneActorEvent,
  enqueueActions,
  type ErrorActorEvent,
  fromPromise,
  setup,
} from "xstate";

import { type AnyAgent } from "../agents/types";
import { createAssignEventError } from "../lib/assign-event-error";
import { awakeMs, sleepsBetween } from "../lib/awake-clock";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { thisDevice } from "../lib/chat/asks";
import { turnOutcome } from "../lib/chat/turn-outcome";
import { isOffline } from "../lib/connection-drops";
import {
  connectionRetryMs,
  connectionWaitSince,
  endConnectionWait,
  startConnectionWait,
  untilConnected,
} from "../lib/connection-wait";
import { getCurrentDate } from "../lib/get-current-date";
import { getErrorAction } from "../lib/get-error-action";
import { inHostedLineSince } from "../lib/hosted-line";
import { MAX_RETRY_AFTER_MS, retryDelayMs } from "../lib/provider-retry";
import { isToolPart } from "../lib/is-tool-part";
import { logUnhandledEvent } from "../lib/log-unhandled-event";
import { isArriving } from "../lib/records/arriving";
import { REPEATED_STEPS_MAX, repeatedSteps } from "../lib/repeated-steps";
import {
  MAX_OUTPUT_LIMIT_REPLIES,
  outputLimitRun,
} from "../lib/output-limit-run";
import { report } from "../lib/reporter";
import { waitsForRoom } from "../lib/room-wait";
import { type WorkspaceServices } from "../lib/workspace-services";
import { llmRequestLogic } from "../logic/llm-request";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { getToolByType } from "../tools/all";
import {
  executeToolCallMachine,
  saveStoppedToolCallPart,
  type StopReason,
  type ToolCallEnd,
} from "./execute-tool-call";
import { REQUEST_ABORT_BACKSTOP_MS } from "../lib/chat/stop-failsafe";

/**
 * Whether the turn goes on, and how many replies it has already spent
 * continuing one the output limit cut off, which is what the message that ends
 * such a turn records.
 */
export type ShouldContinueResult = {
  continue: boolean;
  outputLimitContinuations: number;
  /** The turn stops because its steps kept repeating (`repeatedSteps`). */
  repeatedSteps?: true;
};

export type AgentParentEvent =
  | {
      /**
       * Messages the agent wrote into the transcript mid-turn, or that a
       * finished reply's request read, so the session does not run any it has
       * queued again as turns of their own once this one ends.
       */
      type: "agent.consumedSteer";
      value: { messageIds: StoreId.Message[] };
    }
  | {
      type: "agent.done";
      value: { error?: unknown };
    };

/** A running tool call's child id, one per call so several can run at once. */
type ToolCallActorId = `toolCall:${string}`;

type AgentMachineEvent =
  // What a tool call's child sends as it finishes, listed here because the
  // children are spawned under ids made at runtime.
  | DoneActorEvent<ToolCallEnd, ToolCallActorId>
  | ErrorActorEvent<unknown, ToolCallActorId>
  /**
   * A message that arrived while this turn runs. Held until the next point
   * between steps, then written into the transcript so the next request sees
   * it, the way a person interrupting a colleague is heard at the end of the
   * sentence rather than the end of the job. `saved` when the sender already
   * wrote it to the store.
   */
  | { reason?: StopReason; type: "stop" }
  | {
      /** What was chosen for the turn's model with it, for the turn to go on with. */
      choice?: ModelChoice | null | undefined;
      saved?: boolean;
      type: "steer";
      value: SessionMessage.UserWithParts;
    }
  /** A steering message the person took back before the agent read it. */
  | { messageId: StoreId.Message; type: "withdraw" }
  | { type: "llmRequest.chunkReceived" };

type AgentResult = Result<void, "agent-error:unknown">;

type ParentActorRef = ActorRef<AnyMachineSnapshot, AgentParentEvent>;

export const agentMachine = setup({
  actions: {
    assignEventError: createAssignEventError(),

    /**
     * Starts every call of the step that can run now. Nothing starts once the
     * turn is stopped: the calls in flight write how they ended, and the
     * finish settles the ones that never started.
     */
    startToolCalls: enqueueActions(({ context, enqueue }) => {
      if (context.stopReason !== undefined) {
        return;
      }
      const starting = startableToolCalls(context);
      for (const { early, part } of starting) {
        enqueue.spawnChild("executeToolCallMachine", {
          id: toolCallActorId(part),
          input: {
            model: context.model,
            part,
            services: context.services,
            sessionId: context.sessionId,
            startedEarly: early,
            chatId: context.chatId,
          },
        });
      }
      enqueue.assign({
        runningToolCallActorIds: [
          ...context.runningToolCallActorIds,
          ...starting.map(({ part }) => toolCallActorId(part)),
        ],
      });
    }),
  },

  actors: {
    executeToolCallMachine,

    /**
     * A tool part of this run still in `input-*` when the run ends has no
     * writer left: the stream that saved it is gone, and queued calls are
     * never re-executed on resume, so the part would sit unresolved in the
     * transcript forever, and the resumed model would read only the general
     * answer model-message conversion gives such a call rather than who
     * stopped it. That covers queued siblings of a stopped call, calls an aborted,
     * failed or retried attempt saved (they reach no queue), pending
     * interactive calls, and the calls of a request the machine stopped
     * waiting for. `Finishing` runs this on the paths that can strand one,
     * after `onFinish`. A stop gives the turn `STOP_FAILSAFE_MS` before the
     * session force-stops this actor, and the two have different stakes in
     * that budget: skill changes are consumed as `onFinish` reads them, so a
     * run that misses it loses them, while a sweep that misses leaves parts
     * exactly as they were without it.
     */
    finalizeDanglingToolCalls: fromPromise<
      void,
      {
        parentMessageId: StoreId.Message;
        sessionId: StoreId.Session;
        stopReason?: StopReason;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      const messageIdsResult = await ChatReads.messageIds({
        chatId: input.chatId,
        sessionId: input.sessionId,
      });

      if (messageIdsResult.isErr()) {
        throw new Error(
          `Error loading message ids: ${JSON.stringify(messageIdsResult.error)}`,
        );
      }

      // Only this run's steps: messages created after the one that started the
      // run (ids are monotonic ULIDs, so id order is creation order). A part
      // left dangling by an earlier run keeps whatever record that run wrote,
      // and reading those messages' parts alone keeps a finish off the rest of
      // the session, which a long one makes expensive to parse. A computer
      // the message moved from or to may be writing too, and its calls are its
      // own to settle.
      const writers = await ChatReads.writers({ chatId: input.chatId });
      const here = thisDevice();
      const runMessageIds = messageIdsResult.value.filter(
        (messageId) =>
          messageId > input.parentMessageId &&
          (writers.isErr() || (writers.value.get(messageId) ?? here) === here),
      );

      // A call still arriving is the turn's own memory rather than anything
      // written, so the read has to carry what the turn holds: the part this
      // sweep is here to finish is often one of those.
      const runMessages = await ChatReads.transcript({
        chatId: input.chatId,
        only: new Set(runMessageIds),
        sessionId: input.sessionId,
      });
      if (runMessages.isErr()) {
        throw new Error(
          `Error loading parts: ${JSON.stringify(runMessages.error)}`,
        );
      }

      const danglingParts: SessionMessagePart.ToolPart[] = [];
      for (const message of runMessages.value) {
        for (const part of message.parts) {
          // A preliminary output is the turn's memory, not an answer.
          if (
            isToolPart(part) &&
            (part.state === "input-available" || isArriving(part))
          ) {
            danglingParts.push(part);
          }
        }
      }

      // Written together so a run holding several of them costs about one
      // write, which is what keeps the sweep inside a stop's deadline.
      await Promise.all(
        danglingParts.map((part) =>
          saveStoppedToolCallPart({
            part,
            reason: input.stopReason ?? "unknown",
            chatId: input.chatId,
          }),
        ),
      );
    }),

    /**
     * Writes that the turn ended, and how, from what it replied, then waits
     * for everything it wrote to land.
     */
    endTurn: fromPromise<
      void,
      {
        error: unknown;
        sessionId: StoreId.Session;
        chatId: ChatId;
        wasStopped: boolean;
      }
    >(async ({ input: { chatId, sessionId, ...ended } }) => {
      const here = thisDevice();
      const turns = await ChatReads.turns({ chatId, sessionId });
      const turn = turns.unwrapOr([]).findLast(({ device }) => device === here);
      const written = await ChatWrites.turnEnded(
        chatId,
        sessionId,
        turnOutcome({ ...ended, replies: turn?.replies ?? [] }),
      );
      await ChatWrites.landed(chatId);
      if (written.isErr()) {
        throw new Error(written.error.message);
      }
    }),

    untilConnected: fromPromise(({ signal }) => untilConnected(signal)),

    llmRequestLogic,

    onFinish: fromPromise<
      void,
      {
        agent: AnyAgent;
        model: AIGatewayModel.Type;
        parentMessageId: StoreId.Message;
        services: WorkspaceServices;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input, signal }) => {
      await input.agent.onFinish(
        {
          model: input.model,
          parentMessageId: input.parentMessageId,
          sessionId: input.sessionId,
          signal,
          chatId: input.chatId,
        },
        input.services,
      );
    }),

    onStart: fromPromise<
      void,
      {
        agent: AnyAgent;
        parentMessageId: StoreId.Message;
        services: WorkspaceServices;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input, signal }) => {
      const began = await ChatWrites.turnBegan(input.chatId, input.sessionId, {
        after: input.parentMessageId,
      });
      if (began.isErr()) {
        throw new Error(began.error.message);
      }
      return input.agent.onStart(
        {
          sessionId: input.sessionId,
          signal,
          chatId: input.chatId,
        },
        input.services,
      );
    }),

    saveOutputLimitMessage: fromPromise<
      void,
      {
        continuations: number;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      const now = getCurrentDate();
      const messageId = StoreId.newMessageId();

      const result = await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: {
            createdAt: now,
            finishReason: "length",
            modelId: SYNTHETIC_MODEL_ID,
            providerId: "system",
            sessionId: input.sessionId,
            synthetic: true,
          },
          // The reply above is the model's own words and this is not, so it is a
          // hidden data part the transcript draws as a card, and the model
          // reads it as a system note on the next user turn (see
          // `outputLimitModelNote`).
          parts: [
            {
              data: { continuations: input.continuations },
              metadata: {
                createdAt: now,
                id: StoreId.newPartId(),
                messageId,
                sessionId: input.sessionId,
              },
              type: "data-outputLimit",
            },
          ],
          role: "assistant",
        },
        input.chatId,
      );

      if (result.isErr()) {
        throw new Error(
          `Failed to save output limit message: ${JSON.stringify(result.error)}`,
        );
      }
    }),

    /**
     * Records why a turn whose steps kept repeating stopped: an error on a
     * message of its own, so the person gets the card a reply that repeated
     * itself gets and a task's chat hears that it failed.
     */
    saveRepeatedStepsMessage: fromPromise<
      void,
      { sessionId: StoreId.Session; chatId: ChatId }
    >(async ({ input }) => {
      const result = await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: {
            createdAt: getCurrentDate(),
            error: {
              kind: "repetition",
              message: `The turn's last ${REPEATED_STEPS_MAX.toString()} steps made the same tool calls and got the same results`,
              repeatedSteps: true,
            },
            finishReason: "error",
            modelId: SYNTHETIC_MODEL_ID,
            providerId: "system",
            sessionId: input.sessionId,
            synthetic: true,
          },
          parts: [],
          role: "assistant",
        },
        input.chatId,
      );
      if (result.isErr()) {
        throw new Error(
          `Failed to save repeated steps message: ${JSON.stringify(result.error)}`,
        );
      }
    }),

    /**
     * Writes the messages that arrived mid-turn into the transcript, in the
     * order they came, and answers with their ids. The request that follows
     * reads the whole transcript, so nothing else has to carry them. The
     * agent first hears what the session held before them (`onJoin`).
     */
    saveSteeringMessages: fromPromise<
      StoreId.Message[],
      {
        agent: AnyAgent;
        messages: SessionMessage.UserWithParts[];
        savedIds: StoreId.Message[];
        services: WorkspaceServices;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      const { chatId, sessionId } = input;
      const history = await ChatReads.history({ chatId, sessionId });
      if (history.isErr()) {
        throw new Error(history.error.message);
      }
      const joining = history.value.messages.findIndex((message) =>
        input.messages.some(({ id }) => id === message.id),
      );
      await input.agent.onJoin(
        {
          chatId,
          messages: history.value.messages.slice(
            0,
            joining === -1 ? undefined : joining,
          ),
          sessionId,
        },
        input.services,
      );
      const ids: StoreId.Message[] = [];
      for (const message of input.messages) {
        if (input.savedIds.includes(message.id)) {
          ids.push(message.id);
          continue;
        }
        const saved = await ChatWrites.saveMessageWithParts(
          message,
          input.chatId,
        );
        if (saved.isErr()) {
          throw new Error(saved.error.message);
        }
        ids.push(saved.value.id);
      }
      return ids;
    }),

    /**
     * Whether the turn goes on, and if it stops, whether it stopped because
     * the model kept running out of room to write.
     *
     * A reply cut off at the output limit is text with no tool call, which the
     * agent's own answer reads as a turn that finished, so the run of `length`
     * finishes is counted here and overrides it: the turn carries on until the
     * reply is whole or the bound is reached. A turn that would go on stops
     * when its steps only repeat.
     */
    shouldContinue: fromPromise<
      ShouldContinueResult,
      {
        agent: AnyAgent;
        services: WorkspaceServices;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      const messageResults = await ChatReads.history({
        chatId: input.chatId,
        sessionId: input.sessionId,
      });

      if (messageResults.isErr()) {
        throw new Error(
          `Error loading messages: ${JSON.stringify(messageResults.error)}`,
        );
      }

      const run = outputLimitRun(messageResults.value.messages);
      if (run >= MAX_OUTPUT_LIMIT_REPLIES) {
        return { continue: false, outputLimitContinuations: run - 1 };
      }
      if (run > 0) {
        return { continue: true, outputLimitContinuations: run - 1 };
      }

      const { messages } = messageResults.value;
      if (repeatedSteps(messages) >= REPEATED_STEPS_MAX) {
        return {
          continue: false,
          outputLimitContinuations: 0,
          repeatedSteps: true,
        };
      }

      return {
        continue: await input.agent.shouldContinue(
          {
            chatId: input.chatId,
            messages,
            sessionId: input.sessionId,
          },
          input.services,
        ),
        outputLimitContinuations: 0,
      };
    }),
  },

  delays: {
    connectionRetry: ({ context }) => connectionRetryMs(context.sessionId),
    llmRequestChunkTimeoutMs: ({ context }) => context.llmRequestChunkTimeoutMs,
    requestAbortBackstop: REQUEST_ABORT_BACKSTOP_MS,
    retryBackoff: ({ context }) =>
      retryDelayMs({
        baseMs: context.baseLLMRetryDelayMs,
        retryAfterMs: context.retryAfterMs,
        retryCount: context.retryCount,
      }),
  },

  types: {
    context: {} as {
      agent: AnyAgent;
      /** The attempt in flight failed for want of the internet, to try again once it is back (`isOfflineFailure`); cleared as each starts. */
      awaitsConnection: boolean;
      baseLLMRetryDelayMs: number;
      /** What was chosen for `model`; see `turnRequest`. */
      choice?: ModelChoice | null | undefined;
      error?: unknown;
      llmRequestChunkTimeoutMs: number;
      maxAttemptCount: number;
      model: AIGatewayModel.Type;
      /** Replies the turn spent continuing one the output limit cut off, when that is why it stopped. */
      outputLimitContinuations: number;
      parentMessageId: StoreId.Message;
      parentRef: ParentActorRef;
      /**
       * An attempt ended without handing its calls to the queue, so some of
       * this run's tool parts may still read `input-*` and the finish sweeps.
       */
      partsLeftBehind: boolean;
      /** Aborts the request in flight, with why, while the machine waits for it; one per request. */
      requestStop?: AbortController;
      /** When the attempt in flight started. */
      requestedAt: number;
      /** How long the failed attempt's provider asked to wait before the next; cleared as each starts. */
      retryAfterMs?: number;
      /** The attempt in flight timed out or failed in a way another attempt can fix; cleared as each starts. */
      retryable: boolean;
      retryCount: number;
      /** Children of `ExecutingToolCalls` that have not finished yet. */
      runningToolCallActorIds: ToolCallActorId[];
      /** Steering messages the sender wrote to the store on arrival. */
      savedSteerIds: StoreId.Message[];
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      /** Failed attempts the computer slept through or just before, which spend none of `maxAttemptCount`. */
      sleptAttemptCount: number;
      /** Messages waiting for the next point between steps; see `steer`. */
      steeringMessages: SessionMessage.UserWithParts[];
      stepCount: number;
      /** Set when a stop, or an error no attempt after it can fix, ends the run. */
      stopReason?: StopReason;
      chatId: ChatId;
      /** The step's calls that have not finished, the running ones included, in the order the model made them. */
      toolCallQueue: SessionMessagePart.ToolPartInputAvailable[];
      /** Calls started early that asked to run in their turn (`NeedsItsTurn`). */
      toolCallsNeedingTurn: ToolCallActorId[];
      /**
       * The last attempt was refused for size. The retry after a refusal is
       * the one that rolls the window over (`lib/context-overflow.ts`), at
       * most once per run of refusals, so a second refusal in a row would be
       * answered by the same request again.
       */
      refusedForSize: boolean;
      /** A stop ended the turn, rather than one that came as it was finishing. */
      wasStopped: boolean;
    },
    events: {} as AgentMachineEvent,
    input: {} as {
      agent: AnyAgent;
      baseLLMRetryDelayMs: number;
      choice?: ModelChoice | null | undefined;
      llmRequestChunkTimeoutMs: number;
      model: AIGatewayModel.Type;
      parentMessageId: StoreId.Message;
      parentRef: ParentActorRef;
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      chatId: ChatId;
    },
    output: {} as AgentResult,
  },
}).createMachine({
  context: ({ input }) => ({
    agent: input.agent,
    awaitsConnection: false,
    baseLLMRetryDelayMs: input.baseLLMRetryDelayMs,
    choice: input.choice,
    llmRequestChunkTimeoutMs: input.llmRequestChunkTimeoutMs,
    maxAttemptCount: MAX_ATTEMPT_COUNT,
    model: input.model,
    outputLimitContinuations: 0,
    parentMessageId: input.parentMessageId,
    parentRef: input.parentRef,
    services: input.services,
    partsLeftBehind: false,
    refusedForSize: false,
    requestedAt: 0,
    retryable: false,
    retryCount: 0,
    runningToolCallActorIds: [],
    savedSteerIds: [],
    sessionId: input.sessionId,
    sleptAttemptCount: 0,
    steeringMessages: [],
    stepCount: 0,
    chatId: input.chatId,
    toolCallQueue: [],
    toolCallsNeedingTurn: [],
    wasStopped: false,
  }),
  id: "agent",
  initial: "Starting",
  on: {
    "*": {
      actions: ({ event, self }) => {
        logUnhandledEvent({
          captureException: report,
          event,
          self,
        });
      },
    },
    steer: {
      actions: assign({
        choice: ({ context, event }) =>
          event.choice === undefined ? context.choice : event.choice,
        savedSteerIds: ({ context, event }) =>
          event.saved
            ? [...context.savedSteerIds, event.value.id]
            : context.savedSteerIds,
        steeringMessages: ({ context, event }) => [
          ...context.steeringMessages,
          event.value,
        ],
      }),
    },
    withdraw: {
      actions: assign({
        savedSteerIds: ({ context, event }) =>
          context.savedSteerIds.filter((id) => id !== event.messageId),
        steeringMessages: ({ context, event }) =>
          context.steeringMessages.filter(
            (message) => message.id !== event.messageId,
          ),
      }),
    },
    stop: {
      // Recorded so the finalizing sweep can say why each part it closes
      // stopped: by the user, by a newer message superseding the reply, or,
      // with no reason, by an error-driven finish.
      actions: assign({
        stopReason: ({ event }) => event.reason ?? "manual",
        wasStopped: true,
      }),
      target: ".Finishing",
    },
  },
  states: {
    Done: {
      // Note: We could use type: "done" here, but we don't want to trigger
      // the XState "done" event when the agent is stopped, which logs a warning.
      entry: ({ context }) => {
        context.parentRef.send({
          type: "agent.done",
          value: { error: context.error },
        });
      },
      on: { stop: {} },
    },

    /**
     * Runs the step's calls, each as soon as what it could depend on is done
     * (`startableToolCalls`), looking again whenever one finishes.
     *
     * Each call is a child of its own, so a stop or a timeout reaches every
     * call in flight and each writes its own stopped part.
     */
    ExecutingToolCalls: {
      always: {
        guard: ({ context }) => context.runningToolCallActorIds.length === 0,
        target: "MaybeExecutingToolCalls",
      },
      entry: "startToolCalls",
      // Only a machine-level transition (an error) leaves with calls still
      // running; a stop waits here for every call to write its own record.
      exit: enqueueActions(({ context, enqueue }) => {
        for (const id of context.runningToolCallActorIds) {
          enqueue.stopChild(id);
        }
        enqueue.assign({ runningToolCallActorIds: [] });
      }),
      on: {
        // Handled here instead of falling through to the machine-level `stop`:
        // leaving this state hard-stops the children, which skips their own
        // `stop` handlers and leaves the tool parts stuck in `input-available`.
        // Staying put lets each child write its own stopped part first, and
        // `MaybeExecutingToolCalls` routes to `Finishing` once they are done.
        stop: {
          actions: enqueueActions(({ context, enqueue, event }) => {
            enqueue.assign({
              stopReason: event.reason ?? "manual",
              wasStopped: true,
            });
            for (const id of context.runningToolCallActorIds) {
              enqueue.sendTo(id, { reason: event.reason, type: "stop" });
            }
          }),
        },
        "xstate.done.actor.*": {
          actions: [
            assign(({ context, event }) =>
              event.output.needsTurn
                ? withToolCallNeedingTurn(context, event.actorId)
                : withoutFinishedToolCall(context, event.actorId),
            ),
            "startToolCalls",
          ],
        },
        "xstate.error.actor.*": {
          actions: [
            "assignEventError",
            assign(({ context, event }) =>
              withoutFinishedToolCall(context, event.actorId),
            ),
            "startToolCalls",
          ],
        },
      },
    },

    Finishing: {
      entry: ({ context }) => {
        endConnectionWait(context.sessionId);
      },
      initial: "RunningOnFinish",
      // Already finishing: a stop says why, for the sweep, and runs nothing
      // again, since `onFinish` consumes what it reads.
      on: {
        stop: {
          actions: assign({
            stopReason: ({ event }) => event.reason ?? "manual",
          }),
        },
      },
      states: {
        FinalizingDanglingToolCalls: {
          invoke: {
            input: ({ context }) => ({
              parentMessageId: context.parentMessageId,
              sessionId: context.sessionId,
              stopReason: context.stopReason,
              chatId: context.chatId,
            }),
            onDone: "EndingTurn",
            onError: { actions: "assignEventError", target: "EndingTurn" },
            src: "finalizeDanglingToolCalls",
          },
        },
        /**
         * The turn is over once its end and all it wrote are in the chat's
         * files, so everything that hears `agent.done` (the session's end,
         * and the wake, retitle and unread mark it starts) reads all of it.
         */
        EndingTurn: {
          invoke: {
            input: ({ context }) => ({
              error: context.error,
              sessionId: context.sessionId,
              chatId: context.chatId,
              wasStopped: context.wasStopped,
            }),
            onDone: "#agent.Done",
            onError: { actions: "assignEventError", target: "#agent.Done" },
            src: "endTurn",
          },
        },
        MaybeFinalizingDanglingToolCalls: {
          always: [
            {
              // Every attempt of this run handed its tool parts to the queues,
              // both queues are drained, and no stop cut a call short, so
              // nothing of this run is left in `input-*` and the sweep would
              // buy the turn nothing for the read it costs.
              guard: ({ context }) =>
                !context.partsLeftBehind &&
                context.stopReason === undefined &&
                context.toolCallQueue.length === 0,
              target: "EndingTurn",
            },
            { target: "FinalizingDanglingToolCalls" },
          ],
        },
        RunningOnFinish: {
          invoke: {
            input: ({ context }) => ({
              agent: context.agent,
              model: context.model,
              parentMessageId: context.parentMessageId,
              services: context.services,
              sessionId: context.sessionId,
              chatId: context.chatId,
            }),
            onDone: "MaybeFinalizingDanglingToolCalls",
            onError: {
              actions: "assignEventError",
              target: "MaybeFinalizingDanglingToolCalls",
            },
            src: "onFinish",
          },
        },
      },
    },

    /**
     * One request to the model, and every way out of it waits for the request
     * to return: a stop or the chunk timeout aborts it through `requestStop`,
     * with why, and the machine leaves once it has returned, so what it was
     * holding is written before anything after it reads the records.
     */
    LLMStreaming: {
      entry: assign({
        awaitsConnection: false,
        requestedAt: () => Date.now(),
        requestStop: () => new AbortController(),
        retryAfterMs: undefined,
        retryable: false,
      }),
      initial: "Streaming",
      invoke: {
        input: ({ context, self }) => ({
          agent: context.agent,
          choice: context.choice,
          model: context.model,
          self,
          services: context.services,
          sessionId: context.sessionId,
          stepCount: context.stepCount,
          stop: context.requestStop?.signal,
          chatId: context.chatId,
        }),
        onDone: [
          {
            // A reply the model finished: its calls run next. A message that
            // was stored before the request read the history, as one sent
            // while a summary was written is or one queued behind the message
            // this turn began with, has been answered by it, so it is not
            // said again. The session's queue holds some this turn was never
            // handed, so it hears of all that was read.
            actions: [
              ({ context }) => {
                endConnectionWait(context.sessionId);
              },
              ({ context, event: { output } }) => {
                if (output.read) {
                  context.parentRef.send({
                    type: "agent.consumedSteer",
                    value: { messageIds: [...output.read] },
                  });
                }
              },
              assign(({ context, event: { output } }) => ({
                refusedForSize: false,
                retryCount: 0,
                sleptAttemptCount: 0,
                savedSteerIds: context.savedSteerIds.filter(
                  (id) => !output.read?.has(id),
                ),
                steeringMessages: context.steeringMessages.filter(
                  (message) => !output.read?.has(message.id),
                ),
                toolCallQueue: output.parts.filter(
                  (part): part is SessionMessagePart.ToolPartInputAvailable =>
                    isToolPart(part) && part.state === "input-available",
                ),
              })),
            ],
            guard: ({ context, event: { output } }) =>
              context.requestStop?.signal.aborted !== true &&
              getErrorAction(output.message).type === "continue",
            target: "MaybeExecutingToolCalls",
          },
          {
            // An abort of ours already says why. Otherwise the reply's error
            // does: one another attempt can fix, or one where the request
            // ended itself in a way no retry helps (its own abort, a full
            // disk, a refused credential).
            actions: assign(({ context, event: { output } }) => {
              if (context.requestStop?.signal.aborted) {
                return {};
              }
              if (isOfflineFailure(context, output.message)) {
                return { awaitsConnection: true };
              }
              const action = getErrorAction(output.message).type;
              const error = output.message.metadata.error;
              const refusedForSize =
                error !== undefined &&
                "classification" in error &&
                error.classification === "context-overflow";
              if (refusedForSize && context.refusedForSize) {
                return { stopReason: "manual" as const };
              }
              if (action === "retry") {
                return {
                  refusedForSize,
                  retryAfterMs:
                    error?.kind === "api-call" ? error.retryAfterMs : undefined,
                  retryable: true,
                };
              }
              return action === "stop" ? { stopReason: "manual" as const } : {};
            }),
            target: "MaybeRetrying",
          },
        ],
        onError: { actions: "assignEventError", target: "MaybeRetrying" },
        src: "llmRequestLogic",
      },
      on: {
        stop: {
          actions: [
            assign({
              stopReason: ({ event }) => event.reason ?? "manual",
              wasStopped: true,
            }),
            ({ context, event }) => {
              context.requestStop?.abort(event.reason ?? "manual");
            },
          ],
          target: ".Aborting",
        },
      },
      states: {
        /**
         * Aborted, and waiting for the request to return. A request that
         * never does is left behind after `REQUEST_ABORT_BACKSTOP_MS`, still
         * writing on its own, and the finish sweeps whatever it left.
         */
        Aborting: {
          after: { requestAbortBackstop: "#agent.MaybeRetrying" },
          on: {
            "llmRequest.chunkReceived": {},
            stop: {
              actions: assign({
                stopReason: ({ event }) => event.reason ?? "manual",
                wasStopped: true,
              }),
            },
          },
        },
        Streaming: {
          after: {
            llmRequestChunkTimeoutMs: [
              {
                // Still in the app's own line, or the reply so far waits for
                // room on a full disk, so no provider has gone quiet.
                guard: ({ context }) =>
                  inHostedLineSince(context.sessionId) !== undefined ||
                  waitsForRoom(context.sessionId),
                reenter: true,
                target: "Streaming",
              },
              {
                actions: [
                  assign(({ context }) => ({
                    awaitsConnection: isOfflineFailure(context),
                    retryable: true,
                  })),
                  ({ context }) => {
                    context.requestStop?.abort("timeout");
                  },
                ],
                target: "Aborting",
              },
            ],
          },
          on: {
            // Starts the chunk timeout over.
            "llmRequest.chunkReceived": { reenter: true, target: "Streaming" },
          },
        },
      },
    },

    /**
     * Where an attempt that handed nothing to the queue goes: tried again when
     * another attempt can help and one is left, and otherwise the turn ends.
     */
    MaybeRetrying: {
      always: [
        {
          actions: assign({ error: undefined }),
          guard: ({ context }) =>
            context.stopReason === undefined && context.awaitsConnection,
          target: "WaitingForConnection",
        },
        {
          // An error the failed attempt threw is not the turn's once another
          // attempt runs: only the last attempt's error says how it ended.
          actions: assign({
            error: undefined,
            retryCount: ({ context }) => context.retryCount + 1,
          }),
          guard: ({ context }) =>
            context.stopReason === undefined &&
            context.retryable &&
            // A provider asking for a longer wait than that has a limit the
            // person should see now, rather than a turn that sits silent.
            (context.retryAfterMs ?? 0) <= MAX_RETRY_AFTER_MS &&
            // The first request spent one of the attempts.
            context.retryCount + 1 <
              context.maxAttemptCount + context.sleptAttemptCount,
          target: "RetryingWithDelay",
        },
        { target: "Finishing" },
      ],
      entry: assign({
        partsLeftBehind: true,
        sleptAttemptCount: ({ context }) =>
          sleepsBetween(context.requestedAt - WAKING_MS, Date.now()).length > 0
            ? context.sleptAttemptCount + 1
            : context.sleptAttemptCount,
      }),
    },

    MaybeContinuing: {
      invoke: {
        input: ({ context }) => ({
          agent: context.agent,
          services: context.services,
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: [
          {
            guard: ({ event: { output } }) => {
              return output.continue;
            },
            target: "MaybeStartingLLMRequest",
          },
          {
            actions: assign({
              outputLimitContinuations: ({ event: { output } }) =>
                output.outputLimitContinuations,
            }),
            guard: ({ event: { output } }) => {
              return output.outputLimitContinuations > 0;
            },
            target: "SavingOutputLimitMessage",
          },
          {
            guard: ({ event: { output } }) => output.repeatedSteps === true,
            target: "SavingRepeatedStepsMessage",
          },
          { target: "Finishing" },
        ],
        onError: {
          actions: "assignEventError",
          target: "Finishing",
        },
        src: "shouldContinue",
      },
    },

    MaybeExecutingToolCalls: {
      always: [
        {
          guard: ({ context }) => context.stopReason !== undefined,
          target: "Finishing",
        },
        {
          guard: ({ context }) => context.toolCallQueue.length > 0,
          target: "ExecutingToolCalls",
        },
        {
          target: "MaybeSteering",
        },
      ],
    },

    MaybeStartingLLMRequest: {
      always: [
        {
          actions: assign({
            stepCount: ({ context }) => context.stepCount + 1,
          }),
          target: "LLMStreaming",
        },
      ],
    },

    /**
     * The point between steps where a message that arrived mid-turn is heard.
     * Every tool call of the step is done and nothing is pending, so a user
     * message written here lands after the results it should follow, and the
     * next request is the first to see it. A message that arrives after this
     * check is either heard at the next step or, when the turn ends first,
     * run by the session as a turn of its own.
     */
    MaybeSteering: {
      always: [
        {
          guard: ({ context }) => context.steeringMessages.length > 0,
          target: "SavingSteeringMessages",
        },
        { target: "MaybeContinuing" },
      ],
    },

    RetryingWithDelay: {
      after: {
        retryBackoff: {
          target: "LLMStreaming",
        },
      },
    },

    /**
     * The computer is offline, so the turn waits for the internet rather than
     * spending its attempts on it, and then has all of them. It tries now and
     * then all the same (`connectionRetryMs`), so a computer that only reads
     * as offline goes on working.
     */
    WaitingForConnection: {
      after: { connectionRetry: "LLMStreaming" },
      entry: [
        assign({ retryCount: 0, sleptAttemptCount: 0 }),
        ({ context }) => {
          startConnectionWait(context.sessionId);
        },
      ],
      invoke: { onDone: "RetryingWithDelay", src: "untilConnected" },
    },

    SavingOutputLimitMessage: {
      invoke: {
        input: ({ context }) => ({
          continuations: context.outputLimitContinuations,
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: "Finishing",
        onError: { actions: "assignEventError", target: "Finishing" },
        src: "saveOutputLimitMessage",
      },
    },

    SavingRepeatedStepsMessage: {
      invoke: {
        input: ({ context }) => ({
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: "Finishing",
        onError: { actions: "assignEventError", target: "Finishing" },
        src: "saveRepeatedStepsMessage",
      },
    },

    Starting: {
      // Left behind by a turn that was cut off rather than finished.
      entry: ({ context }) => {
        endConnectionWait(context.sessionId);
      },
      invoke: {
        input: ({ context }) => ({
          agent: context.agent,
          parentMessageId: context.parentMessageId,
          services: context.services,
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: "MaybeStartingLLMRequest",
        onError: { actions: "assignEventError", target: "Finishing" },
        src: "onStart",
      },
    },

    /**
     * The saved messages are a new request, so the loop goes straight to the
     * model rather than asking whether the last reply left anything to do.
     */
    SteeringMessagesSaved: {
      always: [
        {
          guard: ({ context }) => context.steeringMessages.length > 0,
          target: "SavingSteeringMessages",
        },
        { target: "MaybeStartingLLMRequest" },
      ],
    },

    SavingSteeringMessages: {
      invoke: {
        input: ({ context }) => ({
          agent: context.agent,
          messages: context.steeringMessages,
          savedIds: context.savedSteerIds,
          services: context.services,
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        // Only what was written leaves: a message that arrived meanwhile is
        // written next, before the request that answers them all.
        onDone: {
          actions: [
            ({ context, event }) => {
              context.parentRef.send({
                type: "agent.consumedSteer",
                value: { messageIds: event.output },
              });
            },
            assign(({ context, event }) => ({
              savedSteerIds: context.savedSteerIds.filter(
                (id) => !event.output.includes(id),
              ),
              steeringMessages: context.steeringMessages.filter(
                (message) => !event.output.includes(message.id),
              ),
            })),
          ],
          target: "SteeringMessagesSaved",
        },
        onError: {
          actions: "assignEventError",
          target: "Finishing",
        },
        src: "saveSteeringMessages",
      },
    },
  },
});

export type AgentMachineActorRef = ActorRefFrom<typeof agentMachine>;

/**
 * How many independent calls run at once, and how many read-only ones beside
 * them. A step asking for more starts the next as one ends, so twenty
 * searches are not twenty provider requests opened together, each a model
 * call on a plan with its own limits, and twenty image reads are not twenty
 * decodes in memory at once. Each kind has its own count, so searches never
 * hold up the reads behind them. Eight is the number that showed the cost of
 * running them one at a time, and a plan served sixteen concurrent searches
 * without refusing any.
 */
const MAX_CONCURRENT_TOOL_CALLS = 8;

/**
 * Attempts a turn's request gets, the first included. Five retries at waits
 * doubling to ten seconds outlast a provider's busy spell of half a minute.
 */
const MAX_ATTEMPT_COUNT = 6;

/** How long a turn waits for the internet to come back, in time the computer is awake, before it ends on the error. */
const MAX_CONNECTION_WAIT_MS = ms("6 hours");

/** How long after a sleep a request still finds the network coming back up. */
const WAKING_MS = ms("30 seconds");

/**
 * Whether a failed attempt is one to wait out offline: the computer has no
 * internet, the model needs it, and the failure is one another attempt can
 * fix, whichever way its provider words it, or a timeout, which has no
 * `message`. False once the turn has waited `MAX_CONNECTION_WAIT_MS`.
 */
function isOfflineFailure(
  {
    model,
    services: { models },
    sessionId,
  }: {
    model: AIGatewayModel.Type;
    services: Pick<WorkspaceServices, "models">;
    sessionId: StoreId.Session;
  },
  message?: SessionMessage.Assistant,
): boolean {
  if (!isOffline()) {
    return false;
  }
  const error = message?.metadata.error;
  if (
    message &&
    !(
      error &&
      "classification" in error &&
      error.classification === "transient"
    )
  ) {
    return false;
  }
  const connection = models
    .getAIProviderConfigs()
    .find((config) => config.id === model.params.providerConfigId);
  if (connection && isLocalConnection(connection)) {
    return false;
  }
  const now = Date.now();
  return (
    awakeMs(connectionWaitSince(sessionId) ?? now, now) < MAX_CONNECTION_WAIT_MS
  );
}

interface ToolCallsInHand {
  runningToolCallActorIds: ToolCallActorId[];
  toolCallQueue: SessionMessagePart.ToolPartInputAvailable[];
  toolCallsNeedingTurn: ToolCallActorId[];
}

/**
 * The calls that can start now, beside the ones running:
 *
 * - An independent call (a web search, a fetch of a public page) at once,
 *   wherever it stands: nothing ahead can change what it finds, and nothing
 *   behind waits for it.
 * - Any other in its turn. A read-only one starts once every call ahead of it
 *   that can change something is done, beside the reads around it, and one
 *   that can change something starts once everything ahead of it is done and
 *   runs alone.
 */
function startableToolCalls({
  runningToolCallActorIds,
  toolCallQueue,
  toolCallsNeedingTurn,
}: ToolCallsInHand) {
  const calls = toolCallQueue.map((part) => {
    const id = toolCallActorId(part);
    const tool = getToolByType(part.type);
    return {
      early:
        !toolCallsNeedingTurn.includes(id) &&
        tool.isIndependent(part.input as never),
      isReadOnly: tool.readOnly,
      isRunning: runningToolCallActorIds.includes(id),
      part,
    };
  });
  const inTurn = calls.filter(({ early }) => !early);
  const firstWrite = inTurn.findIndex(({ isReadOnly }) => !isReadOnly);
  const mayRun = new Set([
    ...calls.filter(({ early }) => early).slice(0, MAX_CONCURRENT_TOOL_CALLS),
    ...(firstWrite === -1 ? inTurn : inTurn.slice(0, firstWrite || 1)).slice(
      0,
      MAX_CONCURRENT_TOOL_CALLS,
    ),
  ]);
  return calls.filter((call) => mayRun.has(call) && !call.isRunning);
}

/**
 * Keyed by the part's own id rather than the provider's `toolCallId`: a
 * provider that repeats a call id within a step would otherwise spawn two
 * children under one id, the second replacing the first, and the first to
 * finish would take both off the queue.
 */
function toolCallActorId(
  part: SessionMessagePart.ToolPartInputAvailable,
): ToolCallActorId {
  return `toolCall:${part.metadata.id}`;
}

/** The call is no longer running, and waits in its place for its turn. */
function withToolCallNeedingTurn(context: ToolCallsInHand, actorId: string) {
  const ids = context.runningToolCallActorIds;
  return {
    runningToolCallActorIds: ids.filter((id) => id !== actorId),
    toolCallsNeedingTurn: [
      ...context.toolCallsNeedingTurn,
      ...ids.filter((id) => id === actorId),
    ],
  };
}

function withoutFinishedToolCall(context: ToolCallsInHand, actorId: string) {
  return {
    runningToolCallActorIds: context.runningToolCallActorIds.filter(
      (id) => id !== actorId,
    ),
    toolCallQueue: context.toolCallQueue.filter(
      (part) => toolCallActorId(part) !== actorId,
    ),
  };
}
