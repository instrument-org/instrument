import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

import { type WindowTab } from "@/shared/window/window-tab";
import { chatHref } from "@/shared/window/window-href";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { useStopBeforeClosing } from "./stop-before-closing";

const working = (title: string, index: number): Chat => ({
  archived: false,
  firstAsk: "",
  holds: { apps: [], files: [], sites: [] },
  id: ChatIdSchema.parse(`2026-12-03-chat-${String(index)}`),
  lastUserMessageAt: 1,
  messageCount: 0,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "working",
  title,
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: true,
});

/** Asks before closing a window with a tab for each of these chats, all at work. */
function closeWith(titles: string[]) {
  const chats = titles.map(working);
  let ask: ReturnType<typeof useStopBeforeClosing>["ask"] | undefined;
  function Harness() {
    const stop = useStopBeforeClosing();
    ask = stop.ask;
    return stop.dialog;
  }
  const { queryClient } = renderWithProviders(<Harness />);
  queryClient.setQueryData(chatListOptions().queryKey, chats);
  const tabs = chats.map(
    ({ id }): WindowTab => ({
      group: "g",
      href: chatHref(id),
      id,
      kind: "screen",
    }),
  );
  act(() => {
    ask?.(tabs, "window", vi.fn());
  });
  return screen.queryAllByRole("listitem").map((row) => row.textContent);
}

it.each([
  {
    listed: ["Roses", "Untitled chat", "Mulch", "Hedges", "Seeds"],
    titles: ["Roses", " ", "Mulch", "Hedges", "Seeds"],
  },
  {
    listed: ["Roses", "Tulips", "Mulch", "Hedges", "Seeds", "and 2 more"],
    titles: ["Roses", "Tulips", "Mulch", "Hedges", "Seeds", "Pond", "Shed"],
  },
  // The sentence already names the only one.
  { listed: [], titles: ["Roses"] },
])(
  "lists the chats a close stops, five and then a count: $titles",
  ({ listed, titles }) => {
    expect(closeWith(titles)).toEqual(listed);
  },
);
