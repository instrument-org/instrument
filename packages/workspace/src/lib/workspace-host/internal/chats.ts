import { type } from "@orpc/server";

import { type ChatId } from "../../../schemas/chat-id";
import { type StoreId } from "../../../schemas/store-id";
import { base } from "../../../rpc/base";
import { chatPlaces } from "../../chat/chat-for-agent";
import { chatAskStatesOf } from "../../chat/chats";
import { openAsks } from "../../chat/open-asks";
import { listProjects } from "../../chat/projects";
import { latestTurnText } from "../../chat/notification-text";
import { ChatReads } from "../../chat-reads";
import { chatTitle } from "../../chat-info";
import { draftMessagesIn } from "../../drafts/send";
import { workDir } from "../../work-dir";

/** The chats, sessions, asks and drafts main reads, and the turns it starts. */
export const chats = {
  /** The asks in the chat's digest, each with whether it is still up. */
  chatAskStatesOf: base
    .input(type<{ chatId: ChatId }>())
    .handler(({ input }) => chatAskStatesOf(input.chatId)),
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
   * What the session's last turn said, as a notification reads it
   * (`latestTurnText`): a line, where the whole transcript would cross.
   */
  latestTurnText: base
    .input(type<{ chatId: ChatId; sessionId: StoreId.Session }>())
    .handler(async ({ input }) => {
      const transcript = await ChatReads.transcript({
        ...input,
        promptly: true,
      });
      if (transcript.isErr()) {
        throw transcript.error;
      }
      return latestTurnText(transcript.value);
    }),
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
