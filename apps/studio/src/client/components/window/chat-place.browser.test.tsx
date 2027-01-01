// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { chatDrawn, renderAppWindow } from "@/tests/app-window";
import { ChatIdSchema, lastTurnsOf } from "@instrument-org/workspace/client";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { transcriptFeedOptions } from "@/client/components/transcript/use-transcript-feed";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, stop, user } from "@/client/routes/debug/-transcript/script";
import { rpcClient } from "@/client/rpc/client";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { runWindowCommand } from "./use-window-commands";

// A chat is taken down each time another tab or tab group comes up
// (`kept-screens.ts`), so where its reader was has to outlast it, through
// everything between the window and the scroller: the tab's visit, the feed's
// pages and the bridge that opens it.

const TURNS = 30;

/** The messages of a chat of `turns` turns, each answered in one finished reply. */
function messagesOf(name: string, turns: number) {
  const messages =
    buildFrames(
      Array.from({ length: turns }, (_, index) => [
        user(`Message ${index.toString()}`),
        prose(
          Array.from(
            { length: 6 },
            () =>
              `${name} ${index.toString()}. ${"The harbor wall. ".repeat(12)}`,
          ).join("\n\n"),
        ),
        stop(),
      ]).flat(),
      Date.now() - 86_400_000,
    ).at(-1)?.messages ?? [];
  return messages.map((message) =>
    message.role === "assistant"
      ? {
          ...message,
          metadata: {
            ...message.metadata,
            finishedAt: message.metadata.createdAt,
            finishReason: "stop" as const,
          },
        }
      : message,
  );
}

/**
 * Puts an answered chat of `TURNS` turns where the window reads it, all of them
 * read in, and says how to land one more turn in it.
 */
function seedChat(name: string, { hasFolders = true } = {}) {
  const id = ChatIdSchema.parse(name);
  const all = messagesOf(name, TURNS + 1);
  const messages = all.slice(
    0,
    all.findLastIndex((message) => message.role === "user"),
  );
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("the chat's frames have no session");
  }
  const now = new Date();
  const chat: Chat = {
    archived: false,
    holds: { apps: [], files: [], sites: [] },
    id,
    firstAsk: "Message 0",
    lastUserMessageAt: now.getTime(),
    messageCount: 0,
    latest: { at: now.getTime(), kind: "reply", text: "Reply" },
    sessionId,
    starred: false,
    status: "idle",
    title: name,
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };
  sharedQueryClient.setQueryData(
    chatListOptions().queryKey,
    (chats: Chat[] | undefined) => [...(chats ?? []), chat],
  );
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.info.experimental_liveOptions({
      input: { id },
    }).queryKey,
    { createdAt: now, id, title: name, updatedAt: now },
  );
  if (hasFolders) {
    sharedQueryClient.setQueryData(
      rpcClient.workspace.chats.live.folders.experimental_liveOptions({
        input: { id },
      }).queryKey,
      {},
    );
  }
  const show = (shown: typeof messages) => {
    sharedQueryClient.setQueryData(
      transcriptFeedOptions({ id, sessionId }).queryKey,
      lastTurnsOf(shown, { sessionId, turns: TURNS + 1 }),
    );
  };
  show(messages);
  return {
    id,
    land: () => {
      show(all);
    },
  };
}

function viewport() {
  const element = document.querySelector<HTMLElement>(
    "[data-group-up] [data-slot=message-scroller-viewport]",
  );
  if (!element) {
    throw new Error("no chat is up");
  }
  return element;
}

/** The row at the top of the view, and how far down it the view starts. */
function place() {
  const from = viewport().getBoundingClientRect().top;
  const row = [
    ...viewport().querySelectorAll<HTMLElement>("[data-turn-id]"),
  ].findLast((each) => each.getBoundingClientRect().top <= from);
  return {
    into: Math.round(from - (row?.getBoundingClientRect().top ?? 0)),
    row: `${row?.dataset.turnId ?? ""}:${row?.dataset.messageId ?? ""}`,
  };
}

/** To a pixel: rows' offsets are whole ones, and the scroll position is not. */
async function expectBackAt(left: ReturnType<typeof place>) {
  await vi.waitFor(() => {
    const now = place();
    expect(now.row).toBe(left.row);
    expect(Math.abs(now.into - left.into)).toBeLessThanOrEqual(1);
  });
}

const below = () =>
  viewport().scrollHeight - viewport().scrollTop - viewport().clientHeight;

/** Wheels up by `px`, a view at a time, as a reader does. */
async function readUp(px: number) {
  for (let left = px; left > 0; left -= 400) {
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: -400 }),
    );
    viewport().scrollTop -= Math.min(left, 400);
    await settled();
  }
}

/** Brings up the group showing the chat `name`, by its row in the sidebar. */
async function bringUp(name: string) {
  const row = [
    ...document.querySelectorAll<HTMLElement>("[data-group-row]"),
  ].find((each) => each.textContent.includes(name));
  if (!row) {
    throw new Error(`no group row shows ${name}`);
  }
  await userEvent.click(row);
  await chatDrawn();
  expect(viewport().textContent).toContain(name);
}

