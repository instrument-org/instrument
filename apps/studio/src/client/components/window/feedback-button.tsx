import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { type ChatId } from "@instrument-org/workspace/client";

/**
 * Send feedback at the end of a chat's head, the one word button there: it
 * sends feedback about that chat. A group with no chat has none, and Send
 * Feedback is in the command menu.
 */
export function FeedbackButton({ chatId }: { chatId: ChatId }) {
  return (
    <button
      className="mr-1 flex h-7 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset hover:bg-foreground/5 hover:text-foreground"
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
