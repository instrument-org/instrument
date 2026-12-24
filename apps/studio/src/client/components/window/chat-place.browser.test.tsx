// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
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

/** Puts an answered chat of `TURNS` turns where the window reads it, all of them read in. */
function seedChat(name: string) {
  const id = ChatIdSchema.parse(name);
  const messages =
    buildFrames(
      Array.from({ length: TURNS }, (_, index) => [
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
  sharedQueryClient.setQueryData(
    rpcClient.workspace.chats.live.folders.experimental_liveOptions({
      input: { id },
    }).queryKey,
    {},
  );
  sharedQueryClient.setQueryData(
    transcriptFeedOptions({ id, sessionId }).queryKey,
    lastTurnsOf(messages, { sessionId, turns: TURNS }),
  );
  return id;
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
  await settled();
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
    window.__studioDrive?.goto(`/chats/${first}`);
    await settled();
    await readUp(px);
    const left = place();
    expect(below()).toBeGreaterThan(px / 2);

    runWindowCommand("newChat");
    await settled();
    window.__studioDrive?.goto(`/chats/${second}`);
    await settled();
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
