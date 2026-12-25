import { rpcClient } from "@/client/rpc/client";
import { matchScreen } from "@/shared/window/window-href";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { unique } from "radashi";
import { useEffect } from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { chatListOptions } from "./chat-list-query";
import { keepSidebar, keptSidebar } from "./kept-sidebar";
import { chatRowLines } from "./row-lines";
import { useTaskTitles } from "./task-titles";
import { deletedChatTitlesAtom } from "./use-chat-chrome";
import { windowTabsAtom } from "./window-tabs";

/**
 * Keeps what the window's tabs stand on, as the sidebar says it, for the
 * first render of its next launch (`keptSidebar`). What is not read yet
 * stays as it was kept, and what no tab stands on goes. Draws nothing.
 */
export function KeepSidebar() {
  const { tabs } = useAtomValue(windowTabsAtom);
  const chats = useQuery(chatListOptions()).data;
  const projects = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).data;
  const appsBySlug = useAppsBySlug();
  const taskTitles = useTaskTitles();
  const deletedTitles = useAtomValue(deletedChatTitlesAtom);
  useEffect(() => {
    const was = keptSidebar();
    const screens = tabs.flatMap((tab) =>
      tab.kind === "page" ? [] : [matchScreen(tab.href)],
    );
    const chatIds = unique(
      screens.flatMap((screen) =>
        "chat" in screen && screen.chat ? [screen.chat] : [],
      ),
    );
    const listed = projects ?? was.projects;
    keepSidebar({
      apps: unique(
        screens.flatMap((screen) =>
          screen.kind === "app" ? [screen.slug] : [],
        ),
      ).flatMap((slug) => {
        const app = appsBySlug.get(slug);
        return app ? [{ ...app, slug }] : [];
      }),
      chats: chatIds.flatMap((id) => {
        const chat = chats?.find((each) => each.id === id);
        if (!chat) {
          const title = deletedTitles.get(id);
          return title === undefined
            ? was.chats.filter((each) => each.id === id)
            : [{ id, title }];
        }
        const { line, strong, tone } = chatRowLines(chat, chat.title);
        return [
          {
            id,
            ...(tone === "work" ? {} : { second: { line, strong, tone } }),
            title: chat.title,
          },
        ];
      }),
      ...(listed && { projects: listed }),
      tasks: unique(
        screens.flatMap((screen) =>
          screen.kind === "task" ? [screen.task] : [],
        ),
      ).flatMap((id) => {
        const title = taskTitles.get(id);
        return title === undefined ? [] : [{ id, title }];
      }),
    });
  }, [tabs, chats, projects, appsBySlug, taskTitles, deletedTitles]);
  return null;
}
