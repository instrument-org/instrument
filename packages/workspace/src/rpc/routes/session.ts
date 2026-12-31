import {
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayTypedError,
  ModelChoiceSchema,
  modelDisplayName,
  withClaudeAutoCompactLimit,
} from "@instrument-org/ai-gateway";
import { call, type } from "@orpc/server";
import { sleep } from "radashi";
import { z } from "zod";

import { instrumentAgent } from "../../agents/instrument";
import { changedMessageBatches } from "../../lib/changed-message-batches";
import { isWorking } from "../../lib/chat/activity";
import { stopChat } from "../../lib/chat/stop-chat";
import { takeBackQueued, type TakenBack } from "../../lib/chat/take-back";
import { takeBackAskedTurn } from "../../lib/chat/turns-elsewhere";
import { enqueueWake, saveNote } from "../../lib/chat/wake-queue";
import {
  chatPageTabs,
  type ChatTabsOptions,
} from "../../lib/chat/chat-page-tabs";
import {
  editWhenDone,
  stopAndSendQueued,
  stopAndSendWhenDone,
  takeWhenDone,
} from "../../lib/chat/when-done-sends";
import { forgetDraft, letGoOfDraft } from "../../lib/drafts/under-way";
import { sessionOfChat } from "../../lib/record-folders";
import { ChatReads } from "../../lib/chat-reads";
import {
  contextBreakdown as readContextBreakdown,
  ContextBreakdownSchema,
  ContextLimitSchema,
  contextText as readContextText,
  NextModelSchema,
  ContextTextTargetSchema,
} from "../../lib/context-breakdown";
import { contextLimit } from "../../lib/tool-result-clearing";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import {
  chatModelChoice,
  setChatModel,
  setChatModelChoice,
} from "../../lib/chat-settings";
import { sessionRole } from "../../lib/chat/children";
import { base, toORPCError } from "../base";
import { distinct, liveRead } from "../live-read";
import { findModel } from "../../lib/model-access/find-model";
import { type Workspace } from "../../lib/workspace";
import { type ModelAccess } from "../../lib/model-access/model-access";

