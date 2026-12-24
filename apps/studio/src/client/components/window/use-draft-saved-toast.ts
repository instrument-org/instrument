import { aboutDraft } from "@/client/components/toast-leads";
import { draftsAtom } from "@/client/drafts/store";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { toast } from "@/client/lib/toast";
import { isOnItsWay } from "@/shared/drafts";
import { type TabId, type TabsModel } from "@/shared/tabs";
import { closedTabsOf } from "@/shared/window/closed-entry";
import { draftOfTab } from "@/shared/window/tab-model";
import { useStore } from "jotai";

import { draftName } from "./chats";

/**
 * Says a draft was saved the first time the person closes a tab with one in
 * it, once for the workspace on every computer, with a way to bring the tab
 * back. A group still named for the draft made with it (`namedForDraft`, as
 * Getting started's are) says nothing: its words are not the person's.
 */
export function useDraftSavedToast({
  reopenClosed,
}: {
  reopenClosed: (id: TabId) => void;
}) {
  const store = useStore();
  const { dismiss, dismissals } = useDismissals();
  // Pressed after the window has changed under the toast.
  const steady = useSteadyCallbacks({ reopenClosed });
  return (closed: TabsModel["recentlyClosed"]) => {
    if (
      dismissals === undefined ||
      dismissals[dismissalKey.draftSaved] !== undefined
    ) {
      return;
    }
    const drafts = store.get(draftsAtom);
    for (const entry of closed) {
      const ids = closedTabsOf(entry).map(draftOfTab);
      const draft = drafts.find(
        (each) =>
          ids.includes(each.id) &&
          each.id !== entry.namedForDraft &&
          !isOnItsWay(each),
      );
      if (draft === undefined) {
        continue;
      }
      dismiss(dismissalKey.draftSaved);
      toast("Draft saved", {
        ...aboutDraft(draftName(draft) ?? "New chat"),
        action: {
          label: "Reopen",
          onClick: () => {
            steady.reopenClosed(entry.id);
          },
        },
        description: "Find it in Chats, under Drafts.",
      });
      return;
    }
  };
}
