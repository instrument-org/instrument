import {
  chatsCameBack,
  chatsLeft,
  deletedChatsAtom,
  discardingDraftsAtom,
} from "@/client/atoms/deleted-chats";
import { draftsAtom, resetDrafts } from "@/client/drafts/store";
import { type TabRouter } from "@/client/lib/tab-router";
import { setTabRouter } from "@/client/lib/tab-router-registry";
import { toastList } from "@/client/lib/toast-list";
import { TabIdSchema } from "@/shared/tabs";
import { chatShownIn, groupLayoutOf } from "@/shared/window/tab-model";
import { chatHref, groupHref, newChatHref } from "@/shared/window/window-href";
import { INBOX_HREF } from "@/shared/window/app-tab-ops";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore, Provider, useAtomValue } from "jotai";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { appTabsAtom, recentlyClosedAtom, seedAppTabsAtom } from "./app-tabs";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import { type TabGroup, useTabGroupActions } from "./tab-groups";
import { taskHref } from "./tab-location";
import {
  noteArchivedChatTabs,
  useArchivedChatTabs,
} from "./use-archived-chat-tabs";
import { useDeletedChatTabs } from "./use-deleted-chat-tabs";
import { useReopenClosed } from "./use-reopen-closed";
import { useWindowCloses } from "./use-window-closes";
import {
  groupOnScreenAtom,
  seedWindowTabsAtom,
  useWindowTabs,
  windowTabsAtom,
} from "./window-tabs";

const { hears, pressed } = vi.hoisted(() => ({
  /** Tells the window of a delete made anywhere, as main does. */
  hears: { of: (_: unknown): void => undefined },
  /** The pages the person has pressed in, by tab. */
  pressed: new Set<string>(),
}));

vi.mock("@/client/lib/kept-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/kept-state")>()),
  keptInOtherWindows: () => [],
}));
vi.mock("@/client/hooks/use-files-start-href", () => ({
  useFilesStartHref: () => "/files?path=&root=~",
}));
vi.mock("@/client/lib/page-keyboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/page-keyboard")>()),
  wasPagePressed: (page: string) => pressed.has(page),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      live: {
        tabGroupsElsewhere: {
          experimental_liveOptions: () => ({
            queryFn: () => [],
            queryKey: ["tabGroupsElsewhere"],
          }),
        },
      },
    },
    workspace: {
      chats: {
        live: {
          deletions: {
            call: async function* () {
              const heard: unknown[] = [];
              let wake = (): void => undefined;
              hears.of = (step) => {
                heard.push(step);
                wake();
              };
              while (true) {
                yield* heard.splice(0);
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
              }
            },
          },
          rows: {
            call: async function* () {
              yield { epoch: "one", kind: "snapshot", rev: 1, rows: [] };
              await new Promise(() => undefined);
            },
          },
        },
      },
    },
  }),
}));

const WINDOW_TAB = TabIdSchema.parse("window");
const CHAT = ChatIdSchema.parse("2026-10-16-quiet-dishwashers");
const OTHER = ChatIdSchema.parse("2026-10-17-window-boxes");
const GROUP = "group:a";
const CHAT_GROUP = "group:chat";

const page = (id: string, url: string, openedBy?: ChatId): WindowTab => ({
  group: GROUP,
  id,
  kind: "page",
  openedAt: 1,
  ...(openedBy && { openedBy }),
  side: 1,
  url,
});
const screen = (id: string, href: string, group = GROUP): WindowTab => ({
  group,
  href,
  id,
  kind: "screen",
});

const store = getDefaultStore();

// Followed from the start, as the window follows them.
store.sub(draftsAtom, () => undefined);

function openWindow({
  closed = [],
  groups = [GROUP],
  on = GROUP,
  tabs,
  up,
}: {
  closed?: WindowTab[];
  groups?: string[];
  on?: string;
  tabs: WindowTab[];
  up: { active: string; beside?: string };
}) {
  setTabRouter(WINDOW_TAB, {
    history: createMemoryHistory({ initialEntries: [groupHref(on)] }),
    // `as`: only the history a step moves; no route is mounted here.
  } as unknown as TabRouter);
  act(() => {
    store.set(seedAppTabsAtom, {
      recentlyClosed: closed.map((groupTab, at) => ({
        closedAt: closed.length - at,
        groupTab,
        id: TabIdSchema.parse(`closed-${groupTab.id}`),
        index: 0,
        pathname: groupHref(GROUP),
      })),
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: groupHref(on) }],
    });
    store.set(seedWindowTabGroupsAtom, groups);
    store.set(seedWindowTabsAtom, {
      activeByGroup: { [GROUP]: up.active },
      besideByGroup: up.beside === undefined ? {} : { [GROUP]: up.beside },
      groups: { [CHAT_GROUP]: { name: "Kitchen" } },
      tabs,
    });
  });
  return renderHook(
    () => {
      const windowTabs = useWindowTabs();
      const actions = useTabGroupActions();
      const open = (useAtomValue(windowTabGroupsAtom) ?? []).map(
        (group) =>
          ({
            group,
            kind: "tabs",
            pinned: false,
            title: "",
          }) satisfies TabGroup,
      );
      const groupList = { elsewhere: [], open };
      const { askToCloseTab, closingAsWritten } = useWindowCloses({
        groupList,
        groups: actions,
        reopenClosed: () => undefined,
        windowTabs,
      });
      const { reopenEntry } = useReopenClosed({
        closingAsWritten,
        groupList,
        groups: actions,
        windowTabs,
      });
      useDeletedChatTabs({
        chatTitles: new Map([[CHAT, "Quiet dishwashers"]]),
        groupList,
        groups: actions,
        reopenEntry,
        windowTabs,
      });
      useArchivedChatTabs({ reopenEntry });
      return { closeTab: askToCloseTab };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>{children}</Provider>
        </QueryClientProvider>
      ),
    },
  );
}

