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
import { Button } from "@/client/components/ui/button";
import {
  deleteChat,
  WORKING_FILES_GO,
} from "@/client/components/window/delete-chat";
import { showInFolder } from "@/client/lib/show-in-files";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";

/**
 * Asks before deleting a chat at work, since the delete stops its turn and
 * whatever it left running, which Undo does not bring back, and before
 * deleting one whose work folder has a file handed to the person that is
 * nowhere else, which it can show them.
 */
export function DeleteChatModal() {
  const [asking, setAsking] = useAtom(deleteChatModalAtom);
  const queryClient = useQueryClient();
  if (!asking) {
    return null;
  }
  const { chat, isAtWork, workFolder } = asking;
  const named = chat.title.trim() === "" ? "this chat" : `“${chat.title}”`;
  const words =
    workFolder === undefined
      ? {
          button: "Stop and Delete",
          line: `Deleting ${named} stops what it’s working on.`,
          title: "Stop and delete the chat?",
        }
      : isAtWork
        ? {
            button: "Stop and Delete Chat",
            line: `It’s still working. ${WORKING_FILES_GO.one}`,
            title: `Stop and delete ${named}?`,
          }
        : {
            button: "Delete Chat",
            line: WORKING_FILES_GO.one,
            title: `Delete ${named}?`,
          };
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          setAsking(null);
        }
      }}
      open
    >
      {/* Three buttons in a row need more than a dialog's usual width. */}
      <AlertDialogContent
        maxWidth={workFolder && isAtWork ? "36rem" : undefined}
      >
        <AlertDialogHeader lead={<GlyphLead icon={ChatCircleIcon} />}>
          <AlertDialogTitle>{words.title}</AlertDialogTitle>
          <AlertDialogDescription>{words.line}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {workFolder !== undefined && (
            <Button
              className="sm:mr-auto"
              onClick={() => {
                setAsking(null);
                void showInFolder(workFolder, { kind: "folder" });
              }}
              variant="outline"
            >
              Show Working Files
            </Button>
          )}
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setAsking(null);
              void deleteChat(queryClient, chat);
            }}
            variant="destructive"
          >
            {words.button}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
