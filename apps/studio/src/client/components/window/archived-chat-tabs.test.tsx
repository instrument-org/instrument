import { type WindowTab } from "@/shared/window/window-tab";
import { type GroupOwn } from "@/shared/window/tab-model";
import { chatHref } from "@/shared/window/window-href";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { closedWithChat } from "./archived-chat-tabs";
import { type Chat } from "./chats";
import { RecentChatRow } from "./chats-mark";
import { WindowContext, type WindowContextValue } from "./context";
import { seedWindowTabGroupsAtom } from "./open-groups";
import { ShellContext, type WindowShell } from "./shell-context";
import { seedWindowTabsAtom } from "./window-tabs";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    { call: () => 1 },
  ),
}));

const TRIP = ChatIdSchema.parse("2026-11-14-trip-plan");

const chatTab = (id: string, group: string): WindowTab => ({
  group,
  href: chatHref(TRIP),
  id,
  kind: "screen",
});
const appsTab = (id: string, group: string): WindowTab => ({
  group,
  href: "/apps",
  id,
  kind: "screen",
});

function closed(
  tabs: WindowTab[],
  {
    groups = {},
    onScreen = "up",
    open = ["up", "other"],
  }: {
    groups?: Record<string, GroupOwn>;
    onScreen?: string;
    open?: string[];
  } = {},
) {
  return closedWithChat({ activeByGroup: {}, groups, tabs }, TRIP, {
    onScreen,
    open,
  });
}

describe("closedWithChat", () => {
  it("closes the chat's tab alone in a group with other tabs", () => {
    expect(closed([chatTab("a", "other"), appsTab("b", "other")])).toEqual({
      groups: [],
      tabs: ["a"],
    });
  });

  it("closes a group out of sight that has the chat alone", () => {
    expect(closed([appsTab("b", "up"), chatTab("a", "other")])).toEqual({
      groups: ["other"],
      tabs: [],
    });
  });

  it("keeps a group of the chat alone while it is on screen or pinned", () => {
    expect(
      closed([chatTab("a", "up"), chatTab("b", "other")], {
        groups: { other: { pinned: true } },
      }),
    ).toEqual({ groups: [], tabs: [] });
  });

  it("leaves a group open in another window", () => {
    expect(closed([chatTab("a", "elsewhere")])).toEqual({
      groups: [],
      tabs: [],
    });
  });
});

describe("a chat list's Archive", () => {
  // The row opens nothing here, so what it opens through is not read.
  const WINDOW = {} as WindowContextValue;
  const CHAT: Chat = {
    archived: false,
    firstAsk: "Plan the trip",
    holds: { apps: [], files: [], sites: [] },
    id: TRIP,
    lastUserMessageAt: 0,
    messageCount: 0,
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "idle",
    title: "Trip plan",
    titleByApp: true,
    unread: false,
    unreadByUser: false,
    working: false,
  };

  async function archive(chat: Chat) {
    const closeGroup = vi.fn();
    const requestClose = vi.fn();
    // Only the parts of the shell the row reads.
    const shell = {
      closeGroup,
      projects: [],
      requestClose,
    } as Partial<WindowShell> as WindowShell;
    const { store } = renderWithProviders(
      <WindowContext value={WINDOW}>
        <ShellContext value={shell}>
          <RecentChatRow
            chat={chat}
            onDelete={() => {}}
            onOpen={() => {}}
            onPress={() => {}}
          />
        </ShellContext>
      </WindowContext>,
    );
    store.set(seedWindowTabGroupsAtom, ["alone", "shared"]);
    store.set(seedWindowTabsAtom, {
      activeByGroup: {},
      tabs: [
        chatTab("a", "alone"),
        chatTab("b", "shared"),
        appsTab("c", "shared"),
      ],
    });
    fireEvent.contextMenu(screen.getByText("Trip plan"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    return { groups: closeGroup.mock.calls, tabs: requestClose.mock.calls };
  }

  it("closes the chat's tab and the group it is alone in", async () => {
    expect(await archive(CHAT)).toEqual({ groups: [["alone"]], tabs: [["b"]] });
  });

  it("closes nothing of a chat at work, which a close would stop", async () => {
    expect(
      await archive({ ...CHAT, status: "working", working: true }),
    ).toEqual({
      groups: [],
      tabs: [],
    });
  });
});
