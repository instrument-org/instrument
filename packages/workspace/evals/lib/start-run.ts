import { AIGatewayModelURI, fetchModel } from "@instrument-org/ai-gateway";

import { ensureChat } from "../../src/lib/chat/chat-records";
import { addChildTask } from "../../src/lib/chat/children";
import { grantFolder } from "../../src/lib/chat/grants";
import { enqueueWake } from "../../src/lib/chat/wake-queue";
import { renameChat } from "../../src/lib/chat/chats";
import { newMessage } from "../../src/lib/new-message";
import { ChatWrites } from "../../src/lib/chat-writes";
import { setChatModel } from "../../src/lib/chat-settings";
import { scheduledRunEnd } from "../../src/lib/schedule/run-verdict";
import { publisher } from "../../src/rpc/publisher";
import { type FileUpload } from "../../src/schemas/file-upload";
import { type LayoutRead } from "../../src/schemas/group-layout";
import { type SessionMessage } from "../../src/schemas/session/message";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { StoreId } from "../../src/schemas/store-id";
import { type ChatId } from "../../src/schemas/chat-id";
import { noteWindowSend } from "../../src/lib/chat/window-sends";
import { seedChatHistory, type SeededTurn } from "./seed-chat-history";
import { type StartsTask, startTaskForChat } from "./start-task";
import { writtenAt } from "./written-at";
import { report } from "../../src/lib/reporter";
import { type WorkspaceServices } from "../../src/lib/workspace-services";

/** The stand-in window's web contents, as a send from it names it. */
const STAND_IN_WINDOW = 1;

/** A scheduled chat's run, and what came before it. */
export interface StartsOnRun {
  /**
   * What the chat did with the message that scheduled it. Absent for a chat
   * the app made, whose first message is the app's and starts no turn.
   */
  answered?: Omit<SeededTurn, "ask">;
  /**
   * The turns between that one and the run before, oldest first, each written
   * at its own time: the chat's earlier runs, and what the person wrote.
   */
  earlier?: readonly (SeededTurn & { at: number })[];
  /** The run before this one, and how it went. */
  before?: Omit<SeededTurn, "ask"> & {
    run: SessionMessageDataPart.ScheduledRunDataPart;
  };
  /** What the run's turn starts with, as the scheduler hands it over. */
  run: SessionMessageDataPart.ScheduledRunDataPart;
  /**
   * When the chat was scheduled, in epoch ms: its first turn is written then
   * and the later ones at their own, for a job that goes by what happened
   * since its last run. All are written now when absent.
   */
  scheduledAt?: number;
  /** What happened outside the chat between that reply and the run. */
  since?: () => Promise<void>;
}

/**
 * Starts one eval run the way the product starts the agent it measures.
 *
 * A chat case opens a chat with the prompt, as the window's first send does.
 * A task case makes a chat and a task in it, a session of the chat's started
 * from its empty conversation, then sends the prompt to the task, as `task
 * new` does: the agent answers in a task a chat owns, the only kind the
 * product makes, without spending a chat turn to get there. That chat is
 * never written in, so it is never woken when the task finishes.
 *
 * A chat case with `startsTask` sends the prompt without running the chat's
 * turn on it: the chat's first step is a stand-in that starts t1 through
 * `task new` (`startTaskForChat`), and the chat runs from its next message,
 * a follow-up or the task's wake.
 *
 * A chat case with `startsOnRun` has the prompt and its reply written as an
 * earlier turn, with any run before, and starts on a run of its schedule,
 * woken as the scheduler wakes one and checked once it settles, as the
 * scheduler checks one (`lastRunCheck`).
 */
