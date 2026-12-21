import { readKept, writeKept } from "@/client/lib/kept-state";
import { WINDOW_KEPT_FILE } from "@/shared/kept-state";
import { matchScreen } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { isEqual } from "radashi";
import { useEffect } from "react";
import { z } from "zod";

/** The key a window keeps the titles its tabs show under. */
const TAB_TITLES_KEY = "tab-titles.v1";

const TabTitlesSchema = z.object({
  chats: z.record(ChatIdSchema, z.string()),
  tasks: z.record(StoreId.SessionSchema, z.string()),
});

interface TabTitles {
  chats: Map<ChatId, string>;
  tasks: Map<StoreId.Session, string>;
}

/** What was last read of the kept value, parsed once for every row that asks. */
let lastRead: { raw: unknown; titles: TabTitles } | undefined;

/**
 * The titles of the chats and tasks this window's tabs stood on when it last
 * read them. The tabs are in a window's first render and the chat list is
 * read from every chat's files, seconds later on a slow disk, so until then
 * a tab goes by the name it last had.
 */
export function keptTabTitles(): TabTitles {
  const raw = readKept(WINDOW_KEPT_FILE, TAB_TITLES_KEY);
  if (lastRead && lastRead.raw === raw) {
    return lastRead.titles;
  }
  const kept = TabTitlesSchema.safeParse(raw).data;
  const titles: TabTitles = {
    chats: new Map(
      Object.entries(kept?.chats ?? {}).map(([id, title]) => [
        ChatIdSchema.parse(id),
        title,
      ]),
    ),
    tasks: new Map(
      Object.entries(kept?.tasks ?? {}).map(([id, title]) => [
        StoreId.SessionSchema.parse(id),
        title,
      ]),
    ),
  };
  lastRead = { raw, titles };
  return titles;
}

/** Keeps the titles of the chats and tasks `tabs` stand on for the window's next launch. */
export function useKeepTabTitles(
  tabs: readonly WindowTab[],
  titles: {
    chatTitles: ReadonlyMap<ChatId, string>;
    taskTitles: ReadonlyMap<StoreId.Session, string>;
  },
) {
  const { chatTitles, taskTitles } = titles;
  useEffect(() => {
    const chats: Record<string, string> = {};
    const tasks: Record<string, string> = {};
    for (const tab of tabs) {
      if (tab.kind === "page") {
        continue;
      }
      const screen = matchScreen(tab.href);
      const chat = "chat" in screen ? screen.chat : undefined;
      const chatTitle = chat && chatTitles.get(chat);
      if (chat && chatTitle !== undefined) {
        chats[chat] = chatTitle;
      }
      const task = screen.kind === "task" ? screen.task : undefined;
      const taskTitle = task && taskTitles.get(task);
      if (task && taskTitle !== undefined) {
        tasks[task] = taskTitle;
      }
    }
    const now = { chats, tasks };
    if (!isEqual(now, readKept(WINDOW_KEPT_FILE, TAB_TITLES_KEY))) {
      writeKept(WINDOW_KEPT_FILE, TAB_TITLES_KEY, now);
    }
  }, [tabs, chatTitles, taskTitles]);
}
