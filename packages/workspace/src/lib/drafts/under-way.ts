import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { tellApp } from "../agent-news";
import { draftMessagesIn } from "./send";
import { type SentFromDraft } from "./send-from-folder";

/**
 * The drafts this process has a send under way for: from when the send
 * arrives, through its message being written, or waiting for a turn to end
 * before it is, until the turn the message started is over or the message is
 * taken back. The app keeps such a draft on its way, so a Stop before any
 * answer can give it back as it was. What is under way in a process that
 * ended is under way no longer.
 */
const underWay = new Map<string, DraftUnderWay>();

interface DraftUnderWay {
  chatId: ChatId;
  /** Its message waits for the session's turn to end, under this id, unwritten. */
  waits?: { sessionId: StoreId.Session; whenDone: string };
  written?: WrittenDraft;
}

/** A draft's message, once it is in its chat. */
export interface WrittenDraft {
  /** What of its folder the message took, where this process wrote it. */
  carried?: SentFromDraft;
  /** The addresses in its words with no words of their own. */
  links: string[];
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}

/** A turn that ended, as its session says (`session.done`) or the computer it was asked of. */
interface EndedTurn {
  chatId: ChatId;
  sessionId: StoreId.Session;
  /** Whether the person's Stop ended it and asked for the message back (`StopNotice.takesBack`). */
  takesBack: boolean;
}

/**
 * Runs `send`, which sends the draft into the chat, with the draft under way
 * from now on: past its end where the send went through, and no longer where
 * it failed, when the draft is whoever sent it's to give back. A send of a
 * draft already under way leaves that to the first.
 */
export async function sendingDraft<T>(
  draftId: string | undefined,
  chatId: ChatId,
  send: () => Promise<T>,
): Promise<T> {
  if (draftId === undefined || underWay.has(draftId)) {
    return send();
  }
  underWay.set(draftId, { chatId });
  try {
    return await send();
  } catch (error) {
    underWay.delete(draftId);
    throw error;
  }
}

/** Where a send of the draft that is under way stands, past being sent. */
export function draftUnderWay(
  draftId: string,
): Pick<DraftUnderWay, "waits" | "written"> | undefined {
  return underWay.get(draftId);
}

/** The drafts under way into the chat, by id. */
export function draftsUnderWayIn(chatId: ChatId): string[] {
  return [...underWay].flatMap(([id, draft]) =>
    draft.chatId === chatId ? [id] : [],
  );
}

/** Notes that the draft's message waits for a turn to end, unwritten. */
export function noteDraftWaits(
  draftId: string,
  chatId: ChatId,
  waits: NonNullable<DraftUnderWay["waits"]>,
): void {
  underWay.set(draftId, { chatId, waits });
}

/** Notes that the draft's message is written, and tells the app, before the turn it starts. */
export function noteDraftWritten(
  draftId: string,
  chatId: ChatId,
  written: WrittenDraft,
): void {
  underWay.set(draftId, { chatId, written });
  tellWritten(draftId, chatId, written);
}

function tellWritten(
  draftId: string,
  chatId: ChatId,
  { carried, links, messageId }: WrittenDraft,
): void {
  tellApp({
    chatId,
    draft: { ...(carried === undefined ? {} : { carried }), id: draftId },
    links,
    messageId,
    type: "messageWritten",
  });
}

/** Tells the app again of each draft whose message is written and whose turn is not over. */
export function tellDraftsWritten(): void {
  for (const [draftId, { chatId, written }] of underWay) {
    if (written !== undefined) {
      tellWritten(draftId, chatId, written);
    }
  }
}

/**
 * Forgets a draft whoever asks for its message back gives back themselves:
 * the window whose Stop or Undo Send took it.
 */
export function forgetDraft(draftId: string): void {
  underWay.delete(draftId);
}

/** Forgets a draft whose message will not be sent, or is gone, and has the app make it the person's again. */
export function letGoOfDraft(draftId: string, chatId: ChatId): void {
  underWay.delete(draftId);
  tellApp({ chatId, draft: draftId, type: "messageTakenBack" });
}

/** Tells the app that a draft is done with: its message is in the chat, and the turn it started is over. */
export function draftAnswered(draftId: string, chatId: ChatId): void {
  underWay.delete(draftId);
  tellApp({ chatId, draftsAnswered: [draftId], links: [], type: "turnEnded" });
}

/**
 * Settles the drafts whose messages were written into the session whose turn
 * ended, by what the chat's records say of each, answering the ones that are
 * done with:
 *
 * - Its message is in the chat: the turn it started is over. Not while that
 *   turn's Stop asked to take back the messages nothing answered and this is
 *   one of them: the take-back decides it once the turn has wound down, and
 *   the window it answers gives the draft back.
 * - Its message is not, taken back or the chat gone: it is let go of
 *   (`letGoOfDraft`).
 *
 * A draft written into another session waits for that session's turn.
 */
export async function settleDraftsAfterTurn({
  chatId,
  sessionId,
  takesBack,
}: EndedTurn): Promise<string[]> {
  // As the turn ends, before anything is read: a message written meanwhile
  // is another turn's.
  const written = [...underWay].filter(
    ([, draft]) =>
      draft.chatId === chatId && draft.written?.sessionId === sessionId,
  );
  if (written.length === 0) {
    return [];
  }
  const messages = await draftMessagesIn(chatId);
  const answered: string[] = [];
  for (const [id, draft] of written) {
    // Taken back, and maybe sent again, while the records were read.
    if (underWay.get(id) !== draft) {
      continue;
    }
    const message = messages.get(id);
    if (message === undefined) {
      letGoOfDraft(id, chatId);
    } else if (!(takesBack && message.isUnanswered)) {
      underWay.delete(id);
      answered.push(id);
    }
  }
  return answered;
}
