import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { omit } from "radashi";
import { assign, fromPromise, log, setup } from "xstate";

import { NeedsItsTurn } from "../lib/capabilities/define";
import { heldAfterWake } from "../lib/chat/wake-hold";
import { ChatWrites } from "../lib/chat-writes";
import { getCurrentDate } from "../lib/get-current-date";
import {
  INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  STOPPED_TOOL_CALL_ERROR_TEXT,
  SUPERSEDED_TOOL_CALL_ERROR_TEXT,
  TIMED_OUT_TOOL_CALL_ERROR_TEXT,
} from "../constants";
import { isToolPart } from "../lib/is-tool-part";
import { isArriving } from "../lib/records/arriving";
import { runToolCall } from "../lib/run-tool-call";
import { waitsForRoom } from "../lib/room-wait";
import { type WorkspaceServices } from "../lib/workspace-services";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { getToolByType } from "../tools/all";

/**
 * Why a run was stopped: the user stopped it, the chat stopped one of its
 * tasks with `instrument task stop`, a newer message started the reply over
 * (the user's, or the chat's to its task with `instrument task send --now`),
 * or the app is quitting.
 */
export type StopReason = "chat" | "manual" | "quit" | "superseded";

type CancellationReason = "timeout" | "unknown" | StopReason;

const STOPPED_BECAUSE: Record<CancellationReason, string> = {
  // The person reads the same words for the chat's stop as for their own;
  // the part's `stoppedBy` keeps which it was for the model.
  chat: STOPPED_TOOL_CALL_ERROR_TEXT,
  manual: STOPPED_TOOL_CALL_ERROR_TEXT,
  // The words the next launch's sweep writes on a call the quit left in
  // flight, so a call reads the same whichever of the two settled it.
  quit: INTERRUPTED_TOOL_CALL_ERROR_TEXT,
  superseded: SUPERSEDED_TOOL_CALL_ERROR_TEXT,
  timeout: TIMED_OUT_TOOL_CALL_ERROR_TEXT,
  unknown: "This action was stopped.",
};

/**
 * Writes the terminal record for a tool call that will never produce its own
 * output: `output-error` with copy naming why it stopped. Shared by the cancel
 * path here and the agent machine's finishing sweep over dangling parts.
 *
 * A call that produced a real output before this lands keeps it. `updatePart`
 * re-reads the part and hands the updater what the store holds now, which is
 * the only place the two writers can be ordered: a tool finishing as the user
 * stops, or as the sweep scans, would otherwise have its result replaced by an
 * account of the stop. Returning `current` unchanged skips the write entirely.
 */
export async function saveStoppedToolCallPart(input: {
  part: SessionMessagePart.ToolPart;
  reason: CancellationReason;
  chatId: ChatId;
}) {
  await ChatWrites.updatePart(
    {
      chatId: input.chatId,
      messageId: input.part.metadata.messageId,
      partId: input.part.metadata.id,
      sessionId: input.part.metadata.sessionId,
    },
    (current) => {
      // A preliminary output is the turn's memory, not an answer: the record
      // under it still waits on one.
      if (
        !isToolPart(current) ||
        (current.state !== "input-available" && !isArriving(current))
      ) {
        return current;
      }
      const unsettled = omit(current, ["output", "preliminary"]);
      // The part union is discriminated by tool type as well as by state, so
      // a spread that moves only the state does not land on a member of it;
      // the fields written here are the ones an errored call carries.
      return {
        ...unsettled,
        errorText: STOPPED_BECAUSE[input.reason],
        metadata: {
          ...unsettled.metadata,
          endedAt: getCurrentDate(),
          ...(input.reason === "chat" ? { stoppedBy: "agent" } : {}),
        },
        state: "output-error",
      } as SessionMessagePart.Type;
    },
  );
}

/** What a call's child answers with once it is done. */
export interface ToolCallEnd {
  /** Started early, it has to wait for its turn, and has recorded nothing. */
  needsTurn: boolean;
}

