import { type FileGroup } from "@/shared/tab-groups-file";
import { showProjectInFiles } from "@/client/lib/show-in-files";
import {
  newChatBoxesAtom,
  newChatWordsKey,
} from "@/client/drafts/new-chat-box";
import { hasWaitingWords } from "@/client/drafts/settle-words";
import { holdsSomething } from "@/shared/drafts";
import { createDraftAtom, draftsAtom } from "@/client/drafts/store";
import { type AppPlace } from "@/shared/window/screen-rules";
import { focusChatComposer } from "@/client/lib/keyboard-home";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { useStore } from "jotai";
import { type ComponentProps } from "react";
import { ulid } from "ulid";
import { type placeOfHref } from "./app-tabs";
import { type useAppTabs } from "./use-app-tabs";
import {
  chatOfTab,
  draftOfTab,
  blankProjectPageGroup,
  isNewChatTab,
} from "@/shared/window/tab-model";
import { type WindowShell as Shell } from "./shell-context";
import { GroupSidebar } from "./group-sidebar";
import { type useGroupTabMoves } from "./tab-drag";
import { type useOpenGroups, type useTabGroupActions } from "./tab-groups";
import { windowTabGroupsAtom } from "./open-groups";
import { newChatHref } from "@/shared/window/window-href";
import { type useWindowTabs, newScreenId, windowTabsAtom } from "./window-tabs";
import { windowTabsOfFileGroup } from "./other-computers";
import { type useWindowCloses } from "./use-window-closes";
import { type useReopenClosed } from "./use-reopen-closed";
import { lightTab } from "./use-app-window-commands";
import { type NewProject } from "./new-project-dialog";

type Closes = ReturnType<typeof useWindowCloses>;
type Reopens = ReturnType<typeof useReopenClosed>;

