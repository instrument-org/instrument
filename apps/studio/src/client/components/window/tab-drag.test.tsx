import { type TabRouter } from "@/client/lib/tab-router";
import { setTabRouter } from "@/client/lib/tab-router-registry";
import {
  type GroupTabLanding,
  splitSideKey,
  TabIdSchema,
  wholeGroupKey,
} from "@/shared/tabs";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { groupHref } from "@/shared/window/window-href";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, renderHook } from "@testing-library/react";
import { createStore, Provider, useSetAtom } from "jotai";
import { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { seedAppTabsAtom } from "./app-tabs";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import { useGroupTabMoves } from "./tab-drag";
import { seedWindowTabsAtom, windowTabsAtom } from "./window-tabs";

vi.mock("@/client/lib/kept-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/kept-state")>()),
  keptInOtherWindows: () => [],
}));

vi.mock("@/client/hooks/use-files-start-href", () => ({
  useFilesStartHref: () => "/files?path=&root=~",
}));

/** What main answers a move a menu asked for. */
const moveTab = vi.hoisted(() => vi.fn());
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      moveTab: { call: moveTab },
      live: {
        tabGroupsElsewhere: {
          experimental_liveOptions: () => ({
            queryFn: () => [],
            queryKey: ["tabGroupsElsewhere"],
          }),
        },
      },
    },
  }),
}));

const WINDOW_TAB = TabIdSchema.parse("window");

/**
 * A window showing the group `up`, of one side, and listing `listed`, beside
 * `theirs`, a split another window lists: `l` on its left, and `r1`, `r2` and
 * `r3` on its right with the middle one up.
 */
function windowListing() {
  const store = createStore();
  const history = createMemoryHistory({ initialEntries: [groupHref("up")] });
  // Only the history a step moves: no route is mounted here.
  setTabRouter(WINDOW_TAB, { history } as unknown as TabRouter);
  const { result } = renderHook(
    () => ({
      moves: useGroupTabMoves(),
      seed: useSetAtom(seedWindowTabsAtom),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>{children}</Provider>
        </QueryClientProvider>
      ),
    },
  );
  const tab = (group: string, id: string) =>
    ({ group, href: `/chats?${id}`, id, kind: "screen" }) as const;
  act(() => {
    store.set(seedAppTabsAtom, {
      recentlyClosed: [],
      selectedId: WINDOW_TAB,
      tabs: [{ id: WINDOW_TAB, pathname: groupHref("up") }],
    });
    store.set(seedWindowTabGroupsAtom, ["up", "listed"]);
    result.current.seed({
      activeByGroup: { listed: "c", theirs: "r2", up: "a" },
      besideByGroup: { theirs: "l" },
      groups: {},
      tabs: [
        tab("up", "a"),
        tab("up", "b"),
        tab("listed", "c"),
        tab("theirs", "l"),
        ...["r1", "r2", "r3"].map(
          (id) => ({ ...tab("theirs", id), side: 1 }) as const,
        ),
      ],
    });
  });
  return { history, moves: () => result.current.moves, store };
}

/** That window handed something of `theirs`. */
function receiving(key: string, landing: GroupTabLanding) {
  const { history, moves, store } = windowListing();
  act(() => {
    moves().receive(key, landing);
  });
  const sides = (group: string) =>
    groupLayoutOf(store.get(windowTabsAtom), group)
      .sides.map(({ tabs, up }) =>
        tabs.map(({ id }) => (id === up ? `[${id}]` : id)).join(" "),
      )
      .join(" | ");
  const list = store.get(windowTabGroupsAtom) ?? [];
  return {
    listed: list.map(
      (group) =>
        `${["up", "listed", "theirs"].includes(group) ? group : "new"}: ${sides(group)}`,
    ),
    shows: history.location.href,
    theirs: sides("theirs"),
    made: list.find((group) => !["up", "listed"].includes(group)),
  };
}

const SIDE = splitSideKey("r2");

describe("a split's side let go over another window", () => {
  it("goes among the tabs of the group up there, in order, its tab up still up", () => {
    const { listed, theirs } = receiving(SIDE, {
      index: 1,
      kind: "tabs",
      side: 0,
    });
    expect(listed).toEqual(["up: a r1 [r2] r3 b", "listed: [c]"]);
    expect(theirs).toBe("[l]");
  });

  it("makes one new side at a lone page's edge", () => {
    const { listed, theirs } = receiving(SIDE, {
      kind: "side",
      side: 0,
      split: true,
    });
    expect(listed).toEqual(["up: r1 [r2] r3 | [a] b", "listed: [c]"]);
    expect(theirs).toBe("[l]");
  });

  it("joins a group listed there, which comes up", () => {
    const { listed, shows } = receiving(SIDE, {
      group: "listed",
      kind: "group",
    });
    expect(listed).toEqual(["up: [a] b", "listed: c r1 [r2] r3"]);
    expect(shows).toBe(groupHref("listed"));
  });

  it("is a group of its own where it is let go in the list", () => {
    const { listed, made, shows, theirs } = receiving(SIDE, {
      at: { after: "up" },
      kind: "new",
    });
    expect(listed).toEqual(["up: [a] b", "new: r1 [r2] r3", "listed: [c]"]);
    expect(shows).toBe(groupHref(made ?? ""));
    expect(theirs).toBe("[l]");
  });

  it("is all a window that came up for it lists", () => {
    expect(
      receiving(SIDE, { isWindowOfItsOwn: true, kind: "new" }).listed,
    ).toEqual(["new: r1 [r2] r3"]);
  });

  it("goes nowhere once its split has closed to one side", () => {
    expect(
      receiving(splitSideKey("a"), { index: 0, kind: "tabs", side: 0 }).listed,
    ).toEqual(["up: [a] b", "listed: [c]"]);
  });
});

describe("a whole group moved to another window from its menu", () => {
  it.each([
    ["leaves this window's list once it has landed", "losesTab", ["up"]],
    ["stays where it is when that window has gone", "none", ["up", "listed"]],
  ])("%s", async (_what, kind, listed) => {
    moveTab.mockReset().mockResolvedValue({ kind });
    const { moves, store } = windowListing();

    await act(async () => {
      moves().groupToWindow("listed", "other");
      await Promise.resolve();
    });

    expect(moveTab).toHaveBeenCalledExactlyOnceWith({
      isOnlyTab: false,
      moving: {
        pages: [],
        tab: { id: wholeGroupKey("listed"), pathname: groupHref("listed") },
      },
      to: { id: "other", kind: "window" },
    });
    await vi.waitFor(() => {
      expect(store.get(windowTabGroupsAtom)).toEqual(listed);
    });
  });
});