/** The tabs of each side of a group, the one up marked. */
const sides = (group = GROUP) => {
  const layout = groupLayoutOf(store.get(windowTabsAtom), group);
  return layout.sides.map(({ tabs, up }, side) =>
    tabs
      .map(({ id }) => id)
      .map((id) =>
        id === up ? (side === layout.focused ? `[${id}]` : `(${id})`) : id,
      )
      .join(" "),
  );
};
/** The chats a group's tabs show, in order. */
const chatsIn = (group = GROUP) =>
  groupLayoutOf(store.get(windowTabsAtom), group).sides.flatMap(({ tabs }) =>
    tabs.flatMap((tab) => chatShownIn(tab) ?? []),
  );
const deletes = (chat = CHAT) => {
  act(() => {
    chatsLeft([chat]);
  });
};
const comesBack = (chat = CHAT) => {
  act(() => {
    chatsCameBack([chat]);
  });
};
const hear = async (step: unknown) => {
  await act(async () => {
    hears.of(step);
    await vi.waitFor(() => undefined);
  });
};
const toasts = () =>
  toastList
    .getToasts()
    .filter((each) => !each.leaving)
    .map(({ title }) => title);

beforeEach(() => {
  act(() => {
    store.set(deletedChatsAtom, new Map());
    store.set(discardingDraftsAtom, new Set<string>());
    resetDrafts();
  });
  pressed.clear();
  for (const { id } of toastList.getToasts()) {
    toastList.remove(id);
  }
});

