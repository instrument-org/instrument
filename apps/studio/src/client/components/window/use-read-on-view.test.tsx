import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { READ_DWELL_MS } from "./read-on-view";
import { useReadOnView } from "./use-read-on-view";
import { seedAppTabsAtom } from "./app-tabs";
import { seedWindowTabsAtom } from "./window-tabs";
import { TabIdSchema } from "@/shared/tabs";
import { chatHref } from "@/shared/window/window-href";

const read = vi.hoisted(() => vi.fn<() => void>());

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route) => {
        if (route === "workspace.chats.read") {
          read();
        }
        return null;
      },
    },
  ),
}));

const CHAT = ChatIdSchema.parse("2026-09-16-plan-the-garden");

function Screen() {
  useReadOnView({
    chat: { unread: true, unreadByUser: true },
    chatId: CHAT,
    isUp: true,
  });
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  read.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

const dwell = () => act(() => vi.advanceTimersByTimeAsync(READ_DWELL_MS * 2));

it("keeps the user's mark when the chat's tab changes sides, and takes it off when they come back", async () => {
  const GROUP = "group:1";
  const TAB = TabIdSchema.parse("tab");
  const view = renderWithProviders(<Screen key="left" />);
  act(() => {
    view.store.set(seedAppTabsAtom, {
      recentlyClosed: [],
      selectedId: TAB,
      tabs: [
        { id: TAB, pathname: `/chats?group=${encodeURIComponent(GROUP)}` },
      ],
    });
  });
  const bringUp = (up: "chat" | "files") => {
    act(() => {
      view.store.set(seedWindowTabsAtom, {
        activeByGroup: { [GROUP]: up },
        tabs: [
          { group: GROUP, href: chatHref(CHAT), id: "chat", kind: "screen" },
          { group: GROUP, href: "/files", id: "files", kind: "screen" },
        ],
      });
    });
  };
  bringUp("chat");
  await dwell();
  expect(read).toHaveBeenCalledTimes(1);

  // A move takes the screen away and draws it a moment later.
  view.rerender(<div />);
  await dwell();
  view.rerender(<Screen key="right" />);
  await dwell();
  expect(read).toHaveBeenCalledTimes(1);

  bringUp("files");
  view.rerender(<div />);
  await dwell();
  bringUp("chat");
  view.rerender(<Screen key="right" />);
  await dwell();
  expect(read).toHaveBeenCalledTimes(2);
});
