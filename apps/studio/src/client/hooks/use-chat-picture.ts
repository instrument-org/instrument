import { useBringBackIntoView } from "@/client/components/ui/message-scroller";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  registerChatPicture,
  useIsChatPictureShown,
} from "@/client/lib/chat-pictures";
import { type ChatId } from "@instrument-org/workspace/client";

/**
 * One of the pictures a tab beside the chat steps through, while what opens
 * it (the element given `ref`) is drawn in the chat's pane, and whether that
 * tab shows it. Outside a chat's pane, or with no path yet, it is neither.
 */
export function useChatPicture({
  chatId,
  hostPath,
}: {
  chatId: ChatId | undefined;
  hostPath: string | undefined;
}) {
  const isInGroup = useGroupTab() !== null;
  const bringBackIntoView = useBringBackIntoView();
  const chat = isInGroup ? chatId : undefined;
  const isShownBeside = useIsChatPictureShown(chat, hostPath);
  return {
    isShownBeside,
    ref: (element: HTMLElement | null) =>
      chat === undefined || hostPath === undefined || !element
        ? undefined
        : registerChatPicture({
            bringBackIntoView,
            chatId: chat,
            element,
            hostPath,
          }),
  };
}
