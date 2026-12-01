import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type Chat } from "@/client/components/window/chats";

/**
 * The chat at work whose Delete waits on "Stop and delete the chat?" (`null`
 * when none). `<DeleteChatModal />` at the window root reads it;
 * `useDeleteChat` opens it.
 */
export const deleteChatModalAtom = studioModalAtom<{
  chat: Chat;
  onDeleted?: () => void;
}>();