it.each([
  { name: "in its last page of turns", px: 1200 },
  { name: "in turns read in above that", px: 9000 },
])(
  "keeps where a chat was read, $name, across a switch to another group's chat and back",
  async ({ px }) => {
    await renderAppWindow();
    const first = seedChat("harbor");
    const second = seedChat("orchard");
    window.__studioDrive?.goto(`/chats/${first.id}`);
    await chatDrawn();
    await readUp(px);
    const left = place();
    expect(below()).toBeGreaterThan(px / 2);

    runWindowCommand("newChat");
    await settled();
    window.__studioDrive?.goto(`/chats/${second.id}`);
    await chatDrawn();
    expect(viewport().textContent).toContain("orchard");
    expect(below()).toBeLessThan(1);

    await bringUp("harbor");
    await expectBackAt(left);

    // The other chat was left at its end, so that is where it is.
    await bringUp("orchard");
    expect(below()).toBeLessThan(1);

    await bringUp("harbor");
    await expectBackAt(left);
  },
  30_000,
);

const unseenDot = () =>
  document.querySelector(
    "[data-group-up] [data-slot=message-scroller-button] [data-icon-dot=unread]",
  );

it("marks the button to the end while a reply that landed below is unseen", async () => {
  await renderAppWindow();
  const first = seedChat("harbor");
  const second = seedChat("orchard");
  window.__studioDrive?.goto(`/chats/${first.id}`);
  await chatDrawn();
  await readUp(1200);
  expect(unseenDot()).toBeNull();

  // Landed while another group's chat was up.
  runWindowCommand("newChat");
  await settled();
  window.__studioDrive?.goto(`/chats/${second.id}`);
  await chatDrawn();
  first.land();
  await bringUp("harbor");
  await vi.waitFor(() => {
    expect(unseenDot()).not.toBeNull();
  });
  expect(below()).toBeGreaterThan(600);

  const toEnd = document.querySelector(
    "[data-group-up] [data-slot=message-scroller-button]",
  );
  if (!toEnd) {
    throw new Error("no button to the end");
  }
  await userEvent.click(toEnd);
  await vi.waitFor(() => {
    expect(below()).toBeLessThan(1);
    expect(unseenDot()).toBeNull();
  });
  await readUp(1200);
  expect(unseenDot()).toBeNull();

  // Landed below a reader who is there, the chat never taken down.
  await bringUp("orchard");
  await readUp(1200);
  expect(unseenDot()).toBeNull();
  second.land();
  await vi.waitFor(() => {
    expect(unseenDot()).not.toBeNull();
  });
}, 30_000);

it("marks the button to the end for a question below, a reply below that stopped short, and neither at rest", async () => {
  await renderAppWindow();
  const { id } = seedChat("harbor");
  window.__studioDrive?.goto(`/chats/${id}`);
  await chatDrawn();
  await readUp(1200);
  const dot = () =>
    document
      .querySelector(
        "[data-group-up] [data-slot=message-scroller-button] [data-icon-dot]",
      )
      ?.getAttribute("data-icon-dot");
  const say = async (status: Chat["status"]) => {
    sharedQueryClient.setQueryData(
      chatListOptions().queryKey,
      (chats: Chat[] | undefined) =>
        chats?.map((chat) => (chat.id === id ? { ...chat, status } : chat)),
    );
    await settled();
  };
  expect(dot()).toBeUndefined();
  await say("limited");
  expect(dot()).toBe("stopped");
  await say("waiting");
  expect(dot()).toBe("asking");
  await say("idle");
  expect(dot()).toBeUndefined();
}, 30_000);

it("keeps a message being edited, words and all, across a switch to another group and a read far from it", async () => {
  await renderAppWindow();
  const first = seedChat("harbor");
  const second = seedChat("orchard");
  const box = () =>
    document.querySelector<HTMLElement>(
      "[data-group-up] [data-slot=edit-message-box] [contenteditable]",
    );
  window.__studioDrive?.goto(`/chats/${first.id}`);
  await chatDrawn();
  const edit = [
    ...viewport().querySelectorAll<HTMLElement>(
      'button[aria-label="Edit message"]',
    ),
  ].at(-3);
  if (!edit) {
    throw new Error("no message offers Edit");
  }
  edit.click();
  await vi.waitFor(() => {
    expect(document.activeElement).toBe(box());
  });
  await userEvent.keyboard(" at dawn");
  expect(box()?.textContent).toContain("Message 27 at dawn");

  runWindowCommand("newChat");
  await settled();
  window.__studioDrive?.goto(`/chats/${second.id}`);
  await chatDrawn();
  expect(box()).toBeNull();

  await bringUp("harbor");
  await vi.waitFor(() => {
    expect(box()?.textContent).toContain("Message 27 at dawn");
  });
  expect(document.activeElement).not.toBe(box());

  // Far enough up that its turn is no longer drawn (`far-rows.tsx`).
  const from = viewport().scrollTop;
  await readUp(9000);
  expect(box()).toBeNull();
  viewport().scrollTop = from;
  await settled();
  await vi.waitFor(() => {
    expect(box()?.textContent).toContain("Message 27 at dawn");
  });
  expect(document.activeElement).not.toBe(box());

  await userEvent.click(
    [
      ...document.querySelectorAll<HTMLElement>(
        "[data-group-up] [data-slot=edit-message-box] button",
      ),
    ].find((button) => button.textContent.startsWith("Cancel")) ??
      document.body,
  );
  await bringUp("orchard");
  await bringUp("harbor");
  expect(box()).toBeNull();
  expect(viewport().textContent).not.toContain("at dawn");
}, 30_000);

// Each folder a chat reaches is looked for on disk, and one on a drive that
// doesn't answer takes seconds.
it("opens a chat whose folders are still being looked for", async () => {
  await renderAppWindow();
  const chat = seedChat("no-folders-yet", { hasFolders: false });
  window.__studioDrive?.goto(`/chats/${chat.id}`);
  await chatDrawn();
  expect(viewport().textContent).toContain("no-folders-yet 29.");
}, 30_000);
