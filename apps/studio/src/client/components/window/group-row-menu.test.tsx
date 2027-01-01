import { renderWithProviders } from "@/tests/render";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GroupRowMenu, type GroupRowMenuActions } from "./group-row-menu";
import { GroupRow } from "./group-sidebar";
import { type TabGroup } from "./tab-groups";
import { seedWindowTabsAtom } from "./window-tabs";

/** What main answers by route, every other query left pending, and what it was asked to change. */
const main = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  mutate: vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        main.mutate(route, input);
        return null;
      },
      query: (route) => main.answers[route],
    },
  ),
}));
beforeEach(() => {
  main.answers = {};
  main.mutate.mockReset();
});

const CHAT = ChatIdSchema.parse("2026-11-14-trip-plan");

const GROUPS: [string, TabGroup][] = [
  [
    "a chat's",
    {
      chat: {
        archived: false,
        firstAsk: "Plan the trip",
        holds: { apps: [], files: [], sites: [] },
        id: CHAT,
        lastUserMessageAt: 0,
        messageCount: 0,
        project: "house",
        sessionId: StoreId.newSessionId(),
        starred: false,
        status: "idle",
        title: "Trip plan",
        titleByApp: true,
        unread: true,
        unreadByUser: false,
        working: false,
      },
      group: CHAT,
      kind: "chat",
      pinned: false,
      title: "Trip plan",
    },
  ],
  [
    "a new chat's",
    {
      draft: {
        createdAt: 0,
        id: "draft-1",
        projectId: "house",
        updatedAt: 0,
        words: "Plan the trip",
      },
      group: "draft:draft-1",
      kind: "draft",
      pinned: false,
      title: "Plan the trip",
    },
  ],
  [
    "a group of pages'",
    { group: "group:pages", kind: "tabs", pinned: true, title: "Weather" },
  ],
];

function menuFor(entry: TabGroup): GroupRowMenuActions {
  return {
    isPinned: entry.pinned,
    onClose: vi.fn(),
    onCloseAbove: vi.fn(),
    onCloseBelow: undefined,
    onCloseOthers: vi.fn(),
    moveToProject: { onPick: vi.fn(), projects: [] },
    onDuplicate: vi.fn(),
    onMoveToNewWindow: vi.fn(),
    onMoveToWindow: vi.fn(),
    onName: vi.fn(),
    onRemoveFromProject: undefined,
    onTogglePin: vi.fn(),
  };
}

describe("a tab group row's menu", () => {
  // A row whose tabs are not in yet has no tab it is named for, so its menu
  // offers the group's own items alone (`group-lead-items.test.tsx` has a
  // row led by a tab).
  it.each(GROUPS)(
    "offers only the group's own items on %s row with no tabs in",
    async (_kind, entry) => {
      renderWithProviders(
        <GroupRow
          chatTitles={new Map()}
          entry={entry}
          isUp={false}
          menu={menuFor(entry)}
        />,
      );

      fireEvent.contextMenu(screen.getByRole("button"));

      const rows = (await screen.findAllByRole("menuitem")).map(
        (item) => item.textContent,
      );
      expect(rows).toEqual([
        "Move to New Window",
        "Duplicate Tab Group",
        entry.pinned ? "Unpin Tab Group" : "Pin Tab Group",
        "Close Tab Group",
        "Close Other Tab Groups",
        "Close Tab Groups Above",
      ]);
    },
  );

  const pagesMenu = (
    menu: GroupRowMenuActions,
    pages?: readonly BrowserTargetId[],
  ) => {
    renderWithProviders(
      <GroupRowMenu menu={menu} pages={pages}>
        <button type="button">row</button>
      </GroupRowMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    return screen.findByRole("menuitem", { name: "Duplicate Tab Group" });
  };
  const PAGES: TabGroup = {
    group: "group:pages",
    kind: "tabs",
    pinned: false,
    title: "Weather",
  };

  it("offers the window's only group no window of its own", async () => {
    await pagesMenu({ ...menuFor(PAGES), onMoveToNewWindow: undefined });

    expect(screen.queryByRole("menuitem", { name: /Window/ })).toBeNull();
  });

  it("moves the group to another open window by its title", async () => {
    main.answers["window.live.others"] = [{ id: "other", title: "Recipes" }];
    const menu = menuFor(PAGES);
    await pagesMenu(menu);

    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Move to Another Window" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Recipes" }));

    expect(menu.onMoveToWindow).toHaveBeenCalledExactlyOnceWith("other");
  });

  it.each([
    ["playing", "Mute Tab Group", true],
    ["muted", "Unmute Tab Group", false],
  ])(
    "offers a group with a page %s %s, for its own pages alone",
    async (sound, item, muted) => {
      const [mine, silent, others] = [
        StoreId.newTabId(),
        StoreId.newTabId(),
        StoreId.newTabId(),
      ].map((id) => BrowserTargetIdSchema.parse(id));
      main.answers["browser.live.media"] = [
        { pictureInPicture: false, sound, targetId: mine },
        { pictureInPicture: false, sound: "playing", targetId: others },
      ];
      await pagesMenu(
        menuFor(PAGES),
        [mine, silent].flatMap((id) => (id ? [id] : [])),
      );

      fireEvent.click(await screen.findByRole("menuitem", { name: item }));

      await vi.waitFor(() => {
        expect(main.mutate).toHaveBeenCalledExactlyOnceWith(
          "browser.setPageSoundMuted",
          { muted, targetIds: [mine] },
        );
      });
    },
  );

  it("pins the group from its menu", async () => {
    const entry = GROUPS[0]?.[1];
    if (!entry) {
      throw new Error("no group");
    }
    const menu = menuFor(entry);
    renderWithProviders(
      <GroupRow
        chatTitles={new Map()}
        entry={entry}
        isUp={false}
        menu={menu}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Pin Tab Group" }),
    );

    expect(menu.onTogglePin).toHaveBeenCalledTimes(1);
  });

  it.each([
    [false, "Name Tab Group"],
    [true, "Rename Tab Group"],
  ])(
    "offers naming a row that shows a name (named: %s) as %s",
    async (hasName, item) => {
      const entry = GROUPS[0]?.[1];
      if (!entry) {
        throw new Error("no group");
      }
      const start = vi.fn();
      renderWithProviders(
        <GroupRowMenu menu={menuFor(entry)} naming={{ hasName, start }}>
          <button type="button">row</button>
        </GroupRowMenu>,
      );

      fireEvent.contextMenu(screen.getByRole("button"));
      fireEvent.click(await screen.findByRole("menuitem", { name: item }));

      expect(start).toHaveBeenCalledTimes(1);
    },
  );
});

describe("a closed group's row", () => {
  // Its tabs go as the group closes, while its row is still leaving the
  // sidebar, where a row of another shape would jump the rows under it.
  it("is drawn as it last was once its tabs are gone", () => {
    const entry: TabGroup = {
      group: "group:pages",
      kind: "tabs",
      pinned: false,
      title: "Weather",
    };
    const { container, store } = renderWithProviders(
      <GroupRow chatTitles={new Map()} entry={entry} isUp={false} />,
    );
    act(() => {
      store.set(seedWindowTabsAtom, {
        activeByGroup: {},
        tabs: [
          { group: entry.group, href: "/chats", id: "tab_a", kind: "screen" },
        ],
      });
    });
    const drawn = container.innerHTML;
    act(() => {
      store.set(seedWindowTabsAtom, { activeByGroup: {}, tabs: [] });
    });
    expect(container.innerHTML).toBe(drawn);
  });
});