// Run the agent over the session as it stands, with nothing added to it. What
// the agent answers is the request already in the transcript, so a turn that
// failed on its way to the model is asked for again exactly as it was sent the
// first time, and the user is not made to say something to get it.
const run = base
  .input(
    z.object({
      id: ChatIdSchema,
      /** Does nothing if the session is running, rather than running it next. */
      ifIdle: z.boolean().optional(),
      /** What was chosen for the model, `null` for its defaults; left out, the chat's stands. */
      modelChoice: ModelChoiceSchema.nullable().optional(),
      modelURI: AIGatewayModelURI.Schema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.void())
  .handler(async ({ context, errors, input }) => {
    const { id, ifIdle, modelChoice, modelURI, sessionId } = input;

    // A session whose last word is a reply the model finished has no request
    // in it to answer, and a provider handed a conversation ending on its own
    // turn refuses it, so the run is a no-op there.
    const history = await ChatReads.history({ chatId: id, sessionId });
    if (history.isOk() && endsOnFinishedReply(history.value.messages)) {
      return;
    }

    const modelResult = await findModel(context.services.models, modelURI);

    if (!modelResult.ok) {
      throw toORPCError(modelResult.error, errors);
    }

    // Running the chat's own session picks its model, as a send does, so a
    // model chosen to continue a stopped turn is the one its next turns and
    // its tasks run on.
    if (sessionRole(id, sessionId) === "chat") {
      const modelSet = await setChatModel(
        context.services.models,
        id,
        modelURI,
      );
      if (modelSet.isErr()) {
        throw toORPCError(modelSet.error, errors);
      }
    }

    if (modelChoice !== undefined) {
      const chosen = await setChatModelChoice(id, modelChoice);
      if (chosen.isErr()) {
        throw toORPCError(chosen.error, errors);
      }
    }

    context.services.workspace.runTurn({
      id,
      ifIdle,
      model: modelResult.value,
      choice:
        modelChoice === undefined
          ? ((await chatModelChoice(id)) ?? null)
          : modelChoice,
      sessionId,
    });
  });

/**
 * Whether the conversation ends on a reply the model ended on its own: not
 * one that failed, was stopped, or ran out of steps or room.
 */
function endsOnFinishedReply(messages: readonly SessionMessage.WithParts[]) {
  const last = messages.findLast(
    (message) => message.role === "assistant" || message.role === "user",
  );
  return (
    last?.role === "assistant" &&
    last.metadata.error === undefined &&
    last.metadata.finishReason === "stop"
  );
}

/**
 * The person's Stop (`stopChat`). With `takeBack`, a Stop that reaches the
 * chat's own turn before the model has answered the person's message takes
 * that message back, and what it was sent with is answered for the reply box.
 */
const stop = base
  .input(
    z.object({
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema.optional(),
      takeBack: z.boolean().optional(),
    }),
  )
  .output(type<{ takenBack?: TakenBack }>())
  .handler(async ({ context, input }) => {
    const { takenBack } = await stopChat(input.id, {
      services: context.services,
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      ...(input.takeBack ? { takeBack: true } : {}),
    });
    return takenBack ? { takenBack } : {};
  });

/**
 * Undo Send on a queued message (`takeBackQueued`), or one waiting for
 * another computer to answer (`takeBackAskedTurn`): what it was sent with,
 * for the reply box, or `sent` once the agent has read it or that computer
 * took it.
 */
const undoSend = base
  .input(z.object({ id: ChatIdSchema, messageId: StoreId.MessageSchema }))
  .output(type<{ sent?: true; takenBack?: TakenBack }>())
  .handler(async ({ context, input }) => {
    const taken =
      (await takeBackQueued({
        chatId: input.id,
        messageId: input.messageId,
        workspace: context.services.workspace,
      })) ?? (await takeBackAskedTurn(input.id, input.messageId));
    return taken === "sent"
      ? { sent: true }
      : taken === undefined
        ? {}
        : { takenBack: taken };
  });

const WhenDoneInputSchema = z.object({
  id: ChatIdSchema,
  /** The message waiting for the turn to end, by the id its send answered with. */
  whenDone: z.string(),
});

/**
 * New words for a message waiting for the turn to end, answered with the
 * draft it was sent from for the window to give the same words, so a Stop
 * that takes it back gives back what it says now. `sent` once it has gone,
 * which leaves it as it went.
 */
const editWhenDoneMessage = base
  .input(WhenDoneInputSchema.extend({ prompt: z.string() }))
  .output(type<{ draftId?: string; sent?: true }>())
  .handler(({ context, input }) => {
    const edited = editWhenDone({
      chatId: input.id,
      id: input.whenDone,
      prompt: input.prompt,
      workspace: context.services.workspace,
    });
    if (edited === undefined) {
      return { sent: true };
    }
    return edited.fromDraft === undefined ? {} : { draftId: edited.fromDraft };
  });

/**
 * Remove on a message waiting for the turn to end: it never goes, and the
 * draft it was sent from is answered for the window to throw away. `sent`
 * once it has gone.
 */
const removeWhenDone = base
  .input(WhenDoneInputSchema)
  .output(type<{ draftId?: string; sent?: true }>())
  .handler(({ context, input }) => {
    const [taken] = takeWhenDone({
      chatId: input.id,
      ids: [input.whenDone],
      workspace: context.services.workspace,
    });
    if (taken === undefined) {
      return { sent: true };
    }
    if (taken.fromDraft === undefined) {
      return {};
    }
    forgetDraft(taken.fromDraft);
    return { draftId: taken.fromDraft };
  });

/**
 * Send Now on a message waiting for the turn to end: written at once and
 * read at the agent's next step, as a message sent while it works is.
 * `sent` once it had already gone.
 */
const sendWhenDoneNow = base
  .input(WhenDoneInputSchema)
  .output(type<{ sent?: true }>())
  .handler(async ({ context, input }) => {
    const sessions =
      context.services.workspace.sessionRefsByChatId.get(input.id) ?? [];
    const holder = sessions.find((ref) =>
      ref
        .getSnapshot()
        .context.whenDone.some((send) => send.id === input.whenDone),
    );
    const [taken] = takeWhenDone({
      chatId: input.id,
      ids: [input.whenDone],
      workspace: context.services.workspace,
    });
    if (taken === undefined || holder === undefined) {
      return { sent: true };
    }
    let message: SessionMessage.UserWithParts;
    try {
      message = await taken.write({ prompt: taken.prompt });
    } catch (error) {
      // The send that asked for it was answered as it began to wait.
      if (taken.fromDraft !== undefined) {
        letGoOfDraft(taken.fromDraft, input.id);
      }
      throw error;
    }
    context.services.workspace.addMessage({
      id: input.id,
      choice: taken.choice,
      message,
      model: taken.model,
      saved: true,
      sessionId: holder.getSnapshot().context.sessionId,
    });
    return {};
  });

/**
 * Stop and Send on a message waiting for the turn to end: the step in flight
 * stops, and every message waiting goes to the agent together.
 */
const stopAndSend = base
  .input(z.object({ id: ChatIdSchema }))
  .handler(({ context, input }) => {
    stopAndSendWhenDone({
      chatId: input.id,
      workspace: context.services.workspace,
    });
  });

/**
 * Stop and send on a queued message (`stopAndSendQueued`). `sent` once the
 * agent has it, which leaves its turn alone.
 */
const sendQueuedNow = base
  .input(z.object({ id: ChatIdSchema, messageId: StoreId.MessageSchema }))
  .output(type<{ sent?: true }>())
  .handler(({ context, input }) =>
    stopAndSendQueued({
      chatId: input.id,
      messageId: input.messageId,
      workspace: context.services.workspace,
    })
      ? {}
      : { sent: true },
  );

/** How long Take over waits for the stopped turn to wind down before it writes its note. */
const STOP_SETTLE_MS = 3000;

/** A chat's tab as the window has it now, or nothing when it is not one of the chat's pages. */
async function chatPage(options: ChatTabsOptions, tab: string) {
  const listed = await chatPageTabs(options).catch(() => undefined);
  const found = listed?.find((each) => each.id === tab);
  return found && { title: found.title, url: found.url };
}

/**
 * Waits for the stopped turn's last message, which the stop writes as its
 * turn winds down, so a note saved next reads after the work it stopped.
 */
async function stoppedTurnWritten(
  workspace: Workspace,
  id: ChatId,
  sessionId: StoreId.Session,
) {
  const until = Date.now() + STOP_SETTLE_MS;
  while (isWorking(workspace, id, sessionId) && Date.now() < until) {
    await sleep(50);
  }
}

/**
 * Continue after Take over: the chat is woken with the page as it stands
 * now, and picks the work up from there.
 */
const giveBack = base
  .input(z.object({ id: ChatIdSchema, tab: z.string() }))
  .handler(async ({ context, input }) => {
    const sessionId = sessionOfChat(input.id);
    const { browser, tabHost } = context.services;
    const page = await chatPage(
      { browser, chatId: input.id, tabHost },
      input.tab,
    );
    if (sessionId === undefined || page === undefined) {
      return;
    }
    await enqueueWake({
      chatId: input.id,
      part: {
        data: { page, stage: "returned", tab: input.tab },
        type: "data-pageTakeover",
      },
      sessionId,
      services: context.services,
    });
  });

/** A page of the chat's that closed, as the window last had it. */
const ClosedPageSchema = z.object({
  id: ChatIdSchema,
  page: z.object({ title: z.string(), url: z.string() }),
  tab: z.string(),
});

/**
 * The person closed the page the chat was on: the chat stops as Stop stops
 * it, and a note that starts no turn says which page, which the chat reads
 * with whatever starts its next turn. The transcript draws the note as the
 * stopped line with Continue. The window names the page, whose tab may be
 * gone before this is read.
 */
const stopOnClose = base
  .input(ClosedPageSchema)
  .handler(async ({ context, input }) => {
    const { id, page, tab } = input;
    await call(stop, { id }, { context });
    const sessionId = sessionOfChat(id);
    if (sessionId === undefined) {
      return;
    }
    await stoppedTurnWritten(context.services.workspace, id, sessionId);
    await saveNote(id, sessionId, {
      data: { page, stage: "closed", tab },
      type: "data-pageTakeover",
    });
  });

/** Continue after a close stopped the chat: the chat is woken and told which page closed. */
const continueAfterClose = base
  .input(ClosedPageSchema)
  .handler(async ({ context, input }) => {
    const { id, page, tab } = input;
    const sessionId = sessionOfChat(id);
    if (sessionId === undefined) {
      return;
    }
    await enqueueWake({
      chatId: id,
      part: {
        data: { page, stage: "continued", tab },
        type: "data-pageTakeover",
      },
      sessionId,
      services: context.services,
    });
  });

const ContextTokensInputSchema = z.object({
  id: ChatIdSchema,
  /** The model the next message goes to, whose limit is read with the count. */
  modelURI: AIGatewayModelURI.Schema.optional(),
  sessionId: StoreId.SessionSchema,
});

const contextTokens = base
  .input(ContextTokensInputSchema)
  .output(
    z.object({
      inputTokens: z.number(),
      /** Where the agent makes room for the model that answered last (`contextLimit`). */
      limit: ContextLimitSchema.optional(),
      modelId: z.string().optional(),
      modelName: z.string().optional(),
      nextModel: NextModelSchema.optional(),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    const { id, modelURI, sessionId } = input;
    const chatId = id;

    const counted = await ChatReads.contextTokens({ chatId, sessionId });
    if (counted.isErr()) {
      throw toORPCError(counted.error, errors);
    }
    if (counted.value.inputTokens === 0) {
      return counted.value;
    }
    const models = await measuredModels(
      context.services.models,
      chatId,
      sessionId,
      modelURI,
    );
    const limit = "model" in models ? contextLimit(models.model) : undefined;
    return {
      ...counted.value,
      ...(limit && { limit }),
      ...("next" in models && { nextModel: models.next }),
    };
  });

/**
 * The model a session's count and limit are measured against, which is the
 * model that answered last, since its tokenizer made the count and its
 * request is the one the history builds; and, where the next message goes
 * to another, that one with its own limit. The model that answered last is
 * resolved as the agent resolves a model (`findModel`); where its provider
 * isn't set up here, its stored copy stands in, with the working limit
 * resolving would have given it. With no reply yet, the asked model.
 */
async function measuredModels(
  models: ModelAccess,
  chatId: ChatId,
  sessionId: StoreId.Session,
  modelURI: AIGatewayModelURI.Type | undefined,
): Promise<
  | {
      model: AIGatewayModel.Type;
      next?: z.output<typeof NextModelSchema>;
    }
  | { error: AIGatewayTypedError.Type | undefined }
> {
  const asked =
    modelURI === undefined ? undefined : await findModel(models, modelURI);
  const last = await lastReplyModel(chatId, sessionId);
  if (last === undefined) {
    return asked?.ok ? { model: asked.value } : { error: asked?.error };
  }
  if (asked?.ok && asked.value.uri === last.uri) {
    return { model: asked.value };
  }
  const resolved = await findModel(models, last.uri);
  const model = resolved.ok ? resolved.value : withClaudeAutoCompactLimit(last);
  if (!asked?.ok) {
    return { model };
  }
  const limit = contextLimit(asked.value);
  return {
    model,
    next: {
      ...(limit && { limit }),
      name: modelDisplayName(asked.value.canonicalId, asked.value.name),
    },
  };
}

/** The model that served the session's last reply, for a request a switch would hold back. */
async function lastReplyModel(chatId: ChatId, sessionId: StoreId.Session) {
  const history = await ChatReads.history({ chatId, sessionId });
  return history.isOk()
    ? history.value.messages.findLast(
        (message): message is SessionMessage.AssistantWithParts =>
          message.role === "assistant" &&
          message.metadata.aiGatewayModel !== undefined,
      )?.metadata.aiGatewayModel
    : undefined;
}

/**
 * Least time between two reads of the breakdown while it is open: each one
 * builds the next request, so a chat at work, which writes a batch every
 * step, is read again at most this often.
 */
const BREAKDOWN_READ_SPACING_MS = 5000;

const ContextBreakdownInputSchema = z.object({
  id: ChatIdSchema,
  /** The model the next message goes to; the one that answered last when absent or not reachable here. */
  modelURI: AIGatewayModelURI.Schema.optional(),
  sessionId: StoreId.SessionSchema,
});

/** What the session's next request is made of (`context-breakdown.ts`). */
const contextBreakdown = base
  .input(ContextBreakdownInputSchema)
  .output(ContextBreakdownSchema)
  .handler(async ({ context, errors, input, signal }) => {
    const { id, modelURI, sessionId } = input;
    const models = await measuredModels(
      context.services.models,
      id,
      sessionId,
      modelURI,
    );
    if (!("model" in models)) {
      throw models.error
        ? toORPCError(models.error, errors)
        : errors.NOT_FOUND({ message: "No model has answered in this chat." });
    }
    const fallbackModel = await lastReplyModel(id, sessionId);
    const breakdown = await readContextBreakdown({
      agent: instrumentAgent,
      chatId: id,
      ...(fallbackModel && { fallbackModel }),
      model: models.model,
      services: context.services,
      sessionId,
      signal: signal ?? AbortSignal.timeout(30_000),
    });
    return { ...breakdown, ...(models.next && { nextModel: models.next }) };
  });

/**
 * The text the next request sends for one piece of it, read when someone
 * opens that piece in the Context tab (`context-breakdown.ts`). Null where
 * the request cannot be built without recording, or holds no such piece.
 */
const contextText = base
  .input(
    ContextBreakdownInputSchema.extend({ target: ContextTextTargetSchema }),
  )
  .output(z.object({ text: z.string(), truncated: z.boolean() }).nullable())
  .handler(async ({ context, errors, input, signal }) => {
    const { id, modelURI, sessionId, target } = input;
    const models = await measuredModels(
      context.services.models,
      id,
      sessionId,
      modelURI,
    );
    if (!("model" in models)) {
      throw models.error
        ? toORPCError(models.error, errors)
        : errors.NOT_FOUND({ message: "No model has answered in this chat." });
    }
    const fallbackModel = await lastReplyModel(id, sessionId);
    return (
      (await readContextText({
        agent: instrumentAgent,
        chatId: id,
        ...(fallbackModel && { fallbackModel }),
        model: models.model,
        services: context.services,
        sessionId,
        signal: signal ?? AbortSignal.timeout(30_000),
        target,
      })) ?? null
    );
  });

const live = {
  /** Read again as the session's messages are written, for as long as the breakdown is open. */
  contextBreakdown: base
    .input(ContextBreakdownInputSchema)
    .handler(async function* ({ context, input, signal }) {
      // A burst of writes while a read is under way is one more read
      // (`liveRead`), and that read waits out the spacing first.
      let readAt = 0;
      yield* distinct(
        liveRead({
          changes: [
            changedMessageBatches(
              { id: input.id, live: false, sessionId: input.sessionId },
              signal,
            ),
          ],
          read: async () => {
            const wait = readAt + BREAKDOWN_READ_SPACING_MS - Date.now();
            if (wait > 0) {
              await sleep(wait);
            }
            readAt = Date.now();
            return call(contextBreakdown, input, { context, signal });
          },
        }),
      );
    }),
  contextTokens: base.input(ContextTokensInputSchema).handler(async function* ({
    context,
    input,
    signal,
  }) {
    // The count is read from this session's written messages alone, so a
    // streaming turn's memory wakes nothing, and a burst of writes is one
    // read.
    yield* distinct(
      liveRead({
        changes: [changedMessageBatches({ ...input, live: false }, signal)],
        read: () => call(contextTokens, input, { context, signal }),
      }),
    );
  }),
};

export const session = {
  contextBreakdown,
  contextText,
  contextTokens,
  continueAfterClose,
  editWhenDone: editWhenDoneMessage,
  giveBack,
  live,
  removeWhenDone,
  run,
  sendQueuedNow,
  sendWhenDoneNow,
  stop,
  stopAndSend,
  stopOnClose,
  undoSend,
};
