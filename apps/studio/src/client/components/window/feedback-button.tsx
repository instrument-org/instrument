import { openReportDialog } from "@/client/atoms/report-dialog";
import { TOOLBAR_OUTLINED_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { feedbackReport } from "@/client/lib/problem-reports";
import { cn } from "@/client/lib/utils";
import { chatOfTab, selectedTabIn } from "@/shared/window/tab-model";
import { useStore } from "jotai";

import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/**
 * Feedback at the sidebar's foot, the one word button there: opens Send
 * feedback, about the chat in front when there is one. A foot with no room for
 * it beside the person's name leaves it out (`SidebarFoot`).
 */
export function FeedbackButton() {
  const store = useStore();
  return (
    <button
      className={cn(TOOLBAR_OUTLINED_BUTTON_CLASSNAME, "mr-1 cursor-default")}
      data-foot-feedback
      onClick={() => {
        const tab = selectedTabIn(
          store.get(windowTabsAtom),
          store.get(groupOnScreenAtom),
        );
        const chatId = tab && chatOfTab(tab);
        openReportDialog(
          feedbackReport({
            ...(chatId && { chatId }),
            surface: "sidebar",
            tag: undefined,
          }),
        );
      }}
      type="button"
    >
      Feedback
    </button>
  );
}
