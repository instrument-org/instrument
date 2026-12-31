import {
  promptDraftRefAtom,
  startMessageInPromptAtom,
} from "@/client/atoms/prompt-value";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { useStore } from "jotai";
import { type useAppTabs } from "./use-app-tabs";
import { sideAcrossFromChatUp } from "@/shared/window/beside-chat";
import { type WindowContextValue as Screens } from "./context";
import { composerBeside, useStagedAskActions } from "./staged-asks";
import { type useDrafts } from "./use-drafts";
import { type useOpeners } from "./use-openers";
import { type useTabGroupActions } from "./tab-groups";
import { besideOf, sideOf } from "@/shared/window/tab-model";
import { newChatHref } from "@/shared/window/window-href";
import { type useWindowTabs, windowTabsAtom } from "./window-tabs";

type Openers = ReturnType<typeof useOpeners>;

export function useScreenWays({
  appTabs,
  draftWith,
  groups,
  openAll,
  openNamedPath,
  openPage,
  openScreen,
  openTabs,
  windowTabs,
}: {
  appTabs: ReturnType<typeof useAppTabs>;
  draftWith: ReturnType<typeof useDrafts>["draftWith"];
  groups: ReturnType<typeof useTabGroupActions>;
  openAll: Openers["openAll"];
  openNamedPath: Openers["openNamedPath"];
  openPage: Openers["openPage"];
  openScreen: Openers["openScreen"];
  openTabs: Openers["openTabs"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  const { moveTo: moveAsks } = useStagedAskActions();
  /**
   * Where a draft a button asked for comes up: beside the group's tab it was
   * asked from (`from`), as a click in a chat opens what it names; from no
   * tab, or one no group has, in the tab up.
   */
  const showDraftFrom = (from: string | undefined) =>
    from === undefined
      ? undefined
      : (id: string) => {
          const shown = windowTabs.openScreenBeside(newChatHref(id), {
            chatTab: from,
            gesture: "click",
          });
          if (shown === undefined) {
            appTabs.navigate(newChatHref(id));
          }
        };
  // Every screen in every group reads the window's ways in, through its
  // context and the shell's. Each closes over the tabs as they are, which
  // change with every switch, so each is one function for as long as the
  // window is open, calling the latest, and the groups not up keep what they
  // drew.
  const ways = useSteadyCallbacks<
    Pick<
      Screens,
      | "ask"
      | "moveAsksToDraft"
      | "openAll"
      | "openPage"
      | "openPath"
      | "openScreen"
      | "openTabs"
      | "showTab"
    >
  >({
    // No session: a line a button hands over at the top level goes into a
    // box rather than a chat, so the person reads what is about to be
    // asked, adds to it, and sends it themselves. Beside a chat or a new
    // chat, it goes on the end of that box, which takes the caret; else a
    // draft opens with the line in it.
    ask: (prompt, { from, isTyped = false } = {}) => {
      const tabs = store.get(windowTabsAtom);
      const beside = from === undefined ? undefined : besideOf(tabs, from);
      const box = from === undefined ? undefined : composerBeside(tabs, from);
      if (beside?.group === undefined || box === undefined) {
        draftWith(prompt, { isTyped, show: showDraftFrom(from) });
        return;
      }
      // A caret put in a side without the keyboard is sent back to the side
      // that has it, so the box's side takes the keyboard too.
      windowTabs.focusSide(beside.group, sideOf(beside));
      store.get(promptDraftRefAtom(box))?.moveCaretToEnd();
      store.set(startMessageInPromptAtom, { key: box, start: prompt });
    },
    // With no chat beside the file, a new draft takes what was marked.
    moveAsksToDraft: (askIds, { from } = {}) => {
      moveAsks(askIds, {
        draftId: draftWith("", { show: showDraftFrom(from) }),
      });
    },
    openAll,
    openPage,
    openPath: openNamedPath,
    openScreen,
    openTabs,
    showTab: (id) => {
      const tab = windowTabs.allTabs.find((entry) => entry.id === id);
      if (tab === undefined) {
        return false;
      }
      if (tab.group !== undefined) {
        groups.show(tab.group);
        const side = sideAcrossFromChatUp(
          windowTabs.layoutOf(tab.group),
          tab.id,
        );
        if (side !== undefined) {
          groups.moveTabs([tab.id], tab.group, { side });
        }
      }
      windowTabs.arriveAt(tab.id);
      return true;
    },
  });
  return ways;
}
