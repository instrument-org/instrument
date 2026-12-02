import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useStore } from "jotai";
import { chatOfTab, groupLayoutOf } from "./tab-model";
import { windowTabsAtom } from "./window-tabs";

/** A beta build's version, `2.1.0-beta.15`. */
const BETA_VERSION = /-beta\.\d+$/;

/**
 * Send feedback in the window's top-right corner, on beta builds only, so a
 * stable build drops it. It sends feedback about the group's chat: the one
 * up on the side with the keyboard, else the one up on the other side.
 */
export function FeedbackButton({ group }: { group: string }) {
  const store = useStore();
  const { data: appVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  if (!appVersion || !BETA_VERSION.test(appVersion.version)) {
    return null;
  }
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
