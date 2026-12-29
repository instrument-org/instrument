import {
  chatsCameBack,
  chatsLeft,
  deletedChatsAtom,
} from "@/client/atoms/deleted-chats";
import { aboutChat } from "@/client/components/toast-leads";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { keepListening } from "@/client/lib/keep-listening";
import { wasPagePressed } from "@/client/lib/page-keyboard";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { freshTabId } from "@/shared/tab-actions";
import { emptyTabsModel, type TabsModel } from "@/shared/tabs-model";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import {
  sidebarPlaceOf,
  withGroupClosed,
  withoutTabs,
  withTabClosed,
} from "@/shared/window/closed-tabs";
import { closedTabsOf } from "@/shared/window/closed-entry";
import {
  agentCloseKeeps,
  chatShownIn,
  groupLayoutOf,
  isTabOfChat,
  pagesDrawnIn,
  pagesOfTab,
  sideIndexOf,
  tabsIn,
} from "@/shared/window/tab-model";
import { groupHref } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";
import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";

import { appTabsAtom } from "./app-tabs";
import { chatListOptions } from "./chat-list-query";
import { windowTabGroupsAtom } from "./open-groups";
import { type useOpenGroups, type useTabGroupActions } from "./tab-groups";
import { type useReopenClosed } from "./use-reopen-closed";
import {
  groupOnScreenAtom,
  type useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

/** Tabs that closed with chats deleted together, held to come back as they stood. */
interface Held {
  chats: Set<ChatId>;
  /** In the order they closed. */
  closed: {
    entry: TabsModel["recentlyClosed"][number];
    /** The tab group it was in. */
    group: string;
    /** Whether the keyboard was in it. */
    wasInFront: boolean;
    /** Whether it was up on its side. */
    wasUp: boolean;
  }[];
  /** The window's tab groups as they were listed before. */
  listed: readonly string[];
  /** Whether nothing was left in the sidebar, so the window opened a new tab group. */
  wasAll: boolean;
}

/**
 * Closes a deleted chat's tabs in this window, however it was deleted, and
 * brings them back in their places if the chat comes back: the chat's own,
 * its tasks', any on its work folder, and those its agent opened, which come
 * back only where the person had used them. Nothing goes on the closed list, and once the chat
 * is gone for good what is there of it goes too.
 *
 * It follows `deletedChatsAtom`, which Delete sets at the press, and hears of
 * chats deleted in another window or on another computer itself. One whose
 * tab was open here is said, since nothing in this window asked for it.
 */
export function useDeletedChatTabs({
  chatTitles,
  groupList,
  groups,
  reopenEntry,
  windowTabs,
}: {
  chatTitles: ReadonlyMap<ChatId, string>;
  groupList: ReturnType<typeof useOpenGroups>;
  groups: ReturnType<typeof useTabGroupActions>;
  reopenEntry: ReturnType<typeof useReopenClosed>["reopenEntry"];
  windowTabs: ReturnType<typeof useWindowTabs>;
}) {
  const store = useStore();
  const queryClient = useQueryClient();
  const held = useRef<Held[]>([]);
  // The tab group each one that closed whole came back as, since a group
  // comes back under a new id.
  const cameBackAs = useRef(new Map<string, string>());

  /** The chat a tab goes with, among `chats`. */
  const ownerOf = (tab: WindowTab, chats: ReadonlySet<ChatId>) =>
    [...chats].find((chat) => isTabOfChat(tab, chat) || chat === tab.openedBy);
  /** Whether a tab is worth bringing back: not one an agent opened that the person never used. */
  const isKept = (tab: WindowTab) =>
    chatShownIn(tab) !== undefined ||
    agentCloseKeeps([tab], (each) =>
      pagesOfTab(each, pagesDrawnIn(store.get(windowTabsAtom).tabs)).some(
        wasPagePressed,
      ),
    );

  const closeTabsOf = (chats: ReadonlySet<ChatId>): Held => {
    const list = groupList.open;
    const listed = store.get(windowTabGroupsAtom) ?? [];
    const onScreen = store.get(groupOnScreenAtom);
    const closed: Held["closed"] = [];
    const hold = (
      { recentlyClosed: [entry] }: TabsModel,
      was: Omit<Held["closed"][number], "entry">,
    ) => {
      if (entry) {
        closed.push({ entry, ...was });
      }
    };
    const goingWhole: string[] = [];
    for (const { group } of list) {
      const state = store.get(windowTabsAtom);
      const all = tabsIn(state, group);
      const going = all.filter((tab) => ownerOf(tab, chats) !== undefined);
      const place = {
        pathname: groupHref(group),
        sidebarPlace: sidebarPlaceOf(listed, group),
      };
      if (going.length === 0) {
        continue;
      }
      if (going.length === all.length) {
        const own = state.groups?.[group];
        hold(
          withGroupClosed(
            emptyTabsModel(),
            groupLayoutOf(state, group),
            going.filter(isKept),
            {
              id: freshTabId(),
              name: own?.name,
              namedByLink: own?.namedByLink,
              namedForDraft: own?.namedForDraft,
              ...(own?.pinned === true && { pinned: true }),
              project: list.find((each) => each.group === group)?.project,
              ...place,
            },
          ),
          { group, wasInFront: group === onScreen, wasUp: true },
        );
        goingWhole.push(group);
        continue;
      }
      for (const tab of going) {
        const layout = groupLayoutOf(store.get(windowTabsAtom), group);
        if (isKept(tab)) {
          const side = sideIndexOf(layout, tab.id) ?? 0;
          const wasUp = layout.sides[side]?.up === tab.id;
          hold(
            withTabClosed(emptyTabsModel(), layout, tab, {
              id: freshTabId(),
              ...place,
            }),
            {
              group,
              wasInFront:
                group === onScreen && wasUp && layout.focused === side,
              wasUp,
            },
          );
        }
        windowTabs.close(tab.id);
      }
    }
    // The window moves on to a group that stays, never through one that is
    // going too.
    for (const group of goingWhole.toSorted(
      (a, b) => Number(a === onScreen) - Number(b === onScreen),
    )) {
      groups.close(group, list);
    }
    return {
      chats: new Set(chats),
      closed,
      listed,
      wasAll: goingWhole.length === list.length,
    };
  };

  /**
   * Where a group goes back in the sidebar by how the groups were listed when
   * it closed: just below the nearest one above it that is there, else just
   * above the nearest one below. Chats deleted together come back one at a
   * time, in any order.
   */
  const placeAmong = (listed: readonly string[], group: string) => {
    const open = store.get(windowTabGroupsAtom) ?? [];
    const nowAs = (was: string) => {
      let as: string | undefined = was;
      while (as !== undefined && !open.includes(as)) {
        as = cameBackAs.current.get(as);
      }
      return as;
    };
    const at = listed.indexOf(group);
    const after = listed
      .slice(0, Math.max(0, at))
      .flatMap((each) => nowAs(each) ?? [])
      .at(-1);
    return after === undefined
      ? { before: listed.slice(at + 1).flatMap((each) => nowAs(each) ?? [])[0] }
      : { after };
  };

  /** Brings back what closed with these chats, the last to close first, as each found its place among those still open. */
  const bringBack = (chats: readonly ChatId[]) => {
    for (const each of held.current) {
      const back = new Set(chats.filter((chat) => each.chats.delete(chat)));
      if (back.size === 0) {
        continue;
      }
      const from = each.wasAll ? store.get(groupOnScreenAtom) : undefined;
      const closed = each.closed.splice(0);
      for (const was of closed.toReversed()) {
        const isStillGone = (tab: WindowTab) =>
          ownerOf(tab, back) === undefined;
        const entry = withoutTabs(was.entry, isStillGone);
        const rest = withoutTabs(was.entry, (tab) => !isStillGone(tab));
        if (rest) {
          each.closed.unshift({ ...was, entry: rest });
        }
        if (entry) {
          const made = reopenEntry(
            entry,
            was.wasInFront ? { from } : { behind: () => !was.wasUp },
          );
          if (made !== undefined) {
            cameBackAs.current.set(was.group, made);
            groups.place(made, placeAmong(each.listed, was.group));
          }
        }
      }
    }
    held.current = held.current.filter(({ chats: left }) => left.size > 0);
  };

  /** Takes what is left of chats gone for good off the window's closed list, a whole group's other tabs left there. */
  const forgetClosed = (chats: ReadonlySet<ChatId>) => {
    const forgotten = store
      .get(appTabsAtom)
      .recentlyClosed.filter((entry) => {
        const tabs = closedTabsOf(entry);
        return (
          tabs.length > 0 &&
          tabs.every((tab) => [...chats].some((chat) => isTabOfChat(tab, chat)))
        );
      })
      .map(({ id }) => id);
    if (forgotten.length > 0) {
      store.set(
        appTabsAtom,
        appTabCommand("closedChanged", { added: [], forgotten }),
      );
    }
  };

  const steady = useSteadyCallbacks({
    follow: (
      was: ReadonlyMap<ChatId, "gone" | "undoable">,
      now: ReadonlyMap<ChatId, "gone" | "undoable">,
    ) => {
      const left = new Set([...now.keys()].filter((chat) => !was.has(chat)));
      if (left.size > 0) {
        for (const id of left) {
          // Kept for as long as the chat exists, by a tab that is closing.
          queryClient.removeQueries({
            queryKey: rpcClient.workspace.chats.session.queryKey({
              input: { id },
            }),
          });
        }
        held.current.push(closeTabsOf(left));
      }
      const back = [...was.keys()].filter((chat) => !now.has(chat));
      if (back.length > 0) {
        bringBack(back);
      }
      const gone = new Set(
        [...now].flatMap(([chat, how]) =>
          how === "gone" && was.get(chat) !== "gone" ? [chat] : [],
        ),
      );
      if (gone.size > 0) {
        for (const each of held.current) {
          for (const chat of gone) {
            each.chats.delete(chat);
          }
        }
        held.current = held.current.filter(({ chats }) => chats.size > 0);
        forgetClosed(gone);
      }
    },
    heard: (
      step: { chat: ChatId } & (
        | { by: "elsewhere" | "here"; did: "deleted" }
        | { did: "back" | "removed" }
      ),
    ) => {
      switch (step.did) {
        case "back": {
          chatsCameBack([step.chat]);
          return;
        }
        case "deleted": {
          const title = chatTitles.get(step.chat);
          // The atom has every window's tabs.
          const listed = store.get(windowTabGroupsAtom) ?? [];
          const isOpen = store
            .get(windowTabsAtom)
            .tabs.some(
              (tab) =>
                chatShownIn(tab) === step.chat &&
                tab.group !== undefined &&
                listed.includes(tab.group),
            );
          chatsLeft([step.chat]);
          if (isOpen) {
            toast("The chat was deleted", aboutChat(title));
          }
          return;
        }
        case "removed": {
          chatsLeft([step.chat], "gone");
          return;
        }
      }
    },
  });

  useEffect(() => {
    let was = store.get(deletedChatsAtom);
    return store.sub(deletedChatsAtom, () => {
      const now = store.get(deletedChatsAtom);
      const before = was;
      was = now;
      steady.follow(before, now);
    });
  }, [steady, store]);
  useEffect(() => {
    const controller = new AbortController();
    void keepListening({
      onEach: steady.heard,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace.chats.live.deletions.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, [steady]);
  // One an older build took to the Trash and put back is only listed again.
  const deleted = useAtomValue(deletedChatsAtom);
  const listedAgain = useQuery({
    ...chatListOptions(),
    select: (chats) =>
      chats
        .flatMap(({ id }) => (deleted.get(id) === "gone" ? [id] : []))
        .join(),
  }).data;
  useEffect(() => {
    if (listedAgain) {
      chatsCameBack(
        [...store.get(deletedChatsAtom).keys()].filter((chat) =>
          listedAgain.split(",").includes(chat),
        ),
      );
    }
  }, [listedAgain, store]);
}
