import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { rpcClient } from "@/client/rpc/client";
import {
  type ClosedMenuEntry,
  MENU_ACTIONS,
  type MenuActionId,
  type OfferedMenuAction,
} from "@/shared/menu-actions";
import { safe } from "@orpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import { useEffect, useEffectEvent } from "react";

import { copying, writePath } from "./chat-copy-menu";
import { setMenuActionRuns } from "./menu-action-runs";
import { chatListOptions } from "./chat-list-query";
import { useMenuCommands } from "./command-menu-commands";
import { useFrontTabActions } from "./tab-actions";
import { chatOfTab } from "@/shared/window/tab-model";
import { useTabTitle } from "./tab-title";
import { useRecentlyClosed } from "./window-space-menu";
import { useWindowTabs } from "./window-tabs";

/** How many closes History's Recently Closed lists, as the sidebar's reopen menu does. */
const MOST_LISTED = 10;

const isMenuAction = (id: string): id is MenuActionId => id in MENU_ACTIONS;

/**
 * Tells the menu bar which of its rows for the chat, tab and tab group in
 * front this window can run, from the same actions the command menu offers
 * for them, so a row and its pick there never differ, and what it closed
 * lately for History's Recently Closed. Mounted once per window; draws
 * nothing.
 */
export function MenuBarActions({
  closeGroups,
  openPage,
}: {
  /** Closes the groups named, asking first when that stops a chat in them. */
  closeGroups: (groups: string[], keep?: string) => void;
  /** Opens a page in a tab of its own. */
  openPage: (url: string) => void;
}) {
  const { data: chats = [] } = useQuery(chatListOptions());
  const chatTitles = new Map(chats.map((chat) => [chat.id, chat.title]));
  const { active: tab } = useWindowTabs();
  const recentlyClosed = useRecentlyClosed();
  const titleOfTab = useTabTitle(chatTitles);
  const developerMode = useDeveloperMode();
  const front = useFrontTabActions({
    chats,
    tab,
    title: tab === undefined ? "" : titleOfTab(tab),
  });
  const { commands } = useMenuCommands({
    chats,
    closeGroups,
    developerMode,
    openPage,
    tab,
  });
  const stop = useMutation(rpcClient.workspace.session.stop.mutationOptions());
  const chatId = tab === undefined ? undefined : chatOfTab(tab);
  const chat = chats.find((each) => each.id === chatId);
  const working = chats.filter((each) => each.working);

  const now = new Map<MenuActionId, { label: string; run: () => void }>();
  for (const { id, label, run } of [
    ...(front?.kind === "chat" ? front.actions : []),
    ...commands,
  ]) {
    if (isMenuAction(id) && !now.has(id)) {
      now.set(id, {
        label,
        // The command menu lists the groups for this pick in place of its
        // own rows, so it is brought up for it.
        run:
          id === "move-tab-to-group"
            ? () => {
                getDefaultStore().set(commandMenuOpenAtom, true);
                run();
              }
            : run,
      });
    }
  }
  // One row for each pair: the window names it for what it does to this chat.
  for (const { id, label, run } of front?.kind === "chat"
    ? front.actions
    : []) {
    if (id === "read" || id === "unread") {
      now.set("mark-unread", { label, run });
    } else if (id === "archive" || id === "unarchive") {
      now.set("archive-chat", { label, run });
    }
  }
  if (chat) {
    if (chat.working) {
      now.set("stop-chat", {
        label: MENU_ACTIONS["stop-chat"].label,
        run: () => {
          stop.mutate({ id: chat.id });
        },
      });
    }
    now.set("copy-work-folder-path", {
      label: MENU_ACTIONS["copy-work-folder-path"].label,
      run: () => {
        void copying(
          () =>
            writePath(() =>
              rpcClient.utils.chatWorkFolderPath.call({ id: chat.id }),
            ),
          {
            done: "Copied the work folder’s path",
            failed: "Couldn’t copy the work folder’s path",
          },
        );
      },
    });
    now.set("copy-for-agent", {
      label: MENU_ACTIONS["copy-for-agent"].label,
      run: () => {
        void copying(
          () => rpcClient.chatLocation.forAgent.call({ id: chat.id }),
          {
            done: "Copied for an agent",
            failed: "Couldn’t copy it for an agent",
          },
        );
      },
    });
  }
  if (working.length > 0) {
    now.set("stop-all-chats", {
      label: MENU_ACTIONS["stop-all-chats"].label,
      run: () => {
        for (const each of working) {
          stop.mutate({ id: each.id });
        }
      },
    });
  }
  const offered: OfferedMenuAction[] = [...now]
    .map(([id, { label }]) => ({ id, label }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  useEffect(() => {
    setMenuActionRuns(new Map([...now].map(([id, { run }]) => [id, run])));
  });
  const closed: ClosedMenuEntry[] = recentlyClosed
    .slice(0, MOST_LISTED)
    .map((entry) => {
      const title = titleOfTab(entry.tab);
      return {
        id: entry.id,
        label: entry.tabCount > 1 ? `${title} (${entry.tabCount} tabs)` : title,
      };
    });
  const report = useEffectEvent(() => {
    void safe(rpcClient.window.noteMenuActions.call({ closed, offered }));
  });
  const said = JSON.stringify([closed, offered]);
  useEffect(() => {
    report();
  }, [said]);
  return null;
}
