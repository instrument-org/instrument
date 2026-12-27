import {
  AIGatewayModelURI,
  type ModelChoice,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway";
import { eventIterator, type } from "@orpc/server";
import { isEqual } from "radashi";
import { z } from "zod";

import { changedMessageBatches } from "../../lib/changed-message-batches";
import { ChatReads } from "../../lib/chat-reads";
import { ChatWrites } from "../../lib/chat-writes";
import { resolveChat, sessionOfChat } from "../../lib/record-folders";
import { withCopiesHere } from "../../lib/chat/turn-file-versions";
import { withVersionNumbers } from "../../lib/chat/version-records";
import { asNewVersion, beginEdit } from "../../lib/chat/edit-message";
import { TypedError } from "../../lib/errors";
import { ensureChatSession } from "../../lib/create-session";
import { createWriteQueue } from "../../lib/create-write-queue";
import { nameChat } from "../../lib/chat/chat-name";
import { sessionDeveloperNotes } from "../../lib/chat/session-developer-notes";
import {
  type DeveloperNote,
  type DeveloperNoteBody,
} from "../../lib/transcript/developer-notes";
import {
  findInTranscript,
  type TurnMatches,
} from "../../lib/transcript/find-in-transcript";
import {
  type TranscriptMessage,
  transcriptMessage,
  type WrittenOn,
} from "../../lib/transcript/transcript-message";
import { instructionsChanges } from "../../lib/transcript/instructions-changes";
import {
  type InstructionsChangesByMessage,
  lastTurnsOf,
  type TranscriptFeed,
  type TranscriptFeedEvent,
  type WrittenOnByMessage,
  TranscriptProjection,
} from "../../lib/transcript/feed";
import {
  type SentFromDraft,
  withDraftFolder,
} from "../../lib/drafts/send-from-folder";
import {
  draftAnswered,
  draftUnderWay,
  noteDraftWaits,
  noteDraftWritten,
  sendingDraft,
  type WrittenDraft,
} from "../../lib/drafts/under-way";
import { tellApp } from "../../lib/agent-news";
import { bareLinksIn } from "../../lib/tell-app-of-chats";
import { chatModelURI } from "../../lib/chat-settings";
import { effectiveDefaultModelURI } from "../../lib/model-access/default-model";
import { unansweredMessages } from "../../lib/chat/unanswered-messages";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { newMessage } from "../../lib/new-message";
import {
  askBegunTurnsToStop,
  askTurnElsewhere,
  computerOnTurn,
  isTurnAskedFor,
  onlyEarlierTurnsElsewhereRepliedSince,
} from "../../lib/chat/turns-elsewhere";
import { listedOn } from "../../lib/chat/listed-on";
import { cutOffElsewhereNote } from "../../model-text/notes/cut-off-elsewhere-model-text";
import { type ListedModelRef } from "../../lib/chat/tasks-elsewhere";
import { pathIsWithin } from "../../lib/path-is-within";
import { attendChatArrivals } from "../../lib/records/take-arrivals";
import { setChatProject } from "../../lib/chat/chats";
import { setChatComputer } from "../../lib/chat-settings";
import { noteWindowSend } from "../../lib/chat/window-sends";
import { computerName, dismissAsk, thisDevice } from "../../lib/chat/asks";
import { type WhenDoneSend } from "../../lib/chat/when-done";
import { waitForTurnEnd } from "../../lib/chat/when-done-sends";

import { updateSessionTitle } from "../../lib/update-session-title";
import { FileUpload } from "../../schemas/file-upload";
import { LayoutReadSchema } from "../../schemas/group-layout";
import { SessionMessage } from "../../schemas/session/message";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { type DeviceId, DeviceIdSchema } from "../../schemas/device-id";
import { base, toORPCError } from "../base";
import { findModel } from "../../lib/model-access/find-model";
import { report } from "../../lib/reporter";

/** How often a session's notes are worked out again while it moves. */
const NOTES_AT_MOST_EVERY_MS = 400;

const listWithParts = base
  .input(
    z.object({
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.array(SessionMessage.WithPartsSchema))
  .handler(async ({ errors, input }) => {
    const { id, sessionId } = input;
    const chatId = id;
    const messages = await ChatReads.transcript({
      bytes: true,
      chatId,
      promptly: true,
      sessionId,
    });

    if (messages.isErr()) {
      throw toORPCError(messages.error, errors);
    }

    return messages.value;
  });

/**
 * Whether the session has a message of its own sent from the draft
 * (`fromDraft`): for a window whose send met the end of the host's run, which
 * may have stored the message before it ended. Read from the stored history,
 * with no part or blob read back.
 */
const sentFromDraft = base
  .input(
    z.object({
      draftId: z.string(),
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(z.boolean())
  .handler(async ({ errors, input }) => {
    const history = await ChatReads.history({
      chatId: input.id,
      sessionId: input.sessionId,
    });
    if (history.isErr()) {
      throw toORPCError(history.error, errors);
    }
    return history.value.own.some(
      (each) =>
        each.role === "user" && each.metadata.fromDraft === input.draftId,
    );
  });

/**
 * One send at a time per chat, in the order they arrived. The opening
 * message of a chat reads the other chats before it is stored, which can
 * take a moment, and a message sent into the chat meanwhile would otherwise
 * be stored, numbered, and handed to the agent ahead of the one it follows.
 */
const sendsInOrder = createWriteQueue();

/**
 * The message an earlier send of the draft stored with the same words, sent
 * in a run of this process that ended since, or one whose send failed after
 * storing it. Other words are another message: the draft was the person's
 * again, and they changed it.
 */
async function storedMessageFrom({
  chatId,
  draftId,
  prompt,
  sessionId,
}: {
  chatId: ChatId;
  draftId: string;
  prompt: string;
  sessionId: StoreId.Session | undefined;
}): Promise<
  | undefined
  | {
      /**
       * Nothing has answered it (`unansweredMessages`), or only another
       * computer went on with a turn from before it, never asked for this one.
       */
      isUnanswered: boolean;
      messageId: StoreId.Message;
      sessionId: StoreId.Session;
    }
> {
  if (sessionId === undefined) {
    return undefined;
  }
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    return undefined;
  }
  const { messages, own } = history.value;
  const found = own.findLast(
    (each) => each.role === "user" && each.metadata.fromDraft === draftId,
  );
  const words = found?.parts.find((part) => part.type === "text");
  if (
    found === undefined ||
    (words?.type === "text" ? words.text : "") !== prompt.trim()
  ) {
    return undefined;
  }
  return {
    isUnanswered:
      unansweredMessages(messages, sessionId)?.messages.some(
        ({ id }) => id === found.id,
      ) === true ||
      (await onlyEarlierTurnsElsewhereRepliedSince({
        chatId,
        message: found.id,
        messages,
        sessionId,
      })),
    messageId: found.id,
    sessionId,
  };
}

/** The model a send that names none goes on: the chat's own, or the default. */
async function modelToSendOn(
  chatId: ChatId,
): Promise<AIGatewayModelURI.Type | undefined> {
  const own = await chatModelURI(chatId);
  if (own !== undefined) {
    return own;
  }
  // The default is worked out from the connections main signs in to, as
  // they are now.
  await getWorkspaceConfig().mainConnections?.();
  return effectiveDefaultModelURI();
}

/** Tells the app that the message is written, with the draft it came from where it came from one. */
function noteWritten({
  carried,
  chatId,
  fromDraft,
  message,
  words,
}: {
  carried: SentFromDraft;
  chatId: ChatId;
  fromDraft: string | undefined;
  message: SessionMessage.UserWithParts;
  words: string;
}): void {
  const links = bareLinksIn(words);
  if (fromDraft === undefined) {
    tellApp({ chatId, links, messageId: message.id, type: "messageWritten" });
    return;
  }
  noteDraftWritten(fromDraft, chatId, {
    carried,
    links,
    messageId: message.id,
    sessionId: message.metadata.sessionId,
  });
}

/**
 * Sends a message, and safe to repeat for one draft (`fromDraft`): a send of
 * a draft whose message is written, or waits for a turn to end, answers as
 * the first did. A message an ended run of this process stored, or a send
 * that failed after storing it, and nothing answered has its turn started
 * here, or asked of the computer it goes to.
 */
const create = base
  .input(
    z.object({
      /** Places in files the user marked, with what to change at each. */
      asks: SessionMessageDataPart.AsksDataPartSchema.optional(),
      files: z.array(FileUpload.Schema).optional(),
      folders: z.array(z.object({ path: z.string() })).optional(),
      /**
       * The draft this message was sent from, by its id, recorded on the
       * message: what tells the next launch the draft was sent, so a send
       * interrupted partway through is finished rather than sent again.
       */
      fromDraft: z.string().optional(),
      id: ChatIdSchema,
      /**
       * The message this one takes the place of, with everything after it:
       * an edit, which keeps them as an earlier version.
       */
      edits: StoreId.MessageSchema.optional(),
      /** Stop and send: stops the step in flight, so the agent reads this next. */
      interrupt: z.boolean().optional(),
      /** The tab group the chat works in, as the window read it at the send. */
      layout: LayoutReadSchema.optional(),
      /** The message card the person pressed Send on, for the agent to send. */
      messageSend: SessionMessageDataPart.MessageSendDataPartSchema.optional(),
      /** What was chosen for the model, `null` for its defaults; left out, the chat's stands. */
      modelChoice: ModelChoiceSchema.nullable().optional(),
      /** The model to send on; left out, the chat's own, or the default for a chat with none. */
      modelURI: AIGatewayModelURI.Schema.optional(),
      /**
       * The card the files were picked on, for a message the person sent by
       * choosing files there: copied into the chat, and a folder's card
       * they chose from is let go, the folder staying closed.
       */
      picked: SessionMessageDataPart.PickedFilesSchema.optional(),
      prompt: z.string(),
      sessionId: StoreId.SessionSchema.optional(),
      /** The project id for the chat this message opens, when it opens one. */
      project: z.string().optional(),
      /**
       * Another of the person's computers to run the turn: the message is
       * written here with only what the person chose, and that computer is
       * asked to answer it (`askTurnElsewhere`), on `model` as it lists it.
       */
      runOn: z
        .object({
          /** What was chosen for `model` there; `modelChoice` is for this computer's. */
          choice: ModelChoiceSchema.optional(),
          device: DeviceIdSchema,
          model: z
            .object({ id: z.string(), name: z.string(), provider: z.string() })
            .optional(),
        })
        .optional(),
      /** The next messages suggested under the reply at the send, and the one pressed. */
      suggestions: SessionMessageDataPart.SuggestionsDataPartSchema.optional(),
      viewing: SessionMessageDataPart.ViewContextDataPartSchema.optional(),
      /**
       * Send when done: while the session's agent works, the message waits
       * unwritten for its turn to end and goes then, with whatever else
       * waits, as the next turn. With nothing working it is sent as usual.
       */
      whenDone: z.boolean().optional(),
    }),
  )
  .output(
    z.object({
      /**
       * An earlier send of the draft (`fromDraft`) wrote its message, and
       * the turn it started is over, so this one started nothing.
       */
      answered: z.literal(true).optional(),
      sessionId: StoreId.SessionSchema,
      /** The message waits for the turn to end, under this id, unwritten. */
      whenDone: z.string().optional(),
    }),
  )
  .handler(
    async ({
      context,
      errors,
      input: {
        asks,
        edits,
        files,
        folders,
        fromDraft,
        id,
        interrupt,
        layout,
        messageSend,
        modelChoice,
        modelURI: chosenModelURI,
        picked,
        prompt,
        sessionId,
        project,
        runOn,
        suggestions,
        viewing,
        whenDone,
      },
    }) =>
      sendingDraft(fromDraft, id, () =>
        sendsInOrder(id, async () => {
          const chatId = id;
          const inHand =
            fromDraft === undefined ? undefined : draftUnderWay(fromDraft);
          if (inHand?.waits !== undefined) {
            return inHand.waits;
          }
          if (inHand?.written !== undefined) {
            return { sessionId: inHand.written.sessionId };
          }

          // One turn at a time: while the chat's own turn waits for or runs
          // on another computer, a message goes only to that computer, which
          // reads it as one sent there: in the turn it runs, or after it.
          const toChat =
            sessionId === undefined || sessionId === sessionOfChat(chatId);
          const onTurn = toChat ? await computerOnTurn(chatId) : undefined;
          if (
            onTurn !== undefined &&
            (edits !== undefined ||
              (runOn !== undefined && runOn.device !== onTurn))
          ) {
            throw errors.INVALID_INPUT({
              message: "The chat’s turn runs on another computer",
            });
          }

          /** Notes that the draft's message is one an earlier send of it stored. */
          const noteStored = (
            draftId: string,
            message: Pick<WrittenDraft, "messageId" | "sessionId">,
          ) => {
            noteDraftWritten(draftId, chatId, {
              links: bareLinksIn(prompt),
              messageId: message.messageId,
              sessionId: message.sessionId,
            });
          };

          /**
           * The send for another computer: the chat and the message written
           * here, with nothing of this computer's, and that computer asked to
           * run the turn. No model is reached and no title made here, since
           * this computer may have no connection that runs the model.
           */
          const sendElsewhere = async (
            {
              choice,
              device,
              model: listed,
            }: {
              choice?: ModelChoice | undefined;
              device: DeviceId;
              model?: ListedModelRef | undefined;
            },
            modelURI: AIGatewayModelURI.Type,
          ) => {
            const askFor = (messageId: StoreId.Message) =>
              askTurnElsewhere({
                chatId,
                ...(choice ? { choice } : {}),
                device,
                message: messageId,
                ...(listed ? { model: listed } : {}),
              });
            // What goes there is named by its place in the Instrument folder,
            // or copied along; a place outside it means nothing there.
            const outside = (at: string) =>
              !pathIsWithin(at, context.workspaceConfig.rootDir);
            if (
              edits !== undefined ||
              picked !== undefined ||
              folders?.some((folder) => outside(folder.path)) ||
              asks?.asks.some((ask) => outside(ask.file.path)) ||
              files?.some((file) => "path" in file && outside(file.path))
            ) {
              throw errors.INVALID_INPUT({
                message:
                  "Only files in the Instrument folder go to another computer",
              });
            }
            const chatSession = await ensureChatSession(
              chatId,
              sessionId ? undefined : prompt,
            );
            if (chatSession.isErr()) {
              throw toORPCError(chatSession.error, errors);
            }
            if (sessionId !== undefined && sessionId !== chatSession.value.id) {
              throw errors.INVALID_INPUT({
                message:
                  "Only a chat's own conversation runs on another computer",
              });
            }
            if (project) {
              await setChatProject(chatId, project);
            }
            // The chat's next message goes there too, until the person picks
            // another computer.
            const kept = await setChatComputer(chatId, device);
            if (kept.isErr()) {
              throw toORPCError(kept.error, errors);
            }
            // Stored by a send that ended, or failed, before it asked that
            // computer or before its answer was heard.
            if (fromDraft !== undefined && stored !== undefined) {
              noteStored(fromDraft, stored);
              if (!(await isTurnAskedFor(chatId, stored.messageId))) {
                await askFor(stored.messageId);
              }
              return { sessionId: stored.sessionId };
            }
            const sending = await withDraftFolder({
              files,
              folders,
              fromDraft,
              rootDir: context.workspaceConfig.rootDir,
            });
            const made = await newMessage({
              asks,
              elsewhere: true,
              files: sending.files,
              folders: sending.folders,
              ...(fromDraft ? { fromDraft } : {}),
              ...(messageSend ? { messageSend } : {}),
              modelChoice,
              modelURI,
              prompt,
              sessionId: chatSession.value.id,
              chatId,
              suggestions,
              viewing,
            });
            if (made.isErr()) {
              throw toORPCError(made.error, errors);
            }
            const message = made.value;
            const saved = await ChatWrites.saveMessageWithParts(
              message,
              chatId,
            );
            if (saved.isErr()) {
              throw toORPCError(saved.error, errors);
            }
            noteWritten({
              carried: sending.sent,
              chatId,
              fromDraft,
              message,
              words: prompt,
            });
            await askFor(message.id);
            return { sessionId: chatSession.value.id };
          };

          const stored =
            fromDraft === undefined
              ? undefined
              : await storedMessageFrom({
                  chatId,
                  draftId: fromDraft,
                  prompt,
                  sessionId: sessionId ?? sessionOfChat(chatId),
                });
          if (
            fromDraft !== undefined &&
            stored !== undefined &&
            !stored.isUnanswered
          ) {
            draftAnswered(fromDraft, chatId);
            return { answered: true as const, sessionId: stored.sessionId };
          }
          const modelURI = chosenModelURI ?? (await modelToSendOn(chatId));
          if (modelURI === undefined) {
            throw errors.INVALID_INPUT({
              message: "No model is chosen to send with",
            });
          }

          if (runOn) {
            return await sendElsewhere(runOn, modelURI);
          }
          if (onTurn !== undefined) {
            const model = await listedOn(onTurn, modelURI);
            return await sendElsewhere(
              {
                ...(model && modelChoice ? { choice: modelChoice } : {}),
                device: onTurn,
                model,
              },
              modelURI,
            );
          }

          const modelResult = await findModel(
            context.workspaceConfig,
            modelURI,
          );

          if (!modelResult.ok) {
            throw toORPCError(modelResult.error, errors);
          }

          const model = modelResult.value;

          // Stored by a send its process ended under, before the turn it was to
          // start, or before that turn answered it.
          if (fromDraft !== undefined && stored !== undefined) {
            noteStored(fromDraft, stored);
            context.workspaceRef.runTurn({
              id,
              ifIdle: true,
              model,
              sessionId: stored.sessionId,
            });
            return { sessionId: stored.sessionId };
          }

          // The chat's own session is written with the chat; a chat from
          // before that gets it here, whichever of its sessions is named.
          const chatSession = await ensureChatSession(
            chatId,
            sessionId ? undefined : prompt,
          );
          if (chatSession.isErr()) {
            throw toORPCError(chatSession.error, errors);
          }
          // Without a session named, the message goes to the chat's own.
          const finalSessionId = sessionId ?? chatSession.value.id;
          if (!sessionId && project) {
            await setChatProject(chatId, project);
          }

          const edit =
            edits === undefined
              ? undefined
              : await beginEdit({
                  chatId,
                  messageId: edits,
                  sessionId: finalSessionId,
                  workspaceRef: context.workspaceRef,
                }).catch((error: unknown) => {
                  throw error instanceof TypedError.Conflict ||
                    error instanceof TypedError.NotFound ||
                    error instanceof TypedError.Storage
                    ? toORPCError(error, errors)
                    : error;
                });

          const messageIdsBeforeResult = await ChatReads.messageIds({
            chatId,
            sessionId: finalSessionId,
          });
          if (messageIdsBeforeResult.isErr()) {
            throw toORPCError(messageIdsBeforeResult.error, errors);
          }
          const isFirstMessageInSession =
            messageIdsBeforeResult.value.length === 0;

          // A computer asleep partway through the chat's turn would go on with
          // it as it wakes, beside the one this message starts here.
          const cutOff = toChat
            ? await askBegunTurnsToStop(chatId, {
                by: "person",
                only: ({ computer }) => computer.state.kind === "asleep",
              })
            : [];

          /**
           * Makes the message and writes it, with everything its send does
           * before the turn it starts: at once for a message sent now, and as
           * the turn it waited out ends for one sent to go when that turn is
           * done, so its id and its notes are of that moment.
           */
          const write = async ({
            prompt: words,
            sentWith,
          }: {
            prompt: string;
            sentWith?: StoreId.Message;
          }): Promise<SessionMessage.UserWithParts> => {
            // A draft's folder is read now, so what landed in it a beat before
            // the press goes too, whatever the window had seen of it.
            const sending = await withDraftFolder({
              files,
              folders,
              fromDraft,
              rootDir: context.workspaceConfig.rootDir,
            });
            // Read before the message is written, while the draft still has
            // the request a guide wrote into it.
            const guideStep =
              fromDraft === undefined
                ? undefined
                : await context.workspaceConfig
                    .guideStepOf?.({ draftId: fromDraft, prompt: words })
                    .catch((error: unknown) => {
                      report(error);
                      return undefined;
                    });
            const messageResult = await newMessage({
              asks,
              files: sending.files,
              folders: sending.folders,
              ...(fromDraft ? { fromDraft } : {}),
              ...(guideStep ? { guideStep } : {}),
              ...(layout ? { layout } : {}),
              ...(messageSend ? { messageSend } : {}),
              modelChoice,
              modelURI,
              ...(picked ? { picked } : {}),
              prompt: words,
              sessionId: finalSessionId,
              chatId,
              suggestions,
              viewing,
              ...(edit ? { without: new Set(edit.takesOut) } : {}),
            });

            if (messageResult.isErr()) {
              throw toORPCError(messageResult.error, errors);
            }

            const made = edit
              ? asNewVersion(messageResult.value, edit)
              : messageResult.value;
            const ready: SessionMessage.UserWithParts = {
              ...made,
              metadata: {
                ...made.metadata,
                ...(sentWith === undefined ? {} : { sentWith }),
              },
              parts: [
                ...made.parts,
                ...cutOff.map(({ computer }) => ({
                  data: { text: cutOffElsewhereNote(computer.name) },
                  metadata: {
                    createdAt: made.metadata.createdAt,
                    id: StoreId.newPartId(),
                    messageId: made.id,
                    sessionId: made.metadata.sessionId,
                  },
                  type: "data-intent" as const,
                })),
              ],
            };

            if (isFirstMessageInSession) {
              // Titling is deliberately non-blocking, so the agent's turn never
              // waits behind it on the first message of a session.
              void (async () => {
                const title = await nameChat({
                  message: ready,
                  model,
                  chatId,
                  workspaceConfig: context.workspaceConfig,
                });
                if (title.isOk()) {
                  await updateSessionTitle({
                    sessionId: ready.metadata.sessionId,
                    chatId,
                    title: title.value,
                  });
                }
              })().catch((error: unknown) => {
                report(error);
              });
            }

            // Written now, so the conversation shows it the moment it was sent; the
            // session runs it when its turn comes and never writes it again.
            // An edit's message goes in as the ones it replaces go out, so the
            // words are never in neither.
            const [written, retracted] = await Promise.all([
              ChatWrites.sendMessage(ready, chatId),
              edit
                ? ChatWrites.retract(
                    chatId,
                    finalSessionId,
                    edit.takesOut,
                    edit.edited.id,
                  )
                : undefined,
            ]);
            if (written.isErr()) {
              throw toORPCError(written.error, errors);
            }
            if (retracted?.isErr()) {
              throw toORPCError(retracted.error, errors);
            }
            const message = written.value;
            // The draft is the message's from here, kept until the turn this
            // starts ends with the message still there, so a Stop before any
            // answer can give it back as it was. Told before the turn starts,
            // so its end always finds the draft sent.
            noteWritten({
              carried: sending.sent,
              chatId,
              fromDraft,
              message,
              words,
            });
            // Files chosen on a folder's card answer it in place of the folder:
            // the card goes as a Stop would take it, waking nobody, since this
            // message is what the agent reads next. A pick card is moved past by
            // the message itself.
            if (picked?.card === "folder") {
              await dismissAsk(chatId, picked.ask);
            }
            // Before the turn it starts, which may look at that window. A message
            // a phone asked this computer to send comes from no window.
            if (context.webContentsId !== undefined) {
              noteWindowSend(message.metadata.sessionId, {
                at: Date.now(),
                messageId: message.id,
                window: context.webContentsId,
              });
            }
            return message;
          };

          const sendsWhenDone =
            whenDone === true &&
            edit === undefined &&
            picked === undefined &&
            !isFirstMessageInSession;
          if (sendsWhenDone) {
            const send: WhenDoneSend = {
              createdAt: new Date(),
              ...(fromDraft === undefined ? {} : { fromDraft }),
              id: crypto.randomUUID(),
              model,
              prompt,
              write,
            };
            if (
              waitForTurnEnd({
                chatId,
                send,
                sessionId: finalSessionId,
                workspaceRef: context.workspaceRef,
              })
            ) {
              const waits = { sessionId: finalSessionId, whenDone: send.id };
              if (fromDraft !== undefined) {
                noteDraftWaits(fromDraft, chatId, waits);
              }
              return waits;
            }
          }

          const message = await write({ prompt });
          context.workspaceRef.addMessage({
            id,
            ...(interrupt && { interrupt }),
            message,
            model,
            saved: true,
            sessionId: message.metadata.sessionId,
          });
          return { sessionId: message.metadata.sessionId };
        }),
      ),
  );

/**
 * The computer each message the person sent among `messages` was sent on, as
 * the chat's records say, for the line where a chat moved computers. None
 * when the writers cannot be read, since the line only adds to the chat.
 */
async function writtenOnFor(
  chatId: ChatId,
  messages: readonly SessionMessage.WithParts[],
): Promise<WrittenOnByMessage> {
  const found = new Map<StoreId.Message, WrittenOn>();
  // A streaming reply's changes hold no message the person sent.
  if (!messages.some((message) => message.role === "user")) {
    return found;
  }
  const writers = await ChatReads.writers({ chatId });
  if (writers.isErr()) {
    return found;
  }
  const here = thisDevice();
  for (const message of messages) {
    const device =
      message.role === "user" ? writers.value.get(message.id) : undefined;
    if (device !== undefined) {
      found.set(message.id, {
        device,
        here: device === here,
        name: await computerName(device),
      });
    }
  }
  return found;
}

/**
 * What each message of a session brought of changed instructions, by the
 * whole of its history. Nothing when that cannot be read, since the card
 * only adds to the chat.
 */
async function instructionsIn({
  id,
  sessionId,
}: {
  id: ChatId;
  sessionId: StoreId.Session;
}): Promise<InstructionsChangesByMessage | undefined> {
  const history = await ChatReads.history({ chatId: id, sessionId });
  return history.isOk()
    ? instructionsChanges(history.value.messages, id)
    : undefined;
}

/**
 * What the transcript draws of a session (`transcript/feed.ts`), as it changes:
 * the end of the session, then only what moved. A reader that scrolls up asks
 * `older` for the turns before.
 */
const liveFeed = base
  .input(
    z.object({
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
      /** Messages the first page reaches back to, where a reader left the chat. */
      through: z.array(StoreId.MessageSchema).optional(),
    }),
  )
  .output(eventIterator(type<TranscriptFeedEvent>()))
  .handler(async function* ({ errors, input, signal }) {
    // Subscribed before the first read, so no change lands unobserved.
    const batches = changedMessageBatches({ ...input, live: true }, signal);
    const unattend = attendChatArrivals(input.id);
    try {
      const read = (only?: Set<StoreId.Message>) =>
        ChatReads.transcript({
          chatId: input.id,
          promptly: true,
          sessionId: input.sessionId,
          ...(only ? { only } : {}),
        })
          .map(withCopiesHere)
          .map((messages) => withVersionNumbers(input.id, messages));
      const projection = new TranscriptProjection(
        input.sessionId,
        input.id,
        input.through,
      );
      const initial = await read();
      if (initial.isErr()) {
        throw toORPCError(initial.error, errors);
      }
      yield projection.reset(
        initial.value,
        await writtenOnFor(input.id, initial.value),
      );

      for await (const batch of batches) {
        const changed = await read(batch.updated);
        if (changed.isErr()) {
          // A message and its parts are written together, so a read that fails
          // falls back to the whole session.
          const reload = await read();
          if (reload.isErr()) {
            throw toORPCError(reload.error, errors);
          }
          yield projection.reset(
            reload.value,
            await writtenOnFor(input.id, reload.value),
          );
          continue;
        }
        const messages = changed.value;
        const found = new Set(messages.map(({ id }) => id));
        const ids = messages.some(({ id }) => projection.isNew(id))
          ? await ChatReads.messageIds({
              chatId: input.id,
              sessionId: input.sessionId,
            })
          : undefined;
        const removed = [
          ...batch.removed,
          ...[...batch.updated].filter((id) => !found.has(id)),
        ];
        const event = projection.update({
          changed: messages,
          ...(ids?.isOk() ? { ids: ids.value } : {}),
          instructions:
            removed.length > 0 ||
            messages.some(
              (message) =>
                message.role === "user" ||
                message.parts.some(
                  (part) =>
                    part.type === "data-setupChanges" ||
                    part.type === "data-chatChanges",
                ),
            )
              ? await instructionsIn(input)
              : undefined,
          removed,
          writtenOn: await writtenOnFor(input.id, messages),
        });
        if (event) {
          yield event;
        }
      }
    } finally {
      unattend();
      await batches.return();
    }
  });

/** The turns before `before`, for a reader scrolling up. */
const older = base
  .input(
    z.object({
      before: StoreId.MessageSchema,
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(type<TranscriptFeed>())
  .handler(async ({ errors, input }) => {
    const messages = await ChatReads.transcript({
      chatId: input.id,
      promptly: true,
      sessionId: input.sessionId,
    })
      .map(withCopiesHere)
      .map((each) => withVersionNumbers(input.id, each));
    if (messages.isErr()) {
      throw toORPCError(messages.error, errors);
    }
    return lastTurnsOf(messages.value, {
      ...input,
      chatId: input.id,
      writtenOn: await writtenOnFor(input.id, messages.value),
    });
  });

/** An earlier version of an edited message, with all that followed it. */
const version = base
  .input(
    z.object({
      edited: StoreId.MessageSchema,
      id: ChatIdSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(type<TranscriptMessage[]>())
  .handler(async ({ errors, input }) => {
    const messages = await ChatReads.versionTranscript({
      chatId: input.id,
      edited: input.edited,
      sessionId: input.sessionId,
    })
      .map(withCopiesHere)
      .map((each) => withVersionNumbers(input.id, each));
    if (messages.isErr()) {
      throw toORPCError(messages.error, errors);
    }
    // Those messages are the version's end, and a change is read from its start.
    const history = await ChatReads.versionHistory({
      chatId: input.id,
      edited: input.edited,
      sessionId: input.sessionId,
    });
    const instructions = history.isOk()
      ? instructionsChanges(history.value, input.id)
      : undefined;
    return messages.value.flatMap((message) => {
      const light = transcriptMessage(message, {
        instructionsChanges: instructions?.get(message.id),
      });
      return light ? [light] : [];
    });
  });

/**
 * Which turns of the session have `query` in the words they show, and how
 * many times, oldest first: what a chat's find counts of the turns it has
 * not loaded to draw yet.
 */
const find = base
  .input(
    z.object({
      id: ChatIdSchema,
      query: z.string().min(1),
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(type<TurnMatches[]>())
  .handler(async ({ errors, input }) => {
    const messages = await ChatReads.transcript({
      chatId: input.id,
      sessionId: input.sessionId,
    });
    if (messages.isErr()) {
      throw toORPCError(messages.error, errors);
    }
    return findInTranscript({
      messages: messages.value.flatMap((message) => {
        const light = transcriptMessage(message);
        return light ? [light] : [];
      }),
      query: input.query,
      sessionId: input.sessionId,
    });
  });

/**
 * One message whole, as it changes: what a step opened in the transcript reads
 * for the command and output the feed leaves out.
 */
const liveWhole = base
  .input(
    z.object({
      id: ChatIdSchema,
      messageId: StoreId.MessageSchema,
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(eventIterator(type<SessionMessage.WithParts | null>()))
  .handler(async function* ({ errors, input, signal }) {
    const batches = changedMessageBatches({ ...input, live: true }, signal);
    const only = new Set([input.messageId]);
    const read = async () => {
      const messages = await ChatReads.transcript({
        bytes: true,
        chatId: input.id,
        earlierVersions: true,
        only,
        promptly: true,
        sessionId: input.sessionId,
      });
      if (messages.isErr()) {
        throw toORPCError(messages.error, errors);
      }
      return messages.value[0] ?? null;
    };
    try {
      yield await read();
      for await (const batch of batches) {
        if (
          batch.updated.has(input.messageId) ||
          batch.removed.has(input.messageId)
        ) {
          yield await read();
        }
      }
    } finally {
      await batches.return();
    }
  });

/**
 * What a developer reads beside a session's transcript, as it changes. Worked
 * out from the whole session, so what a page of turns doesn't hold still counts,
 * and sent again only when it says something new.
 */
const liveDeveloperNotes = base
  .input(z.object({ id: ChatIdSchema, sessionId: StoreId.SessionSchema }))
  .output(eventIterator(type<DeveloperNote[]>()))
  .handler(async function* ({ errors, input, signal }) {
    const batches = changedMessageBatches({ ...input, live: true }, signal);
    const read = async () => {
      const notes = await sessionDeveloperNotes({
        chatId: input.id,
        sessionId: input.sessionId,
      });
      if (notes.isErr()) {
        throw toORPCError(notes.error, errors);
      }
      return notes.value.notes;
    };
    try {
      let last = await read();
      yield last;
      for await (const _batch of batches) {
        // Changes that land meanwhile join the next batch, so a reply
        // streaming costs a read at this rate rather than one per token.
        await new Promise((resolve) => {
          setTimeout(resolve, NOTES_AT_MOST_EVERY_MS);
        });
        // A chat put in the trash has no notes left to read.
        if (resolveChat(input.id) === undefined) {
          return;
        }
        const next = await read();
        if (!isEqual(next, last)) {
          last = next;
          yield next;
        }
      }
    } finally {
      await batches.return();
    }
  });

/** What one note's card shows, read when the card opens. */
const developerNoteBody = base
  .input(
    z.object({
      id: ChatIdSchema,
      note: z.string(),
      sessionId: StoreId.SessionSchema,
    }),
  )
  .output(type<DeveloperNoteBody | null>())
  .handler(async ({ errors, input }) => {
    const notes = await sessionDeveloperNotes({
      chatId: input.id,
      sessionId: input.sessionId,
    });
    if (notes.isErr()) {
      throw toORPCError(notes.error, errors);
    }
    return notes.value.bodies.get(input.note) ?? null;
  });

export const message = {
  create,
  developerNoteBody,
  find,
  list: listWithParts,
  live: {
    developerNotes: liveDeveloperNotes,
    feed: liveFeed,
    whole: liveWhole,
  },
  older,
  sentFromDraft,
  version,
};
