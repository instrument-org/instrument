import {
  type SessionMessageDataPart,
  type StoreId,
} from "@instrument-org/workspace/client";

/** A file in a conversation: the message that has it, and its path as that message has it. */
type FileInChat = { messageId: StoreId.Message; path: string };

/** The message cards a press was for: the reply that wrote them, and each one's place in it. */
type CardsInChat = {
  cards: readonly { fence: number; partId: string }[];
  messageId: StoreId.Message;
};

/** A list in a reply that the person answered. */
type ListInChat = Pick<SessionMessageDataPart.ListAnswerDataPart, "list">;

/** What a conversation can be scrolled to. */
export type InChat = CardsInChat | FileInChat | ListInChat;

type ReplyJump = (to: InChat) => void;

/** The conversations on screen that can be scrolled to a reply, each by the tab it is drawn in. */
const conversations = new Map<string, ReplyJump>();

/** Lists a tab's conversation while it is drawn; the function returned takes it off. */
export function listReplyJump(tabId: string, jump: ReplyJump): () => void {
  conversations.set(tabId, jump);
  return () => {
    if (conversations.get(tabId) === jump) {
      conversations.delete(tabId);
    }
  };
}

/** Scrolls a tab's conversation to a file, a message card or a list in it; nothing where the tab draws none. */
export function jumpToReply(tabId: string, to: InChat) {
  conversations.get(tabId)?.(to);
}
