import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { useStore } from "jotai";
import { chatOfTab, groupLayoutOf } from "./tab-model";
import { windowTabsAtom } from "./window-tabs";

/**
 * Send feedback in the window's top-right corner. It sends feedback about
 * the group's chat: the one up on the side with the keyboard, else the one
 * up on the other side.
 */
export function FeedbackButton({ group }: { group: string }) {
  const store = useStore();
  return (
    <button
      className="mr-1 flex h-7 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset hover:bg-foreground/5 hover:text-foreground"
      onClick={() => {
        const state = store.get(windowTabsAtom);
        const layout = groupLayoutOf(state, group);
        const sides = [
          layout.sides[layout.focused],
          ...layout.sides.filter((_, index) => index !== layout.focused),
        ];
        const chatId = sides
          .map((side) => state.tabs.find((tab) => tab.id === side?.up))
          .map((tab) => tab && chatOfTab(tab))
          .find((id) => id !== undefined);
        openReportDialog(
          feedbackReport({
            ...(chatId && { chatId }),
            surface: "window-corner",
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