const executeToolLogic = fromPromise<
  void,
  {
    model: AIGatewayModel.Type;
    part: SessionMessagePart.ToolPartInputAvailable;
    services: WorkspaceServices;
    sessionId: StoreId.Session;
    startedEarly: boolean;
    chatId: ChatId;
  }
>(
  async ({
    input: { model, part, services, sessionId, startedEarly, chatId },
    signal,
  }) => {
    await heldAfterWake(signal);
    signal.throwIfAborted();
    return runToolCall({
      model,
      part,
      services,
      sessionId,
      signal,
      startedEarly,
      chatId,
    });
  },
);

export const executeToolCallMachine = setup({
  actors: {
    cancelToolCallLogic: fromPromise<
      void,
      {
        part: SessionMessagePart.ToolPartInputAvailable;
        reason: CancellationReason;
        chatId: ChatId;
      }
    >(async ({ input }) => {
      await saveStoppedToolCallPart(input);
    }),

    executeToolLogic,
  },

  delays: {
    toolCallTimeout: ({ context }) => {
      const tool = getToolByType(context.part.type);
      return tool.timeoutMs({
        input: context.part.input as never,
        chatId: context.chatId,
      });
    },
  },

  types: {
    context: {} as {
      cancellationReason: CancellationReason;
      model: AIGatewayModel.Type;
      needsTurn: boolean;
      part: SessionMessagePart.ToolPartInputAvailable;
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      startedEarly: boolean;
      chatId: ChatId;
    },
    events: {} as { reason?: StopReason; type: "stop" },
    input: {} as {
      model: AIGatewayModel.Type;
      part: SessionMessagePart.ToolPartInputAvailable;
      services: WorkspaceServices;
      sessionId: StoreId.Session;
      /** Whether the call was started as an independent one (`isIndependent`). */
      startedEarly: boolean;
      chatId: ChatId;
    },
    output: {} as ToolCallEnd,
  },
}).createMachine({
  context: ({ input }) => ({
    cancellationReason: "unknown",
    model: input.model,
    needsTurn: false,
    part: input.part,
    services: input.services,
    sessionId: input.sessionId,
    startedEarly: input.startedEarly,
    chatId: input.chatId,
  }),
  id: "executeToolCall",
  initial: "Executing",
  output: ({ context }) => ({ needsTurn: context.needsTurn }),
  states: {
    Cancelling: {
      invoke: {
        input: ({ context }) => ({
          part: context.part,
          reason: context.cancellationReason,
          chatId: context.chatId,
        }),
        onDone: "Done",
        onError: { actions: log(({ event }) => event.error), target: "Done" },
        src: "cancelToolCallLogic",
      },
    },

    Done: { type: "final" },

    Executing: {
      initial: "Timing",
      invoke: {
        input: ({ context }) => ({
          model: context.model,
          part: context.part,
          services: context.services,
          sessionId: context.sessionId,
          startedEarly: context.startedEarly,
          chatId: context.chatId,
        }),
        onDone: "Done",
        onError: [
          {
            actions: assign({ needsTurn: true }),
            guard: ({ event }) => event.error instanceof NeedsItsTurn,
            target: "Done",
          },
          { actions: log(({ event }) => event.error), target: "Done" },
        ],
        src: "executeToolLogic",
      },
      on: {
        stop: {
          actions: assign({
            cancellationReason: ({ event }) => event.reason ?? "manual",
          }),
          target: "Cancelling",
        },
      },
      states: {
        Timing: {
          after: {
            toolCallTimeout: [
              {
                // The call has not started, or is over, and waits for room on
                // a full disk to say so: it gets its time again.
                guard: ({ context }) => waitsForRoom(context.sessionId),
                reenter: true,
                target: "Timing",
              },
              {
                actions: assign({ cancellationReason: "timeout" }),
                target: "#executeToolCall.Cancelling",
              },
            ],
          },
        },
      },
    },
  },
});
