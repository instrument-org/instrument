import { type } from "@orpc/server";

import { type ChatId } from "../../../schemas/chat-id";
import { type StoreId } from "../../../schemas/store-id";
import { base } from "../../../rpc/base";
import { appUseInChats } from "../../chat/app-use";
import { chatPlaces } from "../../chat/chat-for-agent";
import { chatAskStatesOf } from "../../chat/chats";
import { liveChatsAtWork } from "../../chat/live-chats-at-work";
import { openAsks } from "../../chat/open-asks";
import { listProjects } from "../../chat/projects";
import {
  latestTurnReplies,
  latestTurnText,
} from "../../chat/notification-text";
import { ChatReads } from "../../chat-reads";
import { chatTitle } from "../../chat-info";
import { draftMessagesIn } from "../../drafts/send";
import { workDir } from "../../work-dir";

/**
 * The chat's open asks raised at or after `since`, oldest first: none where
 * its digest has no ask up since then, so a chat with none reads no more of
 * its records, and none where it can't be read, a removed chat among them.
 */
async function asksRaisedSince(chatId: ChatId, since: number) {
  try {
    const raised = (await chatAskStatesOf(chatId)).some(
      ({ ask, live }) => live && ask.askedAt.getTime() >= since,
    );
    return raised
      ? (await openAsks(chatId)).filter((ask) => ask.askedAt.getTime() >= since)
      : [];
  } catch {
    return [];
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

/** The chats, sessions, asks and drafts main reads, and the turns it starts. */
export const chats = {
  /** What the chats and their tasks used of the apps since `since` (`appUseInChats`). */
  appUse: base
    .input(type<{ since: number }>())
    .handler(({ input }) => appUseInChats(input.since)),
  /**
   * The chats at work, whole again each time that changes
   * (`liveChatsAtWork`).
   */
  atWork: base.handler(({ signal }) => liveChatsAtWork(signal)),
  /**
   * For each chat named, its open asks raised at or after `since`
   * (`asksRaisedSince`), in one call however many chats a batch of
   * changes moved.
   */
  asksRaisedSince: base
    .input(type<{ chatIds: ChatId[]; since: number }>())
    .handler(({ input: { chatIds, since } }) =>
      Promise.all(
        chatIds.map(async (chatId) => ({
          asks: await asksRaisedSince(chatId, since),
          chatId,
        })),
      ),
    ),
  /** Where the chat's folders and records are, for the text that hands it to another agent. */
  chatPlaces: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatPlaces(input.chatId)),
  chatTitle: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatTitle(input.chatId)),
  /** The messages in the chat that name the draft they came from, by draft id. */
  draftMessagesIn: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => draftMessagesIn(input.chatId)),
  /**
   * The text of the session's last turn's replies (`latestTurnReplies`), for
   * the links in them: only that turn's, where the whole transcript would
   * cross.
   */
  latestTurnReplies: base
    .input(type<{ chatId: ChatId; sessionId: StoreId.Session }>())
    .handler(async ({ input }) =>
      latestTurnReplies(await promptTranscript(input)),
    ),
  /**
   * What the session's last turn said, as a notification reads it
   * (`latestTurnText`): a line, where the whole transcript would cross.
   */
  latestTurnText: base
    .input(type<{ chatId: ChatId; sessionId: StoreId.Session }>())
    .handler(async ({ input }) =>
      latestTurnText(await promptTranscript(input)),
    ),
  /** Every project, each with its other folders on this computer (`listProjects`). */
  listProjects: base.handler(() => listProjects()),
  /** The cards the chat waits on the person for, oldest first. */
  openAsks: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => openAsks(input.chatId)),
  /** The chat's work folder on this computer (`workDir`). */
  workDir: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => workDir(input.chatId)),
};
