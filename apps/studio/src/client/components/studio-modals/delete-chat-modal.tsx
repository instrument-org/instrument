import { deleteChatModalAtom } from "@/client/atoms/delete-chat-modal";
import { GlyphLead } from "@/client/components/toast-leads";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { deleteChat } from "@/client/components/window/delete-chat";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";

/**
 * Asks before deleting a chat at work, since the delete stops its turn and
 * whatever it left running, which Undo does not bring back.
 */
export function DeleteChatModal() {
  const [asking, setAsking] = useAtom(deleteChatModalAtom);
  const queryClient = useQueryClient();
  if (!asking) {
    return null;
  }
  const { chat } = asking;
  const named = chat.title.trim() === "" ? "this chat" : `“${chat.title}”`;
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          setAsking(null);
        }
      }}
      open
    >
      <AlertDialogContent>
        <AlertDialogHeader lead={<GlyphLead icon={ChatCircleIcon} />}>
          <AlertDialogTitle>{`Stop and delete ${named}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            It’s still working. Undo restores the chat, but the work won’t start
            again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setAsking(null);
              void deleteChat(queryClient, chat);
            }}
            variant="destructive"
          >
            Stop and Delete Chat
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
