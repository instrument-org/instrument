import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type Chat } from "@/client/components/window/chats";

/**
 * The chat whose Delete asks first (`null` when none): it is at work, or its
 * work folder, given here, has a file the person was handed that is nowhere
 * else. `<DeleteChatModal />` at the window root reads it;
 * `useDeleteChat` opens it.
 */
export const deleteChatModalAtom = studioModalAtom<{
  chat: Chat;
  isAtWork: boolean;
  workFolder?: string | undefined;
}>();
