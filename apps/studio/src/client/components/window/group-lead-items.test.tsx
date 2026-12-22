import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { queryOptions } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { GroupLeadItems } from "./group-lead-items";
import { GroupRowMenu, type GroupRowMenuActions } from "./group-row-menu";
import { chatHref } from "@/shared/window/window-href";

/** What the menu asked of the window and of main, by name. */
const calls = vi.hoisted(() => ({ change: vi.fn(), rpc: vi.fn() }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => {
        calls.rpc(route, input);
        return 1;
      },
    },
  ),
}));

vi.mock("./shell-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./shell-context")>()),
  useShell: () => ({
    onNewProject: () => {},
    projects: [],
    setChatProject: () => {},
  }),
}));

vi.mock("./window-tabs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./window-tabs")>()),
  useWindowTabsChange: () => calls.change,
}));

const TRIP = ChatIdSchema.parse("2026-11-14-trip-plan");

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

vi.mock("./chat-list-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./chat-list-query")>()),
  chatListOptions: () =>
    queryOptions({
      queryFn: () => Promise.resolve([CHAT]),
      queryKey: ["chat-list"],
    }),
}));

const MENU: GroupRowMenuActions = {
  isPinned: false,
  moveToProject: { onPick: () => {}, projects: [] },
  onClose: () => {},
  onCloseAbove: undefined,
  onCloseBelow: undefined,
  onCloseOthers: undefined,
  onDuplicate: () => {},
  onName: () => {},
  onNewWindow: () => {},
  onRemoveFromProject: undefined,
  onTogglePin: () => {},
};

/** Raises the row menu of a group led by `tab`, and the labels of what it lists. */
async function raise(tab: WindowTab, title: string, isOnScreen = false) {
  renderWithProviders(
    <GroupRowMenu
      lead={(keepFocus) => (
        <GroupLeadItems
          isOnScreen={isOnScreen}
          keepFocus={keepFocus}
          onRenameChat={() => {}}
          tab={tab}
          title={title}
        />
      )}
      menu={MENU}
    >
      <button type="button">row</button>
    </GroupRowMenu>,
  );
  fireEvent.contextMenu(screen.getByRole("button"));
  await screen.findByRole("menuitem", { name: "Close Tab Group" });
}

const listed = () =>
  [
    ...document.querySelectorAll(
      "[data-slot=context-menu-label], [role=menuitem]",
    ),
  ].map((each) => each.textContent);

const chatTab: WindowTab = { href: chatHref(TRIP), id: "a", kind: "screen" };

describe("a tab group row's menu, led by the tab it is named for", () => {
  beforeEach(() => {
    calls.change.mockReset();
    calls.rpc.mockReset();
  });

  it("lists the chat's own menu under its title, then the group's", async () => {
    await raise(chatTab, "Trip plan");
    await screen.findByRole("menuitem", { name: "Delete Chat" });

    expect(listed()).toMatchInlineSnapshot(`
      [
        "Trip plan",
        "Mark as Unread",
        "Add to Bookmarks",
        "Rename",
        "Schedule…",
        "Project",
        "Export as Markdown…",
        "Copy",
        "Send Feedback…",
        "Archive",
        "Delete Chat",
        "Open in New Window",
        "Duplicate Tab Group",
        "Pin Tab Group",
        "Close Tab Group",
      ]
    `);
  });

  it("closes the chat's tab when the chat is archived from the row", async () => {
    await raise(chatTab, "Trip plan");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));

    expect(calls.change.mock.calls).toEqual([["closeTab", "a"]]);
  });

  it.each([
    [false, []],
    [true, ["Reload", "Find in Page", "Print…"]],
  ])(
    "offers what acts on a page as drawn only in the group on screen (on screen: %s)",
    async (isOnScreen, drawn) => {
      await raise(
        {
          group: "site-1",
          id: StoreId.newTabId(),
          kind: "page",
          openedAt: 0,
          url: "https://example.com/",
        },
        "Example",
        isOnScreen,
      );

      expect(
        listed().filter((label) =>
          ["Reload", "Find in Page", "Print…"].includes(label ?? ""),
        ),
      ).toEqual(drawn);
    },
  );
});
