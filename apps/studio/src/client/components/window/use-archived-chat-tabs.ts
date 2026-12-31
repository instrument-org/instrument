import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import { closedTabsOf } from "@/shared/window/closed-entry";
import {
  chatOfTab,
  groupLayoutOf,
  sideIndexOf,
} from "@/shared/window/tab-model";
import { type ChatId } from "@instrument-org/workspace/client";
import { useStore } from "jotai";
import { useLayoutEffect } from "react";

import { appTabsAtom, recentlyClosedAtom } from "./app-tabs";
import { windowTabGroupsAtom } from "./open-groups";
import { type useReopenClosed } from "./use-reopen-closed";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/** This window's own, while it is up. */
let noteTabs: ((chat: ChatId) => () => void) | undefined;

/**
 * Called as a chat is archived, ahead of its tabs closing. What this returns
 * is for Archive's Undo, and brings back those that closed; with none closed
 * it does nothing.
 */
export function noteArchivedChatTabs(chat: ChatId): () => void {
  return noteTabs?.(chat) ?? (() => undefined);
}

/**
 * Has this window bring back the tabs that closed with an archived chat
 * (`useCloseArchivedChat`, and the menus of its own tab), each in its place,
 * with its tab group where that closed too. One comes to the front only where
 * it was in front, as a deleted chat's does (`useDeletedChatTabs`).
 */
export function useArchivedChatTabs({
  reopenEntry,
}: {
  reopenEntry: ReturnType<typeof useReopenClosed>["reopenEntry"];
}) {
  const store = useStore();
  // Pressed after the window has changed under the toast.
  const steady = useSteadyCallbacks({ reopenEntry });
  useLayoutEffect(() => {
    const note = (chat: ChatId) => {
      const before = store.get(windowTabsAtom);
      const wasOnScreen = store.get(groupOnScreenAtom);
      const wasListed = store.get(windowTabGroupsAtom) ?? [];
      const wasClosed = new Set(
        store.get(recentlyClosedAtom).map(({ id }) => id),
      );
      return () => {
        const chatTabIn = (entry: Parameters<typeof closedTabsOf>[0]) =>
          closedTabsOf(entry).find((tab) => chatOfTab(tab) === chat);
        // The last to close first, so each finds its place.
        for (const entry of store.get(recentlyClosedAtom)) {
          const tab = wasClosed.has(entry.id) ? undefined : chatTabIn(entry);
          if (!tab) {
            continue;
          }
          const layout = groupLayoutOf(before, tab.group);
          const side = sideIndexOf(layout, tab.id) ?? 0;
          const wasUp = layout.sides[side]?.up === tab.id;
          const wasInFront =
            tab.group === wasOnScreen && wasUp && layout.focused === side;
          // The new tab group the window opened as its last one closed gives
          // way to the one that comes back, and one the person had open stays.
          const listed = store.get(windowTabGroupsAtom) ?? [];
          const isStandIn =
            listed.length === 1 &&
            listed.every((group) => !wasListed.includes(group));
          store.set(
            appTabsAtom,
            appTabCommand("closedChanged", {
              added: [],
              forgotten: [entry.id],
            }),
          );
          steady.reopenEntry(
            entry,
            wasInFront
              ? { from: isStandIn ? store.get(groupOnScreenAtom) : undefined }
              : { behind: () => !wasUp },
          );
        }
      };
    };
    noteTabs = note;
    return () => {
      if (noteTabs === note) {
        noteTabs = undefined;
      }
    };
  }, [steady, store]);
}
