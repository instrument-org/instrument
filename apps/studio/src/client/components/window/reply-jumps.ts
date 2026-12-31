import { type StoreId } from "@instrument-org/workspace/client";

/** A file in a conversation: the message that has it, and its path as that message has it. */
export type FileInChat = { messageId: StoreId.Message; path: string };

/** The message cards a press was for: the reply that wrote them, and each one's place in it. */
export type CardsInChat = {
  cards: readonly { fence: number; partId: string }[];
  messageId: StoreId.Message;
};

/** Scrolls a chat's conversation to a file or a message card in it. */
type ReplyJump = (to: CardsInChat | FileInChat) => void;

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

/** Scrolls a tab's conversation to a file or a message card in it; nothing where the tab draws none. */
export function jumpToReply(tabId: string, to: CardsInChat | FileInChat) {
  conversations.get(tabId)?.(to);
}