export function useShellWays({
  appTabs,
  askToCloseGroups,
  askToCloseSide,
  askToCloseTab,
  defaultModelChoice,
  defaultModelURI,
  discardDraft,
  givesWay,
  groups,
  place,
  reopenClosed,
  reopenTab,
  sentStored,
  setChatProject,
  setDefaultModelChoice,
  setDefaultModelURI,
  setNewProject,
  showGroup,
  startChat,
  windowTabs,
}: {
  appTabs: ReturnType<typeof useAppTabs>;
  askToCloseGroups: Closes["askToCloseGroups"];
  askToCloseSide: Closes["askToCloseSide"];
  askToCloseTab: Closes["askToCloseTab"];
  defaultModelChoice: Shell["defaultModelChoice"];
  defaultModelURI: Shell["defaultModelURI"];
  discardDraft: Shell["discardDraft"];
  givesWay: Reopens["givesWay"];
  groups: ReturnType<typeof useTabGroupActions>;
  place: ReturnType<typeof placeOfHref>;
  reopenClosed: Reopens["reopenClosed"];
  reopenTab: Reopens["reopenTab"];
  sentStored: Shell["sentStored"];
  setChatProject: Shell["setChatProject"];
  setDefaultModelChoice: Shell["setDefaultModelChoice"];
  setDefaultModelURI: Shell["setDefaultModelURI"];
  setNewProject: (newProject: NewProject) => void;
  showGroup: Reopens["showGroup"];
  startChat: Shell["startChat"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  /**
   * A copy of another computer's open tab group as a new group here, up at
   * once: its tabs open as new tabs at the addresses they stood at there, in
   * the group's project, with its name. Unpinned, since it is picked up for
   * now rather than kept.
   */
  const openTabGroupCopy = (file: FileGroup) => {
    groups.make({
      fill: (group) => {
        const copy = windowTabsOfFileGroup(file, {
          group,
          newId: newScreenId,
          now: Date.now(),
        });
        windowTabs.restoreGroup(group, copy.tabs, copy.ups);
        if (file.name !== undefined) {
          windowTabs.setGroupOwn(group, { name: file.name });
        }
      },
      project: file.project ?? null,
    });
  };
  /**
   * The tab up to one of the places, from their chords, the command menu or
   * a place's mark in the address row. Chat is the chat of the tab group up:
   * its column opens when it was put away, and its composer takes the
   * keyboard. The place the tab is already in takes it back to its root (the
   * home folder, the browser's start, the apps). A place asked for in a tab
   * of its own waits behind, the way a bookmark middle-clicked in a browser
   * does.
   */
  const choosePlace = (
    next: AppPlace,
    { newTab = false, newWindow = false } = {},
  ) => {
    if (newWindow) {
      appTabs.goToPlace(next, { newWindow });
      return;
    }
    // The chat is the group's first chat's tab, or its first new chat's.
    if (next === "chat") {
      const group = groups.groupUp();
      const tab =
        group === undefined
          ? undefined
          : windowTabs
              .layoutOf(group)
              .sides.flatMap((side) => side.tabs)
              .find(
                (each) => chatOfTab(each) !== undefined || isNewChatTab(each),
              );
      if (tab) {
        windowTabs.arriveAt(tab.id);
        focusChatComposer();
      }
      return;
    }
    if (next === place && !newTab) {
      appTabs.goToPlace(next, { root: true });
      return;
    }
    appTabs.goToPlace(next, { behind: newTab, newTab });
  };
  /**
   * Brings up the tab already writing a draft, lit, in this window or in
   * another that comes forward, so one draft is never in two composers; with
   * none, `here` puts it up, by default in the tab up.
   */
  const revealDraft = (id: string, here?: () => void) => {
    const tab = groups.revealDraft(id);
    if (tab === undefined) {
      if (here === undefined) {
        appTabs.navigate(newChatHref(id));
      } else {
        here();
      }
    } else if (store.get(windowTabGroupsAtom)?.includes(tab.group ?? "")) {
      lightTab(tab);
    }
  };
  const startChatWith: Shell["startChatWith"] = (words, { from } = {}) => {
    const now = Date.now();
    const id = ulid();
    store.set(createDraftAtom, { createdAt: now, id, updatedAt: now, words });
    const leaving = givesWay(from) ? from : undefined;
    const group = groups.make({
      href: newChatHref(id),
      project: null,
      ...(leaving === undefined
        ? {}
        : { place: { after: leaving }, replace: true }),
    });
    if (leaving !== undefined) {
      groups.closeAll([leaving], group);
    }
    const tab = store
      .get(windowTabsAtom)
      .tabs.find((each) => each.group === group);
    if (tab !== undefined && defaultModelURI !== undefined) {
      startChat(
        id,
        {
          modelChoice: defaultModelChoice,
          modelURI: defaultModelURI,
          prompt: words,
        },
        tab.id,
      );
    }
  };
  const shellWays = useSteadyCallbacks<
    Pick<
      Shell,
      | "closeGroup"
      | "closeSide"
      | "discardDraft"
      | "goToPlace"
      | "newGroup"
      | "newProject"
      | "newTab"
      | "onNewChatProject"
      | "onNewDraftProject"
      | "onNewProject"
      | "openProject"
      | "openTabGroupCopy"
      | "openProjectInFiles"
      | "reopenClosed"
      | "reopenTab"
      | "requestClose"
      | "sentStored"
      | "setChatProject"
      | "setDefaultModelChoice"
      | "setDefaultModelURI"
      | "showDraft"
      | "showGroup"
      | "startChat"
      | "startChatWith"
    >
  >({
    closeGroup: (group) => {
      askToCloseGroups([group]);
    },
    closeSide: askToCloseSide,
    discardDraft,
    goToPlace: choosePlace,
    newGroup: () => {
      groups.openNew();
    },
    newProject: () => {
      setNewProject({ pins: true });
    },
    newTab: () => {
      groups.newTab();
    },
    onNewChatProject: ({ draftId, tabId }, name) => {
      setNewProject({
        newChatTabId: tabId,
        ...(draftId === undefined ? {} : { draftId }),
        ...(name ? { name } : {}),
      });
    },
    onNewDraftProject: (draftId, name) => {
      setNewProject({ draftId, ...(name ? { name } : {}) });
    },
    onNewProject: (chatId, name) => {
      setNewProject({ chatId, ...(name ? { name } : {}) });
    },
    // A group that is only the project's page, untouched, comes up; else the
    // page opens as a new group in the project's well. A project page among
    // a group's chats, as a new tab there opens, is that group's work.
    openProject: (projectId, { from } = {}) => {
      const boxes = store.get(newChatBoxesAtom);
      const open = blankProjectPageGroup(
        store.get(windowTabsAtom),
        projectId,
        (tab) => {
          if (hasWaitingWords(newChatWordsKey(tab.id))) {
            return true;
          }
          const id = draftOfTab(tab) ?? boxes[tab.id]?.draftId;
          const draft = store.get(draftsAtom).find((each) => each.id === id);
          return draft !== undefined && holdsSomething(draft);
        },
      );
      if (open === undefined) {
        groups.openNew(projectId, {
          leaving: givesWay(from) ? from : undefined,
        });
        return;
      }
      showGroup(open, from === undefined ? {} : { from });
    },
    openTabGroupCopy,
    openProjectInFiles: (project) => {
      void showProjectInFiles(project);
    },
    reopenClosed,
    reopenTab,
    requestClose: askToCloseTab,
    sentStored,
    setChatProject,
    setDefaultModelChoice,
    setDefaultModelURI,
    showDraft: (id, here) => {
      revealDraft(id, here);
    },
    showGroup,
    startChat,
    startChatWith,
  });
  return shellWays;
}

export function useSidebarWays({
  askToCloseGroups,
  groupList,
  groups,
  moves,
  setNewProject,
}: {
  askToCloseGroups: Closes["askToCloseGroups"];
  groupList: ReturnType<typeof useOpenGroups>;
  groups: ReturnType<typeof useTabGroupActions>;
  moves: ReturnType<typeof useGroupTabMoves>;
  setNewProject: (newProject: NewProject) => void;
}) {
  const sidebarWays = useSteadyCallbacks<
    Pick<
      ComponentProps<typeof GroupSidebar>,
      | "onClose"
      | "onCloseAll"
      | "onDuplicate"
      | "onMoveToWindow"
      | "onNew"
      | "onNewProject"
      | "onPin"
      | "onPlace"
      | "onShow"
    >
  >({
    onClose: (group) => {
      askToCloseGroups([group]);
    },
    onCloseAll: askToCloseGroups,
    onDuplicate: (entry) => {
      groups.duplicate(entry);
    },
    onMoveToWindow: (group, windowId) => {
      moves.groupToWindow(group, windowId);
    },
    onNew: (project) => {
      groups.openNew(project);
    },
    onNewProject: () => {
      setNewProject({ pins: true });
    },
    onPin: (group, pinned) => {
      groups.pin(group, pinned);
    },
    onPlace: (group, at) => {
      groups.place(group, at);
    },
    onShow: (group, { newWindow }) => {
      if (newWindow) {
        groups.moveToNewWindow(group, groupList.open);
      } else {
        groups.show(group);
      }
    },
  });
  return sidebarWays;
}
