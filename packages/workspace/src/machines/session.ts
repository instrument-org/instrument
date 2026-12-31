import {
  type AIGatewayModel,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import { alphabetical, isEqual, pick, unique } from "radashi";
import invariant from "tiny-invariant";
import {
  type ActorRef,
  type ActorRefFrom,
  type AnyMachineSnapshot,
  assign,
  enqueueActions,
  fromPromise,
  setup,
  stopChild,
} from "xstate";

import { type AnyAgent } from "../agents/types";
import { createAssignEventError } from "../lib/assign-event-error";
import { type WorkspaceServices } from "../lib/workspace-services";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { MID_TURN_NOTE } from "../lib/chat/mid-turn";
import { logUnhandledEvent } from "../lib/log-unhandled-event";
import { sessionRole } from "../lib/chat/children";
import { recordChanged } from "../lib/record-changes";
import { isSameModelAndConnection } from "../lib/model-change";
import { isTypedByUser } from "../lib/typed-by-user";
import { interruptWaits } from "../lib/wait-interrupts";
import {
  sentTogether,
  sentWithFirst,
  type WhenDoneSend,
} from "../lib/chat/when-done";
import { letGoOfDraft } from "../lib/drafts/under-way";
import { report } from "../lib/reporter";
import { publisher } from "../rpc/publisher";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { type SessionTag } from "../schemas/chat-agent-status";
import { type ChatId } from "../schemas/chat-id";
import {
  agentMachine,
  type AgentMachineActorRef,
  type AgentParentEvent,
} from "./agent";
import { type StopNotice } from "../schemas/stop-notice";
import { type StopReason } from "./execute-tool-call";
import { STOP_FAILSAFE_MS } from "../lib/chat/stop-failsafe";
import { holdSavesForRoom, letSavesFail } from "../lib/room-wait";

export type SessionMachineParentEvent = {
  type: "session.done";
  value: {
    actorId: string;
    error?: unknown;
    chatId: ChatId;
  };
};

type ParentActorRef = Pick<
  ActorRef<AnyMachineSnapshot, SessionMachineParentEvent>,
  "send"
>;

type SessionMachineEvent =
  | AgentParentEvent
  | {
      /** Stop the step in flight so the message runs as the next turn. */
      interrupt?: boolean;
      /**
       * The model the sender picked, which the next turn this session starts
       * runs on. A step already in flight finishes on the model it began with.
       */
      model: AIGatewayModel.Type;
      /** What the sender chose for `model`; see `turnRequest`. */
      choice?: ModelChoice | null | undefined;
      saved?: boolean;
      type: "addMessage";
      value: SessionMessage.UserWithParts;
    }
  | { notice?: StopNotice; reason?: StopReason; type: "stop" }
  /**
   * Take a queued message back out before the agent reads it (`takeBackQueued`).
   * Refused, leaving the queue as it is, once the agent has begun writing it
   * into its turn or starting a turn on it.
   */
  | { messageId: StoreId.Message; type: "withdraw" }
  /**
   * A message to go once the turn ends, held unwritten until then. Taken
   * only while the agent runs; at any other moment the sender finds it not
   * taken and sends the message as it would any other.
   */
  | { send: WhenDoneSend; type: "sendWhenDone" }
  /** New words for a message waiting for the turn to end. */
  | { id: string; prompt: string; type: "editWhenDone" }
  /** Lets go of messages waiting for the turn to end; the caller has them. */
  | { ids: string[]; type: "dropWhenDone" }
  | { type: "done" }
  | { type: "error"; value: { message: string } }
  | {
      /** The model the turn runs on, as `addMessage`'s. */
      model: AIGatewayModel.Type;
      choice?: ModelChoice | null | undefined;
      type: "runTurn";
    };

export const sessionMachine = setup({
  actions: {
    assignEventError: createAssignEventError(),

    clearAgentRef: assign({ agentRef: undefined }),

    // The person's Stop outranks one that lands after it, such as the chat's
    // own `instrument task stop` on the same task a moment later: theirs is the one the
    // chat is told of.
    rememberStopNotice: assign({
      stopNotice: ({ context, event }) =>
        context.stopNotice?.by === "person"
          ? context.stopNotice
          : ((event.type === "stop" ? event.notice : undefined) ??
            context.stopNotice),
    }),

    // What went together leaves the queue, written.
    leaveWritingTogether: assign(({ context }) => {
      const taken = context.writingTogether?.queued ?? [];
      return {
        queuedMessages: context.queuedMessages.filter(
          ({ id }) => !taken.includes(id),
        ),
        savedMessageIds: context.savedMessageIds.filter(
          (id) => !taken.includes(id),
        ),
        writingTogether: undefined,
      };
    }),

    dropFirstQueued: assign({
      queuedMessages: ({ context }) => context.queuedMessages.slice(1),
    }),

    forceStopAgent: stopChild(({ context }) => context.agentRef ?? "agent"),

    holdQueued: enqueueActions(({ context, enqueue }) => {
      enqueue.assign({ ...heldQueue(context), whenDone: [] });
      enqueue(() => {
        letGoWhenDone(context);
      });
    }),

    holdQueuedUnlessSuperseded: enqueueActions(
      ({ context, enqueue, event }) => {
        if (event.type === "stop" && event.notice !== undefined) {
          enqueue.assign({ ...heldQueue(context), whenDone: [] });
          enqueue(() => {
            letGoWhenDone(context);
          });
        }
      },
    ),

    // The window draws what waits for the turn to end from the chat's
    // activity, which reads it again on an agent change.
    announceWhenDone: ({ context }) => {
      recordChanged(context.chatId, "agent");
    },

    spawnAgentMachine: assign({
      // A stop belongs to the turn it ended, not to the one starting.
      stopNotice: () => undefined,
      agentRef: (
        { context, self, spawn },
        { parentMessageId }: { parentMessageId: StoreId.Message },
      ) =>
        spawn("agentMachine", {
          id: "agent",
          input: {
            agent: context.agent,
            baseLLMRetryDelayMs: context.baseLLMRetryDelayMs,
            llmRequestChunkTimeoutMs: context.llmRequestChunkTimeoutMs,
            // What is written to go together runs on what it was sent on.
            ...pick(context.writingTogether ?? context, ["choice", "model"]),
            parentMessageId,
            parentRef: self,
            services: context.services,
            sessionId: context.sessionId,
            chatId: context.chatId,
          },
        }),
    }),

    stopAgent: ({ context, event }) => {
      if (context.agentRef) {
        context.agentRef.send({
          reason: event.type === "stop" ? event.reason : undefined,
          type: "stop",
        });
      }
    },
  },

  actors: {
    agentMachine,

    cutOffTurn: fromPromise<
      void,
      { chatId: ChatId; sessionId: StoreId.Session }
    >(async ({ input: { chatId, sessionId } }) => {
      await ChatWrites.cutOffTurn(chatId, sessionId);
      await ChatWrites.turnEnded(chatId, sessionId, "stopped");
      await ChatWrites.landed(chatId);
    }),

    // Where a turn that brings no message of its own begins: everything the
    // agent writes from here lands after the newest message already stored, so
    // that message is the boundary the turn is measured from. Undefined when
    // the session is empty, which leaves the agent nothing to answer.
    getLastMessageId: fromPromise<
      StoreId.Message | undefined,
      { sessionId: StoreId.Session; chatId: ChatId }
    >(async ({ input }) => {
      const result = await ChatReads.messageIds({
        chatId: input.chatId,
        sessionId: input.sessionId,
      });
      if (result.isErr()) {
        throw new Error(result.error.message);
      }
      return result.value.at(-1);
    }),

    saveQueuedMessage: fromPromise<
      SessionMessage.WithParts,
      {
        message: SessionMessage.UserWithParts;
        saved: boolean;
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      const hasMismatchedSessionId = input.message.parts.some(
        (part) => part.metadata.sessionId !== input.sessionId,
      );
      if (hasMismatchedSessionId) {
        throw new Error(
          `Session ID mismatch: expected ${input.sessionId}, found parts with different session IDs`,
        );
      }
      if (input.saved) {
        return input.message;
      }
      const result = await ChatWrites.saveMessageWithParts(
        input.message,
        input.chatId,
      );
      if (result.isErr()) {
        throw new Error(result.error.message);
      }
      return result.value;
    }),

    /**
     * Writes what goes to the agent together (`sentTogether`), in order: the
     * queued messages it never read, then each message that waited for the
     * turn to end, written only now. Every one after the first is marked as
     * going with it. Answers with their ids, the last being what the turn
     * answers.
     */
    saveSentTogether: fromPromise<
      StoreId.Message[],
      {
        chatId: ChatId;
        queued: { message: SessionMessage.UserWithParts; saved: boolean }[];
        sessionId: StoreId.Session;
        whenDone: WhenDoneSend[];
      }
    >(async ({ input }) => {
      const ids: StoreId.Message[] = [];
      for (const { message, saved } of input.queued) {
        const [first] = ids;
        if (message.metadata.sessionId !== input.sessionId) {
          throw new Error("Session ID mismatch in a queued message");
        }
        const result =
          first === undefined
            ? saved
              ? undefined
              : await ChatWrites.saveMessageWithParts(message, input.chatId)
            : saved
              ? await ChatWrites.saveMessage(
                  sentWithFirst(message, first),
                  input.chatId,
                )
              : await ChatWrites.saveMessageWithParts(
                  sentWithFirst(message, first),
                  input.chatId,
                );
        if (result?.isErr()) {
          throw new Error(result.error.message);
        }
        ids.push(message.id);
      }
      let written = 0;
      try {
        for (const send of input.whenDone) {
          const [first] = ids;
          const message = await send.write({
            prompt: send.prompt,
            ...(first === undefined ? {} : { sentWith: first }),
          });
          ids.push(message.id);
          written += 1;
        }
      } catch (error) {
        // The sends a failed write leaves unwritten go back to the person.
        letGoWhenDone({
          chatId: input.chatId,
          whenDone: input.whenDone.slice(written),
        });
        throw error;
      }
      return ids;
    }),

    findSession: fromPromise<
      void,
      {
        sessionId: StoreId.Session;
        chatId: ChatId;
      }
    >(async ({ input: { sessionId, chatId } }) => {
      const existingSession = await ChatReads.session({
        chatId,
        sessionId,
      });
      // Every session is written before its first message: a chat's with
      // the chat, a task's when the chat starts it.
      if (existingSession.isErr()) {
        throw new Error(
          `Failed to get session: ${existingSession.error.message}`,
        );
      }
    }),
  },
  delays: {
    stopFailsafe: STOP_FAILSAFE_MS,
  },
  guards: {
    isAgentRefActive: ({ context }) =>
      context.agentRef?.getSnapshot().status === "active",
  },
  types: {
    context: {} as {
      agent: AnyAgent;
      agentRef?: AgentMachineActorRef;
      baseLLMRetryDelayMs: number;
      error?: unknown;
      /** Queued messages a stop held; see `holdQueued`. */
      heldMessageIds: StoreId.Message[];
      llmRequestChunkTimeoutMs: number;
      /** The model the newest queued message, or run, was asked of. */
      model: AIGatewayModel.Type;
      /** What was chosen for `model` with it. */
      choice?: ModelChoice | null | undefined;
      parentRef: ParentActorRef;
      queuedMessages: SessionMessage.UserWithParts[];
      runRequested: boolean;
      /** Queued messages the sender wrote to the store on arrival; see `addMessage`. */
      savedMessageIds: StoreId.Message[];
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      /** Whose stop ended a turn of this session; goes out with `session.done`. */
      stopNotice?: StopNotice;
      subscription?: { unsubscribe: () => void };
      chatId: ChatId;
      /** Messages waiting for the turn to end, oldest first; see `sendWhenDone`. */
      whenDone: WhenDoneSend[];
      /**
       * What is being written to go together (`sentTogether`), and whether a
       * stop held it meanwhile, leaving it written and unanswered.
       */
      writingTogether?: {
        choice: ModelChoice | null | undefined;
        held: boolean;
        model: AIGatewayModel.Type;
        queued: StoreId.Message[];
        whenDone: WhenDoneSend[];
      };
    },
    events: {} as SessionMachineEvent,
    input: {} as {
      agent: AnyAgent;
      baseLLMRetryDelayMs: number;
      llmRequestChunkTimeoutMs: number;
      model: AIGatewayModel.Type;
      choice?: ModelChoice | null | undefined;
      parentRef: ParentActorRef;
      queuedMessages: SessionMessage.UserWithParts[];
      runRequested?: boolean;
      /** Those of `queuedMessages` the sender wrote to the store on arrival. */
      savedMessageIds: StoreId.Message[];
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      chatId: ChatId;
    },
    tags: {} as SessionTag,
  },
}).createMachine({
  context: ({ input, self }) => {
    let previousTags: string[] = [];

    const subscription = self.subscribe((snapshot) => {
      const currentTags = alphabetical([...snapshot.tags], (tag) => tag);

      if (!isEqual(currentTags, previousTags)) {
        recordChanged(input.chatId, "agent");
        previousTags = currentTags;
      }
    });

    recordChanged(input.chatId, "agent");

    return {
      agent: input.agent,
      baseLLMRetryDelayMs: input.baseLLMRetryDelayMs,
      heldMessageIds: [],
      llmRequestChunkTimeoutMs: input.llmRequestChunkTimeoutMs,
      model: input.model,
      choice: input.choice,
      parentRef: input.parentRef,
      queuedMessages: input.queuedMessages,
      runRequested: input.runRequested ?? false,
      savedMessageIds: input.savedMessageIds,
      services: input.services,
      sessionId: input.sessionId,
      subscription,
      chatId: input.chatId,
      whenDone: [],
    };
  },
  id: "session",
  initial: "FindingSession",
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
    // A sender that wrote the message to the store first says so: the
    // transcript shows it the moment it was sent, the way a message app does,
    // and whoever runs it later reads it rather than writing it again.
    addMessage: {
      actions: [
        assign({
          choice: ({ event }) => event.choice,
          model: ({ event }) => event.model,
          queuedMessages: ({ context, event }) => [
            ...context.queuedMessages,
            event.value,
          ],
          savedMessageIds: ({ context, event }) =>
            event.saved
              ? [...context.savedMessageIds, event.value.id]
              : context.savedMessageIds,
        }),
        // A running agent hears it at its next point between steps and then
        // says so, which is what takes it back out of the queue. Until then it
        // stays queued, so a turn that ends first runs it as a turn of its own.
        // A message the user typed into a chat's working turn joins it the
        // same way, with a note that it arrived mid-turn, and the turn decides
        // what it is (lib/chat/mid-turn.ts), and its choice for the model is
        // the turn's from there. One sent on another model or account than
        // the turn's is for that one to answer, so it supersedes the turn:
        // the person picked the model and then sent. A sender that asks to interrupt,
        // as the Stop button does, supersedes the turn.
        enqueueActions(({ context, enqueue, event }) => {
          const agentRef = context.agentRef;
          const agent = agentRef?.getSnapshot();
          if (!agentRef || agent?.status !== "active") {
            return;
          }
          const typedIntoChat =
            sessionRole(context.chatId, context.sessionId) === "chat" &&
            isTypedByUser(event.value);
          // The session's own model is the message's by here, so the turn's is
          // read from the agent running it.
          const switchesModel =
            typedIntoChat &&
            !isSameModelAndConnection(agent.context.model, event.model);
          if (event.interrupt || switchesModel) {
            enqueue.raise({ reason: "superseded", type: "stop" });
            return;
          }
          // Only the agent's copy carries the note, written again with it as
          // the agent reads it. The queue keeps the message as sent, so one a
          // stop holds, or one that runs as a turn of its own, is stored as
          // a message nobody read.
          agentRef.send(
            typedIntoChat
              ? {
                  choice: event.choice,
                  saved: false,
                  type: "steer",
                  value: withNote(event.value, MID_TURN_NOTE),
                }
              : { saved: event.saved, type: "steer", value: event.value },
          );
          // The next step may be minutes away inside a wait, an `fg` or a
          // foreground command; end it. The command itself keeps running in
          // the background (tools/bash.ts).
          interruptWaits(context.sessionId, {
            from: typedIntoChat ? "user" : "other",
          });
        }),
      ],
    },
    withdraw: {
      actions: enqueueActions(({ context, enqueue, event, self }) => {
        const { messageId } = event;
        const isQueued = (message: { id: StoreId.Message }) =>
          message.id === messageId;
        if (!context.queuedMessages.some(isQueued)) {
          return;
        }
        if (
          context.queuedMessages[0]?.id === messageId &&
          self.getSnapshot().matches("SavingMessageAndSpawningAgent")
        ) {
          return;
        }
        const agentRef = context.agentRef;
        const agent = agentRef?.getSnapshot();
        const isActive = agent?.status === "active";
        if (
          isActive &&
          agent.matches("SavingSteeringMessages") &&
          agent.context.steeringMessages.some(isQueued)
        ) {
          return;
        }
        enqueue.assign({
          queuedMessages: context.queuedMessages.filter(
            (message) => !isQueued(message),
          ),
          savedMessageIds: context.savedMessageIds.filter(
            (id) => id !== messageId,
          ),
        });
        if (agentRef && isActive) {
          agentRef.send({ messageId, type: "withdraw" });
        }
      }),
    },
    "agent.consumedSteer": {
      actions: assign({
        queuedMessages: ({ context, event }) =>
          context.queuedMessages.filter(
            (message) => !event.value.messageIds.includes(message.id),
          ),
      }),
    },
    runTurn: {
      actions: assign({
        choice: ({ event }) => event.choice,
        model: ({ event }) => event.model,
        runRequested: true,
      }),
    },
    // Taken only while the agent runs (`Agent.Running`); anywhere else the
    // sender finds it not taken and sends it as any other message.
    sendWhenDone: {},
    editWhenDone: {
      actions: [
        assign({
          whenDone: ({ context, event }) =>
            context.whenDone.map((send) =>
              send.id === event.id ? { ...send, prompt: event.prompt } : send,
            ),
        }),
        "announceWhenDone",
      ],
    },
    dropWhenDone: {
      actions: [
        assign({
          whenDone: ({ context, event }) =>
            context.whenDone.filter((send) => !event.ids.includes(send.id)),
        }),
        "announceWhenDone",
      ],
    },
    // Before the agent runs, any stop holds what is queued, so no turn
    // starts.
    stop: {
      actions: ["rememberStopNotice", "holdQueued"],
    },
  },
  states: {
    Agent: {
      initial: "Running",

      on: {
        // The agent stays up after its turn, so it is stopped here: a message
        // sent before the next turn starts is not for it.
        "agent.done": {
          actions: [
            ({ event }) => {
              if (event.value.error) {
                report(event.value.error);
              }
            },
            "forceStopAgent",
            "clearAgentRef",
          ],
          target: ".AgentDone",
        },
        // A stop of a running turn, the person's, the agent's `task stop` or
        // the app's quit, holds what waits behind it too, a message or a wake
        // note, which would otherwise start the agent again as soon as it
        // winds down. A newer message superseding the reply is the one stop
        // that leaves the queue to run: that message is the one that has to.
        stop: [
          {
            actions: [
              "rememberStopNotice",
              "holdQueuedUnlessSuperseded",
              "stopAgent",
            ],
            guard: "isAgentRefActive",
            target: ".Stopping",
          },
          {
            actions: ["rememberStopNotice", "holdQueuedUnlessSuperseded"],
            target: ".AgentDone",
          },
        ],
      },

      // A message that arrived while the agent ran is waiting in the queue, and
      // a turn that ends by finalizing the session would drop it. The queue
      // decides whether this is the end: empty, it is.
      onDone: { target: "ProcessingQueuedMessages" },

      states: {
        AgentDone: { type: "final" },

        /**
         * The agent was stopped outright, so nothing of it is left to write
         * what its turn still held: that is written here, as cut off, and
         * the session ends once it and every write before it have landed.
         */
        CuttingOffTurn: {
          invoke: {
            input: ({ context }) => ({
              chatId: context.chatId,
              sessionId: context.sessionId,
            }),
            onDone: "AgentDone",
            onError: { actions: "assignEventError", target: "AgentDone" },
            src: "cutOffTurn",
          },
          on: {
            stop: {
              actions: ["rememberStopNotice", "holdQueuedUnlessSuperseded"],
            },
          },
        },

        Stopping: {
          after: {
            stopFailsafe: {
              actions: ["forceStopAgent", "clearAgentRef"],
              target: "CuttingOffTurn",
            },
          },
          always: [{ guard: "isAgentRefActive" }, { target: "AgentDone" }],
          on: {
            "agent.done": {
              actions: "clearAgentRef",
              target: "AgentDone",
            },
            // The agent is already winding down, so a later stop only says
            // whose it was and what it holds, and the failsafe keeps the
            // deadline the first stop set.
            stop: {
              actions: ["rememberStopNotice", "holdQueuedUnlessSuperseded"],
            },
          },
        },

        Running: {
          entry: ({ context }) => {
            holdSavesForRoom(context.sessionId);
          },
          exit: ({ context }) => {
            letSavesFail(context.sessionId);
          },
          on: {
            sendWhenDone: {
              actions: [
                assign({
                  whenDone: ({ context, event }) => [
                    ...context.whenDone,
                    event.send,
                  ],
                }),
                "announceWhenDone",
              ],
            },
          },
          tags: ["agent.running"],
        },
      },
      tags: ["agent.alive"],
    },

    Done: {
      entry: [
        ({ context, self }) => {
          // A session that ends with messages still waiting for its turn to
          // end sends none of them.
          letGoWhenDone(context);
          if (context.subscription) {
            context.subscription.unsubscribe();
          }

          publisher.publish("session.done", {
            id: context.chatId,
            ...(context.stopNotice ? { notice: context.stopNotice } : {}),
            sessionId: context.sessionId,
          });
          recordChanged(context.chatId, "agent");

          context.parentRef.send({
            type: "session.done",
            value: {
              actorId: self.id,
              error: context.error,
              chatId: context.chatId,
            },
          });
        },
      ],
      tags: ["agent.done"],
      type: "final",
    },

    ProcessingQueuedMessages: {
      always: [
        {
          guard: ({ context }) => sentTogether(context) !== undefined,
          target: "SavingTogetherAndSpawningAgent",
        },
        {
          guard: ({ context }) => {
            return context.queuedMessages.length > 0;
          },
          target: "SavingMessageAndSpawningAgent",
        },
        {
          guard: ({ context }) => context.runRequested,
          target: "SpawningAgentOverStoredMessages",
        },
        { target: "Done" },
      ],
      tags: ["agent.alive"],
    },

    SavingMessageAndSpawningAgent: {
      invoke: {
        input: ({ context }) => {
          const [message] = context.queuedMessages;
          invariant(message, "No message to save");
          return {
            message,
            saved: context.savedMessageIds.includes(message.id),
            sessionId: context.sessionId,
            chatId: context.chatId,
          };
        },
        onDone: [
          {
            // Held by a stop: the message stays, unanswered.
            actions: "dropFirstQueued",
            guard: ({ context, event }) =>
              context.heldMessageIds.includes(event.output.id),
            target: "ProcessingQueuedMessages",
          },
          {
            actions: [
              {
                params: ({ event }) => ({ parentMessageId: event.output.id }),
                type: "spawnAgentMachine",
              },
              "dropFirstQueued",
            ],
            target: "Agent",
          },
        ],
        onError: {
          actions: "assignEventError",
          target: "Done",
        },
        src: "saveQueuedMessage",
      },
      tags: ["agent.alive"],
    },

    /**
     * What goes to the agent together (`sentTogether`) is written and one
     * turn answers it all. What it takes leaves the queue as it goes, so
     * a message the person sends meanwhile waits for that turn. A stop that
     * lands meanwhile holds it: written, and left unanswered.
     */
    SavingTogetherAndSpawningAgent: {
      entry: assign(({ context }) => {
        const together = sentTogether(context);
        invariant(together, "Nothing to send together");
        return {
          whenDone: context.whenDone.filter(
            (send) => !together.whenDone.includes(send),
          ),
          writingTogether: {
            choice: together.choice,
            held: false,
            model: together.model,
            queued: together.queued.map(({ id }) => id),
            whenDone: together.whenDone,
          },
        };
      }),
      invoke: {
        input: ({ context }) => {
          const writing = context.writingTogether;
          invariant(writing, "Nothing being written to send together");
          return {
            chatId: context.chatId,
            queued: context.queuedMessages
              .filter((message) => writing.queued.includes(message.id))
              .map((message) => ({
                message,
                saved: context.savedMessageIds.includes(message.id),
              })),
            sessionId: context.sessionId,
            whenDone: writing.whenDone,
          };
        },
        onDone: [
          {
            actions: "leaveWritingTogether",
            guard: ({ context }) => context.writingTogether?.held === true,
            target: "ProcessingQueuedMessages",
          },
          {
            actions: [
              {
                params: ({ event }) => {
                  const last = event.output.at(-1);
                  invariant(last, "Nothing was sent together");
                  return { parentMessageId: last };
                },
                type: "spawnAgentMachine",
              },
              "leaveWritingTogether",
            ],
            target: "Agent",
          },
        ],
        onError: {
          actions: ["assignEventError", "leaveWritingTogether"],
          target: "Done",
        },
        src: "saveSentTogether",
      },
      on: {
        stop: {
          actions: [
            "rememberStopNotice",
            assign({
              writingTogether: ({ context, event }) =>
                context.writingTogether && event.notice !== undefined
                  ? { ...context.writingTogether, held: true }
                  : context.writingTogether,
            }),
            "holdQueuedUnlessSuperseded",
          ],
        },
      },
      tags: ["agent.alive"],
    },

    // A turn the user asked for without saying anything: the failed one again,
    // and nothing else. The agent reads the same session it always does, so
    // what it answers is the request that was already there.
    SpawningAgentOverStoredMessages: {
      invoke: {
        input: ({ context }) => ({
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: [
          {
            actions: [
              {
                params: ({ event }) => {
                  invariant(event.output, "No message to run from");
                  return { parentMessageId: event.output };
                },
                type: "spawnAgentMachine",
              },
              assign({ runRequested: false }),
            ],
            guard: ({ context, event }) =>
              event.output !== undefined && context.runRequested,
            target: "Agent",
          },
          // Nothing to run over, or a stop called the run off; a message sent
          // meanwhile is still queued.
          {
            actions: assign({ runRequested: false }),
            target: "ProcessingQueuedMessages",
          },
        ],
        onError: {
          actions: "assignEventError",
          target: "Done",
        },
        src: "getLastMessageId",
      },
      tags: ["agent.alive"],
    },

    FindingSession: {
      invoke: {
        input: ({ context }) => ({
          sessionId: context.sessionId,
          chatId: context.chatId,
        }),
        onDone: {
          target: "ProcessingQueuedMessages",
        },
        onError: {
          actions: "assignEventError",
          target: "Done",
        },
        src: "findSession",
      },
      tags: ["agent.alive"],
    },
  },
});

export type SessionActorRef = ActorRefFrom<typeof sessionMachine>;

/**
 * What is queued as a stop lands is held: saved, and left unanswered rather
 * than run, and a run asked for over the stored session is called off.
 * Whatever arrives after the stop runs as usual.
 */
function heldQueue(context: {
  heldMessageIds: StoreId.Message[];
  queuedMessages: SessionMessage.UserWithParts[];
}) {
  return {
    heldMessageIds: unique([
      ...context.heldMessageIds,
      ...context.queuedMessages.map((message) => message.id),
    ]),
    runRequested: false,
  };
}

/**
 * Messages waiting for the turn to end that will not go: each one's draft is
 * the person's again. Nothing for a session that holds none.
 */
function letGoWhenDone(context: {
  chatId: ChatId;
  whenDone: readonly WhenDoneSend[];
}) {
  if (context.whenDone.length === 0) {
    return;
  }
  for (const send of context.whenDone) {
    if (send.fromDraft !== undefined) {
      letGoOfDraft(send.fromDraft, context.chatId);
    }
  }
  recordChanged(context.chatId, "agent");
}

/**
 * A message with a note for the agent beside the user's words, as an intent
 * part, which the transcript shows only to developers. Added to one the
 * message already has rather than beside it, since a turn reads one.
 */
function withNote(
  message: SessionMessage.UserWithParts,
  note: string,
): SessionMessage.UserWithParts {
  const existing = message.parts.find((part) => part.type === "data-intent");
  if (existing?.type === "data-intent") {
    return {
      ...message,
      parts: message.parts.map((part) =>
        part === existing
          ? { ...existing, data: { text: `${existing.data.text}\n\n${note}` } }
          : part,
      ),
    };
  }
  return {
    ...message,
    parts: [
      ...message.parts,
      {
        data: { text: note },
        metadata: {
          createdAt: message.metadata.createdAt,
          id: StoreId.newPartId(),
          messageId: message.id,
          sessionId: message.metadata.sessionId,
        },
        type: "data-intent",
      },
    ],
  };
}
