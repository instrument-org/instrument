import fs from "node:fs";
import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { unansweredMessages } from "../chat/unanswered-messages";
import { chatDir } from "../record-folders";
import { type FoldedChat } from "../records/fold";
import { foldChatInFolder } from "../records/fold-folder";

/**
 * Sending a draft, in steps that can each be interrupted.
 *
 * The records are what "sent" means. A message names the draft it came from
 * (`fromDraft`), and that message is the only thing that says the draft was
 * sent: a draft is pointed at its chat first (`sending`), the message is
 * appended next (`sent`), and the draft, folder and all, is taken away only
 * once the turn the message started has ended with the message still there.
 * A Stop that takes the message back before any answer retracts it, and the
 * draft is the person's again, exactly as it was.
 *
 * So one rule settles a draft on its way wherever the app stops: its chat
 * holds its message, and the draft is finished; it does not (never written,
 * or taken back), and the draft is the person's again. A draft another
 * computer is sending (its `sender`) is the exception for a day: its
 * message may be written there and not yet synced here.
 */

/** How long a launch leaves a draft another computer is sending to that computer. */
export const OTHER_SENDER_WAIT_MS = 24 * 60 * 60 * 1000;

/** A draft a launch finds pointed at a chat, as {@link settleSentDrafts} reads it. */
export interface DraftToSettle {
  /** The chat it is on its way into, or else the chat a reply is for. */
  chatId: ChatId;
  id: string;
  /** Whether it is on its way (`sending`, or `sent` beside it) rather than a reply waiting. */
  isOnItsWay: boolean;
  /** The computer sending it, where it is on its way. */
  sender?: string;
  /** When it last changed, in milliseconds since the epoch. */
  updatedAt: number;
}

/** What the rule above says of each draft a launch finds pointed at a chat. */
export interface SentDraftsSettled {
  /** Each draft whose chat holds its message: it is finished, folder and all. */
  finished: string[];
  /** Each draft left as it is, with why. */
  left: { id: string; reason: string }[];
  /** Each draft on its way whose chat holds no message from it: it is the person's again. */
  released: string[];
}

/**
 * Settles every draft a launch finds pointed at a chat, by the rule above:
 * one whose chat holds a message naming it is finished, since no turn is
 * running yet to answer it; one on its way whose chat holds no such message
 * is the person's again, as the kind of draft it was. A reply naming its
 * chat but not on its way is finished only where its chat holds its message.
 *
 * Reads the chats' record folders, or asks `messagesIn` of each chat, and
 * decides; the drafts' writer applies what it says. The local copy has to
 * have taken in what the workspace folder had first: one behind it would
 * read a message another computer wrote as never sent.
 */
export async function settleSentDrafts({
  chatsDir,
  deviceId,
  drafts,
  folderChatsDir,
  messagesIn,
  now = Date.now(),
}: {
  /** The chats' record folders: the local copy in the app. */
  chatsDir: string;
  /** This computer's device id, which a draft it is sending names as its `sender`. */
  deviceId: string;
  drafts: readonly DraftToSettle[];
  /**
   * The workspace folder's `.instrument/chats/`, where `chatsDir` is the
   * local copy: a chat there and not yet in the local copy is still on its
   * way, and its drafts are left for a later launch.
   */
  folderChatsDir?: string;
  /**
   * The messages in a chat that name their drafts (`draftMessagesIn`), as
   * the process that sends into the chat answers them, where given in place
   * of folding the chat's records folder in `chatsDir` here. A draft that
   * process has a send under way for (`underWay`) is left to that send.
   */
  messagesIn?: (chatId: ChatId) => Promise<ChatDrafts>;
  now?: number;
}): Promise<SentDraftsSettled> {
  const settled: SentDraftsSettled = { finished: [], left: [], released: [] };
  const sentInto = new Map<string, Promise<ChatDrafts | string>>();
  for (const draft of drafts) {
    const chat = draft.chatId;
    let read = sentInto.get(chat);
    if (read === undefined) {
      const dir = path.join(chatsDir, chat);
      read = draftsSentInto(
        dir,
        folderChatsDir && path.join(folderChatsDir, chat),
        async () =>
          messagesIn
            ? messagesIn(chat)
            : { messages: await draftMessagesInFolder(dir), underWay: [] },
      );
      sentInto.set(chat, read);
    }
    const sent = await read;
    if (typeof sent === "string") {
      settled.left.push({ id: draft.id, reason: sent });
      continue;
    }
    if (sent.underWay.includes(draft.id)) {
      settled.left.push({
        id: draft.id,
        reason: `its send into ${chat} is under way`,
      });
      continue;
    }
    if (sent.messages.has(draft.id)) {
      settled.finished.push(draft.id);
      continue;
    }
    if (!draft.isOnItsWay) {
      settled.left.push({
        id: draft.id,
        reason: `${chat} holds no message from it`,
      });
      continue;
    }
    const { sender } = draft;
    if (
      sender !== undefined &&
      sender !== deviceId &&
      now - draft.updatedAt < OTHER_SENDER_WAIT_MS
    ) {
      settled.left.push({
        id: draft.id,
        reason: `${sender} is sending it into ${chat}`,
      });
      continue;
    }
    // A send that never landed, or a message taken back.
    settled.released.push(draft.id);
  }
  return settled;
}

