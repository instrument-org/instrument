import { splitLinks } from "@instrument-org/shared/link-text";
import { unique } from "radashi";

import { publisher } from "../rpc/publisher";
import { type ChatId } from "../schemas/chat-id";
import { type Stopper } from "../schemas/stop-notice";
import { type StoreId } from "../schemas/store-id";
import { isAppListening, tellApp, tellAppOnceListening } from "./agent-news";
import { chatById, chatIsWorking } from "./chat/chats";
import { latestTurnReplies, latestTurnText } from "./chat/notification-text";
import { openAsks } from "./chat/open-asks";
import { settleIsNews } from "./chat/settle-is-news";
import {
  cutOffTurnAskedByPhone,
  endsTurnAskedByPhone,
} from "./chat/turns-elsewhere";
import { ChatReads } from "./chat-reads";
import { createWriteQueue } from "./create-write-queue";
import { settleDraftsAfterTurn } from "./drafts/under-way";
import { isScheduledRunUnderWay } from "./schedule/runs-under-way";
import { type WorkspaceServices } from "./workspace-services";
import { type Workspace } from "./workspace";

/** The addresses written on their own in `text`, with no words of their own, each once. */
export function bareLinksIn(text: string): string[] {
  return unique(
    splitLinks(text).flatMap((segment) =>
      segment.type === "link" && segment.label === segment.href
        ? [segment.href]
        : [],
    ),
  );
}

/**
 * Tells the app of the chats' turns and cards as they come and go
 * (`AgentNews`), for as long as the process runs, and settles the drafts
 * under way as turns end, which it does whether or not the app is listening.
 *
 * What the app needs with a piece of news is read here, and news of one chat
 * never waits on another's reads. A read that fails is logged and left out:
 * the rest is still told.
 */
export function startTellingAppOfChats(services: WorkspaceServices): void {
  publisher.subscribe("session.done", ({ id, notice, sessionId }) => {
    void tellTurnEnded({
      chatId: id,
      sessionId,
      takesBack: notice?.takesBack === true,
    });
  });
  publisher.subscribe("turn.endedElsewhere", ({ id, sessionId }) => {
    void tellTurnEnded({ chatId: id, sessionId, takesBack: false });
  });
  // One at a time in each chat, so a task's card is told before the
  // settling of a chat it is still up in.
  const inOrder = createWriteQueue();
  publisher.subscribe("chat.settled", (settled) => {
    if (!isAppListening()) {
      return;
    }
    // Asked before any read: the scheduler finishes the run once it has
    // checked how it went.
    const scheduledRun = isScheduledRunUnderWay(settled.id);
    void inOrder(settled.id, () =>
      tellSettled({ ...settled, scheduledRun, workspace: services.workspace }),
    );
  });
  // Found as the chat list is first read, which may be before the app listens.
  publisher.subscribe("sessions.cutOff", ({ chatTurn, id }) => {
    if (chatTurn) {
      void inOrder(id, () => tellCutOff(services.workspace, id, chatTurn));
    }
  });
  publisher.subscribe("ask.opened", ({ askId, byTask, id }) => {
    if (byTask && isAppListening()) {
      void inOrder(id, () => tellTaskAsked(services.workspace, id, askId));
    }
  });
}

/** Settles with what `read` answers of the chat, or with `without` where it fails, which is logged. */
async function readOr<T>(
  chatId: ChatId,
  read: Promise<T>,
  without: T,
): Promise<T> {
  try {
    return await read;
  } catch (error) {
    console.warn(`[agent-news] Could not read all of ${chatId}`, error);
    return without;
  }
}

/** The session's messages, read promptly, throwing where they can't be read. */
async function promptTranscript(input: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}) {
  const transcript = await ChatReads.transcript({ ...input, promptly: true });
  if (transcript.isErr()) {
    throw transcript.error;
  }
  return transcript.value;
}

async function tellTurnEnded(
  ended: Parameters<typeof settleDraftsAfterTurn>[0],
): Promise<void> {
  const { chatId } = ended;
  const [draftsAnswered, links] = await Promise.all([
    readOr(chatId, settleDraftsAfterTurn(ended), []),
    isAppListening()
      ? readOr(
          chatId,
          promptTranscript(ended).then((messages) =>
            unique(latestTurnReplies(messages).flatMap(bareLinksIn)),
          ),
          [],
        )
      : [],
  ]);
  tellApp({ chatId, draftsAnswered, links, type: "turnEnded" });
}

async function tellSettled({
  by,
  id: chatId,
  scheduledRun,
  sessionId,
  workspace,
}: {
  by?: Stopper;
  id: ChatId;
  scheduledRun: boolean;
  sessionId: StoreId.Session;
  workspace: Workspace;
}): Promise<void> {
  const askedByPhone = await readOr(
    chatId,
    endsTurnAskedByPhone(chatId),
    false,
  );
  const settled = {
    askedByPhone,
    ...(by === undefined ? {} : { by }),
    chatId,
    scheduledRun,
    type: "chatSettled" as const,
  };
  if (!settleIsNews({ by })) {
    tellApp({ ...settled, asks: [] });
    return;
  }
  const [asks, chat, lastWords] = await Promise.all([
    readOr(chatId, openAsks(chatId), []),
    readOr(chatId, chatById(workspace, chatId), undefined),
    readOr(
      chatId,
      promptTranscript({ chatId, sessionId }).then(latestTurnText),
      undefined,
    ),
  ]);
  tellApp({
    ...settled,
    asks,
    ...(chat === undefined ? {} : { status: chat.status, title: chat.title }),
    ...(lastWords === undefined ? {} : { lastWords }),
  });
}

async function tellCutOff(
  workspace: Workspace,
  chatId: ChatId,
  turn: { at: Date; scheduledRun: boolean },
): Promise<void> {
  const [askedByPhone, chat] = await Promise.all([
    readOr(chatId, cutOffTurnAskedByPhone(chatId), false),
    readOr(chatId, chatById(workspace, chatId), undefined),
  ]);
  if (chat) {
    tellAppOnceListening({
      ...turn,
      askedByPhone,
      chatId,
      title: chat.title,
      type: "turnCutOff",
    });
  }
}

async function tellTaskAsked(
  workspace: Workspace,
  chatId: ChatId,
  askId: string,
): Promise<void> {
  if (!(await readOr(chatId, chatIsWorking(workspace, chatId), false))) {
    return;
  }
  const ask = (await readOr(chatId, openAsks(chatId), [])).find(
    ({ id }) => id === askId,
  );
  if (ask === undefined) {
    return;
  }
  const title = (await readOr(chatId, chatById(workspace, chatId), undefined))
    ?.title;
  tellApp({
    ask,
    chatId,
    ...(title === undefined ? {} : { title }),
    type: "taskAsked",
  });
}