describe("a deleted chat's tabs", () => {
  it("close at once with those its agent opened, and come back in their places where the person had used them", () => {
    pressed.add("basket");
    openWindow({
      tabs: [
        screen("chat", chatHref(CHAT)),
        screen("other", chatHref(OTHER)),
        page("notes", "https://example.com/notes"),
        {
          ...screen("task", taskHref(StoreId.newSessionId(), CHAT)),
          side: 1,
        },
        screen(
          "work-folder",
          `/files?path=${encodeURIComponent(`.instrument/work/w/${CHAT}/out`)}&root=~`,
        ),
        screen(
          "earlier-copy",
          `/files?file=${encodeURIComponent("/Recipes/jam.md")}&path=&root=~&version=${encodeURIComponent(`/work/w/${CHAT}/Versions/jam.md/v1.md`)}`,
        ),
        page("looked-up", "https://example.com/dishwashers", CHAT),
        page("basket", "https://example.com/basket", CHAT),
      ],
      up: { active: "chat", beside: "basket" },
    });
    expect(sides()).toMatchInlineSnapshot(`
      [
        "[chat] other work-folder earlier-copy",
        "notes task looked-up (basket)",
      ]
    `);

    deletes();
    expect(sides()).toMatchInlineSnapshot(`
      [
        "[other]",
        "(notes)",
      ]
    `);
    // Reopen Closed Tab has none of them.
    expect(store.get(appTabsAtom).recentlyClosed).toEqual([]);

    comesBack();
    expect(sides()).toMatchInlineSnapshot(`
      [
        "[chat] other work-folder earlier-copy",
        "notes task (basket)",
      ]
    `);
  });

  it("take their tab group with them where it has no other, and an Undo brings that back on screen", () => {
    openWindow({
      groups: [GROUP, CHAT_GROUP],
      on: CHAT_GROUP,
      tabs: [
        screen("other", chatHref(OTHER)),
        screen("chat", chatHref(CHAT), CHAT_GROUP),
      ],
      up: { active: "other" },
    });

    deletes();
    expect(store.get(windowTabGroupsAtom)).toEqual([GROUP]);
    expect(store.get(groupOnScreenAtom)).toBe(GROUP);

    comesBack();
    const [, back] = store.get(windowTabGroupsAtom) ?? [];
    expect(sides(back)).toEqual(["[chat]"]);
    expect(store.get(groupOnScreenAtom)).toBe(back);
    expect(store.get(windowTabsAtom).groups?.[back ?? ""]?.name).toBe(
      "Kitchen",
    );
  });

  // Main says each chat is back as it gets to it, in no order.
  it.each([
    {
      back: [1, 2, 0],
      groups: ["group:1", "group:2", "group:3"],
      on: "group:2",
    },
    {
      back: [2, 0, 1],
      groups: [GROUP, "group:1", "group:2", "group:3"],
      on: "group:1",
    },
    {
      back: [0, 2, 1],
      groups: ["group:1", "group:2", GROUP, "group:3"],
      on: "group:3",
    },
  ])(
    "deleted together bring their tab groups back in the order of $groups",
    ({ back: order, groups, on }) => {
      const chats = groups.map((_, at) =>
        ChatIdSchema.parse(`2026-10-16-jam-${at.toString()}`),
      );
      openWindow({
        groups,
        on,
        tabs: groups.map((group, at) =>
          screen(`of ${group}`, chatHref(chats[at] ?? CHAT), group),
        ),
        up: { active: `of ${GROUP}` },
      });
      const going = chats.filter((_, at) => groups[at] !== GROUP);
      act(() => {
        chatsLeft(going);
      });
      for (const at of order) {
        comesBack(going[at]);
      }
      const back = store.get(windowTabGroupsAtom) ?? [];
      expect(back.map((group) => sides(group)[0])).toEqual(
        groups.map((group) => `[of ${group}]`),
      );
      expect(sides(store.get(groupOnScreenAtom))).toEqual([`[of ${on}]`]);
    },
  );

  // A starter project deleted with everything in it: every row in the sidebar.
  it.each(["draft-1", "chat"])(
    "close with the drafts deleted beside it, and all come back in place with %s up",
    (up) => {
      resetDrafts(
        ["1", "2"].map((id) => ({
          createdAt: 1,
          id,
          updatedAt: 1,
          words: `Words ${id}`,
        })),
      );
      const groups = ["group:1", CHAT_GROUP, "group:2"];
      openWindow({
        groups,
        on: up === "chat" ? CHAT_GROUP : "group:1",
        tabs: [
          screen("draft-1", newChatHref("1"), "group:1"),
          screen("chat", chatHref(CHAT), CHAT_GROUP),
          screen("draft-2", newChatHref("2"), "group:2"),
        ],
        up: { active: "chat" },
      });
      act(() => {
        chatsLeft([CHAT], "undoable", ["1", "2"]);
      });
      expect(store.get(windowTabGroupsAtom)).toHaveLength(1);
      expect(store.get(windowTabsAtom).tabs).toMatchObject([
        { href: INBOX_HREF },
      ]);

      comesBack();
      act(() => {
        store.set(discardingDraftsAtom, new Set<string>());
      });
      const back = store.get(windowTabGroupsAtom) ?? [];
      expect(
        store
          .get(windowTabsAtom)
          .tabs.toSorted(
            (a, b) => back.indexOf(a.group ?? "") - back.indexOf(b.group ?? ""),
          ),
      ).toMatchObject([
        { href: newChatHref("1") },
        { href: chatHref(CHAT) },
        { href: newChatHref("2") },
      ]);
      expect(store.get(groupOnScreenAtom)).toBe(back[up === "chat" ? 1 : 0]);
    },
  );

  it("leave no new tab group behind where the Undo is of the only one", () => {
    openWindow({
      tabs: [screen("chat", chatHref(CHAT))],
      up: { active: "chat" },
    });

    deletes();
    expect(store.get(windowTabsAtom).tabs.map(({ id }) => id)).not.toContain(
      "chat",
    );
    comesBack();
    const groups = store.get(windowTabGroupsAtom) ?? [];
    expect(groups).toHaveLength(1);
    expect(sides(groups[0])).toEqual(["[chat]"]);
  });

  it("are not offered again once the chat is gone, closed before the delete or with it", async () => {
    openWindow({
      closed: [
        screen("chat-before", chatHref(CHAT)),
        screen("files", "/files"),
      ],
      tabs: [screen("other", chatHref(OTHER)), screen("chat", chatHref(CHAT))],
      up: { active: "chat" },
    });
    const offered = () => store.get(recentlyClosedAtom).map(({ id }) => id);

    deletes();
    expect(offered()).toEqual(["closed-files"]);
    comesBack();
    expect(offered()).toEqual(["closed-chat-before", "closed-files"]);

    deletes();
    await hear({ chat: CHAT, did: "removed" });
    // Main's own list, which the next launch reads.
    expect(store.get(appTabsAtom).recentlyClosed.map(({ id }) => id)).toEqual([
      "closed-files",
    ]);
    comesBack();
    expect(sides()).toEqual(["[other]"]);
  });
});

