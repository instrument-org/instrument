import { TOOLBAR_OUTLINED_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { cn } from "@/client/lib/utils";
import { type ChatId } from "@instrument-org/workspace/client";

/**
 * Send feedback at the end of a chat's head, the one word button there: it
 * sends feedback about that chat. A group with no chat has none, and Send
 * Feedback is in the command menu.
 */
export function FeedbackButton({ chatId }: { chatId: ChatId }) {
  return (
    <button
      className={cn(TOOLBAR_OUTLINED_BUTTON_CLASSNAME, "mr-1")}
      onClick={() => {
        openReportDialog(
          feedbackReport({ chatId, surface: "chat-head", tag: undefined }),
        );
      }}
      type="button"
    >
      Feedback
    </button>
  );
}
