// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { showChatsInPanel } from "./chats-ask";
import { runWindowCommand } from "./use-window-commands";

const COUNT = 300;
const START = Date.UTC(2026, 0, 5, 9);

function chatAt(index: number): Chat {
  return {
    archived: false,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse(`2026-01-05-chat-${index.toString()}`),
    lastUserMessageAt: START + index * 60_000,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title: `Chat number ${index.toString()}`,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };
}

/** The chats whose rows the side panel draws, by title. */
function drawnTitles() {
  const panel = document.querySelector("[data-side-panel]");
  return [...(panel?.querySelectorAll("span") ?? [])]
    .map((span) => span.textContent)
    .filter((text) => text.startsWith("Chat number "));
}

it("draws only the rows of All chats on screen in a workspace of hundreds", async () => {
  await renderAppWindow();
  sharedQueryClient.setQueryData(
    chatListOptions().queryKey,
    Array.from({ length: COUNT }, (_, index) => chatAt(index)),
  );
  runWindowCommand("searchChats");
  await settled();

  const first = new Set(drawnTitles());
  // Newest first, and far fewer rows than chats.
  expect(first.has(`Chat number ${(COUNT - 1).toString()}`)).toBe(true);
  expect(first.size).toBeGreaterThan(5);
  expect(first.size).toBeLessThan(80);

  // Scrolled to its end, the list draws the oldest chat.
  const scroller = document
    .querySelector("[data-side-panel] [data-index]")
    ?.closest<HTMLElement>(".overflow-y-auto");
  expect(scroller).toBeTruthy();
  scroller?.scrollTo({ top: scroller.scrollHeight });
  await expect.poll(() => drawnTitles().includes("Chat number 0")).toBe(true);
});

it("lists in Archived a chat the words were only said in, as the command menu counts it", async () => {
  await renderAppWindow();
  const archived = { ...chatAt(0), archived: true };
  sharedQueryClient.setQueryData(chatListOptions().queryKey, [
    archived,
    { ...chatAt(1), archived: true },
  ]);
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.findMessages.queryKey({
      input: {
        chatIds: [archived.id, chatAt(1).id],
        words: "quarterly budget",
      },
    }),
    [{ at: START, chatId: archived.id, excerpt: [] }],
  );
  showChatsInPanel({ place: "archived", search: "quarterly budget" });
  await expect
    .poll(() => new Set(drawnTitles()))
    .toEqual(new Set(["Chat number 0"]));
});

it("says it is waiting for the cloud service under Chats and Bookmarks while they may still arrive", async () => {
  await renderAppWindow();
  sharedQueryClient.setQueryData(chatListOptions().queryKey, []);
  sharedQueryClient.setQueryData(
    rpcClient.workspaces.live.cloudWait.experimental_liveKey(),
    "icloud-drive",
  );
  await settled();
  const panel = document.querySelector("[data-side-panel]");
  await expect
    .poll(() => panel?.textContent.match(/Waiting for iCloud Drive/g)?.length)
    .toBe(2);
});