describe("a chat deleted elsewhere", () => {
  const withChat = () => {
    openWindow({
      tabs: [screen("other", chatHref(OTHER)), screen("chat", chatHref(CHAT))],
      up: { active: "chat" },
    });
  };
  const elsewhere = { by: "elsewhere", chat: CHAT, did: "deleted" };

  it("closes its tab and says so, as a delete made here has no need to", async () => {
    withChat();
    // Deleted here, heard back from main, undone, and deleted again on
    // another computer.
    deletes();
    await hear({ ...elsewhere, by: "here" });
    expect(toasts()).toEqual([]);
    await hear({ chat: CHAT, did: "back" });
    expect(sides()).toEqual(["other [chat]"]);

    await hear(elsewhere);
    expect(sides()).toEqual(["[other]"]);
    expect(toasts()).toEqual(["The chat was deleted"]);
  });

  it("says nothing of a chat open only in another window", async () => {
    openWindow({
      tabs: [
        screen("other", chatHref(OTHER)),
        screen("chat", chatHref(CHAT), "group:of another window"),
      ],
      up: { active: "other" },
    });
    await hear(elsewhere);
    expect(toasts()).toEqual([]);
  });
});

describe("an archived chat's tabs", () => {
  it("come back in their places at Undo, up where they were", () => {
    const { result } = openWindow({
      tabs: [
        screen("other", chatHref(OTHER)),
        screen("chat", chatHref(CHAT)),
        page("notes", "https://example.com/notes"),
      ],
      up: { active: "chat", beside: "notes" },
    });
    const undo = noteArchivedChatTabs(CHAT);
    act(() => {
      result.current.closeTab("chat");
    });
    expect(sides()).toEqual(["[other]", "(notes)"]);

    act(undo);
    // Under a new id, since a tab's is never opened twice.
    expect(sides()).toEqual([
      expect.stringMatching(/^other \[.+\]$/),
      "(notes)",
    ]);
    expect(chatsIn(GROUP)).toEqual([OTHER, CHAT]);
    expect(store.get(appTabsAtom).recentlyClosed).toEqual([]);
  });

  it("come back in every tab group they closed in, one that closed whole included, and change nothing in front", () => {
    const { result } = openWindow({
      groups: [GROUP, CHAT_GROUP],
      tabs: [
        screen("other", chatHref(OTHER)),
        screen("behind", chatHref(CHAT)),
        screen("alone", chatHref(CHAT), CHAT_GROUP),
      ],
      up: { active: "other" },
    });
    const undo = noteArchivedChatTabs(CHAT);
    act(() => {
      result.current.closeTab("behind");
    });
    act(() => {
      result.current.closeTab("alone");
    });
    expect(store.get(windowTabGroupsAtom)).toEqual([GROUP]);
    expect(sides()).toEqual(["[other]"]);

    act(undo);
    const [, back] = store.get(windowTabGroupsAtom) ?? [];
    expect(chatsIn(back)).toEqual([CHAT]);
    expect(store.get(windowTabsAtom).groups?.[back ?? ""]?.name).toBe(
      "Kitchen",
    );
    expect(sides()).toEqual([expect.stringMatching(/^\[other\] /)]);
    expect(chatsIn(GROUP)).toEqual([OTHER, CHAT]);
    expect(store.get(groupOnScreenAtom)).toBe(GROUP);
  });

  it("leave a new tab that was open beside their tab group", () => {
    const { result } = openWindow({
      groups: [GROUP, CHAT_GROUP],
      on: CHAT_GROUP,
      tabs: [
        screen("blank", INBOX_HREF),
        screen("chat", chatHref(CHAT), CHAT_GROUP),
      ],
      up: { active: "blank" },
    });
    const undo = noteArchivedChatTabs(CHAT);
    act(() => {
      result.current.closeTab("chat");
    });
    expect(store.get(windowTabGroupsAtom)).toEqual([GROUP]);

    act(undo);
    const [first, back] = store.get(windowTabGroupsAtom) ?? [];
    expect(first).toBe(GROUP);
    expect(chatsIn(back)).toEqual([CHAT]);
    expect(store.get(groupOnScreenAtom)).toBe(back);
  });

  it("stay closed where they closed before the chat was archived", () => {
    const { result } = openWindow({
      tabs: [screen("other", chatHref(OTHER)), screen("chat", chatHref(CHAT))],
      up: { active: "chat" },
    });
    act(() => {
      result.current.closeTab("chat");
    });

    act(noteArchivedChatTabs(CHAT));
    expect(chatsIn(GROUP)).toEqual([OTHER]);
  });
});