/**
 * The drafts a chat's records say were sent into it, by id, as `messagesIn`
 * reads them, or why they could not be read. A chat with no record folder at all reads as holding nothing,
 * which is what a draft pointed at a chat whose send never reached the
 * records looks like: it is left to be sent again.
 */
async function draftsSentInto(
  dir: string,
  inFolder: string | undefined,
  messagesIn: () => Promise<ChatDrafts>,
): Promise<ChatDrafts | string> {
  // A folder's entry is looked at, never a file in it.
  if (inFolder && !(await exists(dir)) && (await exists(inFolder))) {
    return "its chat is not on this computer yet";
  }
  try {
    return await messagesIn();
  } catch (error) {
    return `its chat's records could not be read (${String(error)})`;
  }
}

function exists(target: string): Promise<boolean> {
  return fs.promises.stat(target).then(
    () => true,
    () => false,
  );
}

/** What a chat has of the drafts sent into it. */
interface ChatDrafts {
  /** The messages that name the draft they came from, by draft id. */
  messages: ReadonlyMap<string, DraftMessage>;
  /** The drafts whose send is not over: unwritten yet, or the turn it started still running. */
  underWay: readonly string[];
}

/** Where a draft's message stands in its chat: the session it is in, and whether a Stop now would take it back. */
export interface DraftMessage {
  /** It is one of the messages {@link unansweredMessages} names: nothing has answered it. */
  isUnanswered: boolean;
  sessionId: StoreId.Session;
}

/**
 * Each message in the chat that names the draft it came from, by that
 * draft's id. A draft missing here was never sent into the chat, or its
 * message was taken back; a chat that is gone holds none.
 */
export async function draftMessagesIn(
  chatId: ChatId,
): Promise<Map<string, DraftMessage>> {
  let dir: string;
  try {
    dir = chatDir(chatId);
  } catch {
    return new Map();
  }
  return draftMessagesInFolder(dir);
}

/** {@link draftMessagesIn}, read from the chat's record folder. */
export async function draftMessagesInFolder(
  dir: string,
): Promise<Map<string, DraftMessage>> {
  let chat: FoldedChat;
  try {
    chat = await foldChatInFolder(dir);
  } catch (error) {
    if (isMissing(error)) {
      return new Map();
    }
    throw error;
  }
  const found = new Map<string, DraftMessage>();
  for (const session of chat.sessions) {
    const waiting =
      unansweredMessages(session.messages, session.id)?.messages ?? [];
    for (const message of session.messages) {
      if (
        message.role === "user" &&
        typeof message.metadata.fromDraft === "string"
      ) {
        found.set(message.metadata.fromDraft, {
          isUnanswered: waiting.some((each) => each === message),
          sessionId: session.id,
        });
      }
    }
  }
  return found;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