export async function startRun(
  {
    beforeSend,
    files,
    folders,
    fromWindow,
    guideStep,
    kind,
    layout,
    messageAction,
    modelURI,
    name,
    prompt,
    startsOnRun,
    startsTask,
    viewing,
  }: {
    /** Run once the chat exists, before the prompt is sent, with its own session. */
    beforeSend?: (chat: {
      chatId: ChatId;
      sessionId: StoreId.Session;
    }) => Promise<void>;
    files?: FileUpload.Type[];
    folders?: { path: string }[];
    /** Sent from a window of this run, as the composer sends, so the chat may look at it. */
    fromWindow?: boolean;
    /** The guide step the first message's request came from. */
    guideStep?: SessionMessageDataPart.GuideStepDataPart;
    kind: "chat" | "task";
    /** The chat's tab group as the first message was sent. */
    layout?: LayoutRead;
    /** The Send pressed on an email card, carried on the first message. */
    messageAction?: (chat: {
      chatId: ChatId;
    }) => SessionMessageDataPart.MessageActionDataPart;
    modelURI: string;
    name: string;
    prompt: string;
    startsOnRun?: StartsOnRun;
    startsTask?: StartsTask | readonly StartsTask[];
    /** What the window had on screen, as the note on the first message. */
    viewing?: SessionMessageDataPart.ViewContextDataPart;
  },
  services: WorkspaceServices,
): Promise<{ id: ChatId; sessionId: StoreId.Session }> {
  const uri = AIGatewayModelURI.Schema.parse(modelURI);
  const modelResult = await fetchModel({
    captureException: report,
    configs: services.models.getAIProviderConfigs(),
    modelCache: services.models.modelCache,
    modelURI: uri,
  });
  if (!modelResult.ok) {
    throw modelResult.error;
  }
  const model = modelResult.value;

  const chatSession = StoreId.newSessionId();
  const scheduledAt = startsOnRun?.scheduledAt;
  const chatId: ChatId = await (scheduledAt === undefined
    ? ensureChat(chatSession, prompt)
    : writtenAt(scheduledAt, () => ensureChat(chatSession, prompt)));
  await grantCaseFolders(chatId, folders);
  await beforeSend?.({ chatId, sessionId: chatSession });
  let sessionId = chatSession;
  if (kind === "task") {
    // The chat's model is the task's, so the case's is the chat's, as the
    // composer's send would have made it.
    (await setChatModel(services.models, chatId, uri))._unsafeUnwrap();
    const now = new Date();
    sessionId = (
      await addChildTask(chatId, {
        createdAt: now,
        id: StoreId.newSessionId(),
        title: name,
        updatedAt: now,
      })
    ).id;
  }

  if (startsOnRun) {
    (await setChatModel(services.models, chatId, uri))._unsafeUnwrap();
    const { answered, before, earlier = [] } = startsOnRun;
    const seedTurn = (turn: SeededTurn, at: number | undefined) => {
      const write = () =>
        seedChatHistory({
          chatId,
          ...(earlier.length > 0 && { modelId: model.canonicalId }),
          modelURI: uri,
          services,
          sessionId,
          summary: () => "",
          turns: [turn],
        });
      return scheduledAt === undefined || at === undefined
        ? write()
        : writtenAt(at, write);
    };
    if (answered) {
      await seedTurn({ ask: prompt, ...answered }, scheduledAt);
    } else {
      await writtenAt(scheduledAt ?? Date.now(), async () => {
        const opening = openedByApp(sessionId, prompt);
        (
          await ChatWrites.saveMessageWithParts(opening, chatId)
        )._unsafeUnwrap();
      });
    }
    for (const { at, ...turn } of earlier) {
      await seedTurn(turn, at);
    }
    if (before) {
      await seedTurn({ ...before, ask: before.run }, before.run.due);
    }
    await renameChat(chatId, name);
    await startsOnRun.since?.();
    publisher.subscribe("chat.settled", ({ id }) => {
      if (id === chatId) {
        void scheduledRunEnd(services.models, chatId).catch(report);
      }
    });
    await enqueueWake({
      chatId,
      part: { data: startsOnRun.run, type: "data-scheduledRun" },
      services,
    });
    return { id: chatId, sessionId };
  }

  const sent = await newMessage({
    files,
    folders,
    modelURI: uri,
    prompt,
    services,
    sessionId,
    chatId,
    ...(guideStep ? { guideStep } : {}),
    ...(layout ? { layout } : {}),
    ...(messageAction ? { messageAction: messageAction({ chatId }) } : {}),
    ...(viewing ? { viewing } : {}),
  });
  if (sent.isErr()) {
    throw sent.error;
  }
  const message = sent.value;
  if (fromWindow) {
    noteWindowSend(sessionId, {
      at: Date.now(),
      messageId: message.id,
      window: STAND_IN_WINDOW,
    });
  }

  // Named the way a person names a chat, which settles its title: otherwise a
  // chat case's first exchange retitles it, and a task case's chat stays a
  // placeholder, and `report <dir>` finds a run's case by that name.
  await renameChat(chatId, name);

  if (startsTask && kind === "chat") {
    // What the composer's send does before the turn: the chat's model, and
    // the message in the store.
    (await setChatModel(services.models, chatId, uri))._unsafeUnwrap();
    (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    for (const each of [startsTask].flat()) {
      await startTaskForChat(chatId, sessionId, each, model, services);
    }
    return { id: chatId, sessionId };
  }

  services.workspace.createSession({
    id: chatId,
    message,
    model,
    sessionId,
  });
  return { id: chatId, sessionId };
}

/** The first message of a scheduled chat the app made, as `update-memories.ts` writes it. */
function openedByApp(
  sessionId: StoreId.Session,
  text: string,
): SessionMessage.UserWithParts {
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const metadata = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId,
    sessionId,
  });
  return {
    id: messageId,
    metadata: { createdAt, sessionId },
    parts: [
      { metadata: metadata(), text, type: "text" },
      { data: {}, metadata: metadata(), type: "data-openedByApp" },
    ],
    role: "user",
  };
}

/**
 * Grants the chat each folder a case sends, before its first message. Sending
 * a folder grants nothing in the product (the agent asks when it first
 * reaches in), so a case's `folders` stand for folders this chat was already
 * allowed, as an earlier Allow in it would leave them.
 */
export async function grantCaseFolders(
  chatId: ChatId,
  folders: { path: string }[] = [],
) {
  for (const folder of folders) {
    await grantFolder({ chatId, path: folder.path, source: "card" });
  }
}
