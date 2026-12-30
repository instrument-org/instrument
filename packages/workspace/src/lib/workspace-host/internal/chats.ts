import { type } from "@orpc/server";
import { unique } from "radashi";

import { type ChatId } from "../../../schemas/chat-id";
import { base } from "../../../rpc/base";
import { appUseInChats } from "../../chat/app-use";
import { chatPlaces } from "../../chat/chat-places";
import { chatAskStatesOf } from "../../chat/chats";
import { openAsks } from "../../chat/open-asks";
import { listProjects } from "../../chat/projects";
import { replyQuestion } from "../../chat/reply-check";
import { chatTitle } from "../../chat-info";
import { deletedChatsStopped } from "../../delete-chat";
import { draftMessagesIn } from "../../drafts/send";
import { draftsUnderWayIn } from "../../drafts/under-way";
import { sessionOfChat } from "../../record-folders";
import { workDir } from "../../work-dir";
import { type Workspace } from "../../workspace";

/**
 * The chat's open asks raised at or after `since`, oldest first: none where
 * its digest has no ask up since then, so a chat with none reads no more of
 * its records, and none where it can't be read, a removed chat among them.
 */
async function asksRaisedSince(
  workspace: Workspace,
  chatId: ChatId,
  since: number,
) {
  try {
    const raised = (await chatAskStatesOf(workspace, chatId)).some(
      ({ ask, live }) => live && ask.askedAt.getTime() >= since,
    );
    return raised
      ? (await openAsks(chatId)).filter((ask) => ask.askedAt.getTime() >= since)
      : [];
  } catch {
    return [];
  }
}

/** The chats, sessions, asks and drafts main reads, and the turns it starts. */
export const chats = {
  /** What the chats and their tasks used of the apps since `since` (`appUseInChats`). */
  appUse: base
    .input(type<{ since: number }>())
    .handler(({ context, input }) =>
      appUseInChats(context.services.workspace, input.since),
    ),
  /**
   * For each chat named, its open asks raised at or after `since`
   * (`asksRaisedSince`), in one call however many chats a batch of
   * changes moved.
   */
  asksRaisedSince: base
    .input(type<{ chatIds: ChatId[]; since: number }>())
    .handler(({ context, input: { chatIds, since } }) =>
      Promise.all(
        chatIds.map(async (chatId) => ({
          asks: context.hasStarted
            ? await asksRaisedSince(context.services.workspace, chatId, since)
            : [],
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
  /** Answers once the work of every chat deleted so far has stopped (`deletedChatsStopped`). */
  deletedChatsStopped: base.handler(() => deletedChatsStopped()),
  /**
   * The messages in the chat that name the draft they came from, by draft
   * id, and the drafts with a send under way into it (`sendingDraft`), whose
   * messages may not be written yet or whose turns are not over.
   */
  draftMessagesIn: base
    .input(type<{ chatId: ChatId }>())
    .handler(async ({ input: { chatId } }) => {
      // Both sides of the read: a send that begins or ends during it is
      // under way.
      const before = draftsUnderWayIn(chatId);
      const messages = await draftMessagesIn(chatId);
      return {
        messages,
        underWay: unique([...before, ...draftsUnderWayIn(chatId)]),
      };
    }),
  /** Every project, each with its other folders on this computer (`listProjects`). */
  listProjects: base.handler(() => listProjects()),
  /** The cards the chat waits on the person for, oldest first. */
  openAsks: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => openAsks(input.chatId)),
  /**
   * What the reply the chat came to rest on waits on the person for in its
   * own words, once its check has answered (`replyQuestion`).
   */
  replyQuestion: base
    .input(type<{ chatId: ChatId }>())
    .handler(async ({ context, input: { chatId } }) => {
      const sessionId = sessionOfChat(chatId);
      const { models, tabHost } = context.services;
      return sessionId === undefined
        ? undefined
        : replyQuestion({ id: chatId, models, sessionId, tabHost });
    }),
  /** The chat's work folder on this computer (`workDir`). */
  workDir: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => workDir(input.chatId)),
};
