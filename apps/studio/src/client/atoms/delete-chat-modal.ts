import { studioModalAtom } from "@/client/atoms/studio-modal";
import { type Chat } from "@/client/components/window/chats";

/**
 * The chat whose Delete asks first, since it is at work (`null` when none).
 * `<DeleteChatModal />` at the window root reads it; `useDeleteChat` opens it.
 */
export const deleteChatModalAtom = studioModalAtom<{ chat: Chat }>();
