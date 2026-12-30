import { type DrawnIn } from "@/shared/kept-state";
import { fileHref } from "@/shared/computer-href";
import { TabIdSchema } from "@/shared/tabs";
import { closeTabGroup } from "@/shared/tabs-model";
import {
  type AgentTabAnswer,
  type AgentTabAsk,
  type AgentTabTold,
} from "@/shared/window/agent-tab-ask";
import { groupLayoutOf } from "@/shared/window/tab-model";
import { groupHref } from "@/shared/window/window-href";
import {
  browserTargetOf,
  ChatIdSchema,
  type Refused,
  StoreId,
  type TabAct,
  type WindowTabAnswer,
} from "@instrument-org/workspace/client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHAT_TAB,
  GROUP,
  LEFT_PAGE,
  OTHER_BEHIND,
  OTHER_GROUP,
  OTHER_UP,
  RIGHT_BEHIND,
  RIGHT_UP,
  seedSplitWindow,
  type SplitWindow,
  WINDOW_TAB,
} from "@/tests/split-window";
import { useTabAskAnswers } from "./answer-tab-asks";
import { seedAppTabsAtom } from "./app-tabs";
import { type BrowserTabsHandle } from "./browser-tabs";
import { groupLeadFileOf, groupTitleOf } from "./group-leads";
import { seedWindowTabGroupsAtom, windowTabGroupsAtom } from "./open-groups";
import { taskHref } from "./tab-location";
import {
  seedWindowTabsAtom,
  useWindowTabs,
  useWindowTabsChange,
  windowTabsAtom,
} from "./window-tabs";

const spies = {
  groupTabs: vi.fn((_ids: readonly string[]) => "group_made"),
  moveTabs: vi.fn(
    (_ids: readonly string[], _group: string, _placing?: unknown) => {},
  ),
  newWindow: vi.fn(
    (
      _moving: { group: string } | { tabs: readonly string[] },
    ): Promise<Refused | { group: string }> =>
      Promise.resolve({ group: "group_made" }),
  ),
  reopenClosed: vi.fn(),
};

/** What main says with an ask of the windows' groups, as a test has them. */
const openWindows = {
  /** Why this window is out of sight. */
  outOfSightHere: undefined as "hidden" | "minimized" | undefined,
  /** The tab group another open window shows, where one does. */
  shownElsewhere: undefined as string | undefined,
  /** The tab group this window shows. */
  shownHere: GROUP,
};

/** Main's end of the window's tabs: what it tells the window, and what the window sends back. */
const main = {
  answered: vi.fn((_id: string, _answer: AgentTabAnswer) => {}),
  asked: 0,
  ask: (ask: Partial<AgentTabAsk> & Pick<AgentTabAsk, "action">) => {
    main.asked += 1;
    const id = `ask-${main.asked.toString()}`;
    main.tell({
      ...fileOf(ask.action),
      deadline: Date.now() + 60_000,
      id,
      windows: [
        {
          groups: [GROUP, OTHER_GROUP],
          isThisWindow: true,
          ...(openWindows.outOfSightHere === undefined
            ? {}
            : { outOfSight: openWindows.outOfSightHere }),
          shown: openWindows.shownHere,
        },
        ...(openWindows.shownElsewhere === undefined
          ? []
          : [
              {
                groups: [openWindows.shownElsewhere],
                isThisWindow: false,
                shown: openWindows.shownElsewhere,
              },
            ]),
      ],
      ...ask,
    });
    return id;
  },
  tell: (_told: AgentTabTold) => {},
};

/** Where the path an action names is, every one being where the agent says. */
function fileOf(action: AgentTabAsk["action"]): Pick<AgentTabAsk, "file"> {
  const path =
    action.kind === "handOver"
      ? action.path
      : "target" in action && action.target.kind === "path"
        ? action.target.path
        : undefined;
  return path === undefined ? {} : { file: { isFolder: false, path } };
}

/** Has the window do what an agent asks, and waits for its answer. */
async function answerTo(
  action: AgentTabAsk["action"],
  more: Omit<Partial<AgentTabAsk>, "action"> = {},
): Promise<Partial<Refused> & WindowTabAnswer> {
  const id = main.ask({ action, ...more });
  await waitFor(() => {
    expect(main.answered).toHaveBeenCalledWith(id, expect.anything());
  });
  return main.answered.mock.calls.find(([of]) => of === id)?.[1] ?? {};
}

beforeEach(() => {
  vi.clearAllMocks();
  openWindows.outOfSightHere = undefined;
  openWindows.shownElsewhere = undefined;
  openWindows.shownHere = GROUP;
  window.api.agentTabs = {
    answer: main.answered,
    onTold: (listener) => {
      main.tell = listener;
      return () => {
        main.tell = () => {};
      };
    },
  };
});

/** A window on two sides (`seedSplitWindow`) that answers what agents ask. */
function windowOnTwoSides({
  browser = null,
  ...tabs
}: { browser?: BrowserTabsHandle | null } & SplitWindow = {}) {
  const store = createStore();
  const { result } = renderHook(
    () => {
      const windowTabs = useWindowTabs();
      const names = { appsBySlug: new Map(), chatTitles: new Map() };
      useTabAskAnswers({
        browser,
        groupTabs: spies.groupTabs,
        groupTitle: (layout, held) => ({
          file: groupLeadFileOf(layout, held),
          title: groupTitleOf(layout, held, names) ?? "",
        }),
        isOpen: true,
        moveTabs: spies.moveTabs,
        newWindow: spies.newWindow,
        reopenClosed: spies.reopenClosed,
        titleOf: (tab) => tab.id,
        windowTabs,
      });
      return { change: useWindowTabsChange(), windowTabs };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    },
  );
  act(() => {
    seedSplitWindow(store, tabs);
  });
  return { result, store };
}

describe("an agent showing a tab already open", () => {
  it("brings it up on the other side, the keyboard staying with the person", async () => {
    const { result, store } = windowOnTwoSides();
    expect(await answerTo({ kind: "show", tabId: RIGHT_BEHIND })).toEqual({
      tabId: RIGHT_BEHIND,
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.focused).toBe(0);
    expect(layout.sides.map((side) => side.up)).toEqual([
      CHAT_TAB,
      RIGHT_BEHIND,
    ]);
    expect(store.get(windowTabsAtom).activeByGroup[GROUP]).toBe(CHAT_TAB);
  });

  it("leaves one on the keyboard's own side behind the tab the person is in", async () => {
    const { result } = windowOnTwoSides();
    expect(await answerTo({ kind: "show", tabId: LEFT_PAGE })).toEqual({
      tabId: LEFT_PAGE,
      unshown: true,
    });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.sides.map((side) => side.up)).toEqual([CHAT_TAB, RIGHT_UP]);
  });

  it("brings one on the keyboard's own side up over their tab when asked to", async () => {
    const { result } = windowOnTwoSides();
    expect(
      await answerTo({ front: true, kind: "show", tabId: LEFT_PAGE }),
    ).toEqual({ tabId: LEFT_PAGE });
    const layout = result.current.windowTabs.layoutOf(GROUP);
    expect(layout.focused).toBe(0);
    expect(layout.sides.map((side) => side.up)).toEqual([LEFT_PAGE, RIGHT_UP]);
  });

  // Main gives a page with no tab its tab just before it asks.
  it("finds one main made a moment ago, before the window draws it", async () => {
    const { store } = windowOnTwoSides();
    const id = StoreId.newTabId();
    const state = store.get(windowTabsAtom);
    store.set(seedWindowTabsAtom, {
      ...state,
      tabs: [...state.tabs, { group: GROUP, id, kind: "page", openedAt: 7 }],
    });
    expect(await answerTo({ kind: "show", tabId: id })).toEqual({
      tabId: id,
      unshown: true,
    });
  });
});

// `window show` and `window wait` ask `show`; an agent's first click or
// typing in a page asks `bringAcross`. The chat's tab is the one up on the
// left, with LEFT_PAGE behind it there.
describe("a tab behind the chat on its own side", () => {
  it.each<[string, "bringAcross" | "show", boolean, unknown[] | undefined]>([
    [
      "shown, chat alone: across",
      "show",
      false,
      [[LEFT_PAGE], GROUP, { side: 1 }],
    ],
    ["shown, split: across", "show", true, [[LEFT_PAGE], GROUP, { side: 1 }]],
    [
      "acted in, chat alone: across",
      "bringAcross",
      false,
      [[LEFT_PAGE], GROUP, { side: 1 }],
    ],
    ["acted in, split: where it is", "bringAcross", true, undefined],
  ])("%s", async (_label, kind, isSplit, moved) => {
    windowOnTwoSides({ isSplit });
    expect(
      await answerTo({ kind, tabId: LEFT_PAGE }, { chatTab: CHAT_TAB }),
    ).toEqual({ tabId: LEFT_PAGE });
    expect(spies.moveTabs.mock.calls[0]).toEqual(moved);
  });
});

describe("an agent's asks after one that goes wrong", () => {
  it("are answered though the one before them is never done", async () => {
    vi.useFakeTimers();
    try {
      spies.newWindow.mockReturnValueOnce(new Promise(() => {}));
      windowOnTwoSides();
      main.ask({
        action: { group: OTHER_GROUP, kind: "newWindow", tabIds: [] },
      });
      const next = main.ask({ action: { kind: "show", tabId: RIGHT_BEHIND } });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(main.answered.mock.calls).toEqual([
        [next, { tabId: RIGHT_BEHIND }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("are answered though the one before them threw, which says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    spies.newWindow.mockRejectedValueOnce(new Error("no window"));
    windowOnTwoSides();
    const threw = main.ask({
      action: { group: OTHER_GROUP, kind: "newWindow", tabIds: [] },
    });
    expect(await answerTo({ kind: "show", tabId: RIGHT_BEHIND })).toEqual({
      tabId: RIGHT_BEHIND,
    });
    expect(main.answered).toHaveBeenCalledWith(threw, {
      refused: "the window could not do that.",
    });
  });
});

describe("an agent's ask nobody waits for any more", () => {
  it.each<[string, () => void]>([
    [
      "its deadline passed",
      () => {
        main.ask({
          action: { kind: "show", tabId: RIGHT_BEHIND },
          deadline: Date.now() - 1,
        });
      },
    ],
    [
      "main took it back while the one before it was under way",
      () => {
        main.ask({
          action: { group: OTHER_GROUP, kind: "newWindow", tabIds: [] },
        });
        main.tell({
          withdrawn: main.ask({
            action: { kind: "show", tabId: RIGHT_BEHIND },
          }),
        });
      },
    ],
  ])(
    "moves no tab when %s, and the next is acted on",
    async (_label, askLate) => {
      const { result } = windowOnTwoSides();
      askLate();
      const late = `ask-${main.asked.toString()}`;
      expect(await answerTo({ kind: "restore", tabId: "tab_gone" })).toEqual({
        refused: "no tab tab_gone is open.",
      });
      expect(main.answered).not.toHaveBeenCalledWith(late, expect.anything());
      expect(result.current.windowTabs.layoutOf(GROUP).sides[1]?.up).toBe(
        RIGHT_UP,
      );
    },
  );
});

describe("an agent's list while the window is out of sight", () => {
  it("says so for the group it shows, and not for the others", async () => {
    windowOnTwoSides();
    openWindows.outOfSightHere = "minimized";
    const answer = await answerTo({ group: GROUP, kind: "list" });
    expect(answer).toMatchObject({
      read: { layout: { outOfSight: "minimized" } },
      windows: [
        {
          groups: [
            { group: { id: GROUP }, outOfSight: "minimized" },
            expect.not.objectContaining({ outOfSight: expect.anything() }),
          ],
        },
      ],
    });
  });
});

/** A chat whose agent opened pages the tests list. */
const PAGES_CHAT = ChatIdSchema.parse("2026-11-30-sign-in");

describe("an agent and the window's other tab groups", () => {
  it("lists every group of the window, the one not on screen marked so", async () => {
    windowOnTwoSides();
    const { windows } = await answerTo({ kind: "list" });
    expect(
      windows?.map((window) => ({
        groups: window.groups.map((group) => [group.group.id, group.isShown]),
        isThisWindow: window.isThisWindow,
      })),
    ).toEqual([
      {
        groups: [
          [GROUP, undefined],
          [OTHER_GROUP, false],
        ],
        isThisWindow: true,
      },
    ]);
  });

  it("lists pinned groups first, with each group's pin, project and last showing", async () => {
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
        pinned: true,
        project: "project_launch",
        shownAt: 5000,
      });
    });
    const { windows } = await answerTo({ kind: "list" });
    expect(
      windows?.[0]?.groups.map(({ group, pinned, project, shownAt }) => ({
        group,
        pinned,
        project,
        shownAt,
      })),
    ).toEqual([
      {
        group: { id: OTHER_GROUP },
        pinned: true,
        project: "project_launch",
        shownAt: 5000,
      },
      { group: { id: GROUP } },
    ]);
  });

  it("answers a chat in no group with the page tabs its agents opened, and no pages of a group", async () => {
    windowOnTwoSides({
      noGroup: [{ id: "tab_no_tab", openedBy: PAGES_CHAT }],
      up: {
        id: CHAT_TAB,
        kind: "page",
        openedAt: 0,
        openedBy: PAGES_CHAT,
      },
    });
    const answer = await answerTo({ kind: "list" }, { chatId: PAGES_CHAT });
    expect(answer.opened?.map(({ id }) => id)).toEqual([CHAT_TAB]);
    expect(answer.pages).toBeUndefined();
  });

  it("titles each group as its sidebar row does, by the tab held for it", async () => {
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
        lead: OTHER_BEHIND,
      });
    });
    const { windows } = await answerTo({ kind: "list" });
    expect(windows?.[0]?.groups.map(({ title }) => title)).toEqual([
      "New Tab",
      "example.com/behind",
    ]);
  });

  it("marks the pages using the microphone or camera, and those not reached", async () => {
    const [first, second] = [StoreId.newTabId(), StoreId.newTabId()];
    const { result } = windowOnTwoSides();
    act(() => {
      for (const id of [first, second]) {
        result.current.change("openPageTab", {
          behind: false,
          into: OTHER_GROUP,
          newTab: false,
          page: { id, openedAt: 6 },
          show: false,
        });
      }
    });
    const { windows } = await answerTo(
      { kind: "list" },
      {
        pageMarks: {
          unreached: [browserTargetOf(first)],
          using: [
            {
              camera: false,
              microphone: true,
              paused: true,
              targetId: browserTargetOf(second),
            },
          ],
        },
      },
    );
    expect(windows?.[0]?.groups.map(({ marks }) => marks)).toEqual([
      undefined,
      {
        [first]: { failed: true },
        [second]: {
          using: { camera: false, microphone: true, paused: true },
        },
      },
    ]);
  });

  // The workspace reads both as it takes the answer (`listed-windows.ts`).
  it("names the file a group goes by, and the task each task's tab stands on", async () => {
    const chat = ChatIdSchema.parse("2026-11-26-plans");
    const task = StoreId.newSessionId();
    const plan = "/Users/mac-user/plan.md";
    const { result } = windowOnTwoSides();
    act(() => {
      for (const [id, href] of [
        [OTHER_UP, fileHref(plan)],
        [OTHER_BEHIND, taskHref(task, chat)],
      ] as const) {
        result.current.windowTabs.replace(id, {
          group: OTHER_GROUP,
          href,
          id,
          kind: "screen",
        });
      }
    });
    expect(await answerTo({ kind: "list" })).toMatchObject({
      leadFiles: { [OTHER_GROUP]: plan },
      taskTabs: { [OTHER_BEHIND]: { chat, task } },
    });
  });

  it("brings up a tab in a group not on screen without switching the window to it", async () => {
    const { result } = windowOnTwoSides();
    await answerTo({ kind: "show", tabId: OTHER_BEHIND });
    expect(result.current.windowTabs.groupOnScreen).toBe(GROUP);
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_BEHIND,
    );
  });

  it("leaves a tab behind the tab the person is working in, in a group another window shows", async () => {
    const { result } = windowOnTwoSides();
    openWindows.shownElsewhere = OTHER_GROUP;
    expect(await answerTo({ kind: "show", tabId: OTHER_BEHIND })).toEqual({
      tabId: OTHER_BEHIND,
      unshown: true,
    });
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_UP,
    );
  });

  it("opens into another group without switching the window to it", async () => {
    const { result, store } = windowOnTwoSides();
    const answer = await answerTo({
      group: OTHER_GROUP,
      kind: "open",
      show: true,
      target: { address: "instrument://app/github", kind: "app" },
    });
    const opened = store
      .get(windowTabsAtom)
      .tabs.find((tab) => tab.id === answer.tabId);
    expect(opened?.group).toBe(OTHER_GROUP);
    expect(result.current.windowTabs.groupOnScreen).toBe(GROUP);
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      opened?.id,
    );
  });

  it("opens into a named group another window shows behind what is up there", async () => {
    const { result } = windowOnTwoSides();
    openWindows.shownElsewhere = OTHER_GROUP;
    const answer = await answerTo({
      group: OTHER_GROUP,
      kind: "open",
      show: true,
      target: { address: "instrument://app/github", kind: "app" },
    });
    expect(answer).toMatchObject({ behind: true });
    expect(result.current.windowTabs.layoutOf(OTHER_GROUP).sides[0]?.up).toBe(
      OTHER_UP,
    );
  });

  it("opens into a named group on screen behind what is up there, or up when asked to", async () => {
    const { result } = windowOnTwoSides();
    const open = {
      group: GROUP,
      kind: "open",
      show: true,
      target: { address: "instrument://app/github", kind: "app" },
    } as const;
    const behind = await answerTo(open);
    expect(behind).toMatchObject({ behind: true });
    expect(result.current.windowTabs.layoutOf(GROUP).sides[0]?.up).toBe(
      CHAT_TAB,
    );
    const front = await answerTo({ ...open, front: true });
    expect(front).toMatchObject({ behind: false });
    expect(result.current.windowTabs.layoutOf(GROUP).sides[0]?.up).toBe(
      front.tabId,
    );
  });

  it.each([false, true])(
    "leaves the tabs of a group another window shows, pinned %s",
    async (pinned) => {
      const { result, store } = windowOnTwoSides();
      act(() => {
        store.set(seedWindowTabGroupsAtom, [GROUP]);
        result.current.windowTabs.setGroupOwn(OTHER_GROUP, {
          pinned: pinned ? true : undefined,
        });
      });
      const elsewhere = `tab ${OTHER_BEHIND} is in the tab group ${OTHER_GROUP}, which is open in another window;`;
      for (const action of [
        { group: GROUP, kind: "moveTabs", tabIds: [OTHER_BEHIND] },
        { kind: "groupTabs", tabIds: [LEFT_PAGE, OTHER_BEHIND] },
      ] as const) {
        expect(
          await answerTo({ ...action, tabIds: [...action.tabIds] }),
        ).toEqual({
          refused: `${elsewhere} it moves only from its own window.`,
        });
      }
      expect(spies.moveTabs).not.toHaveBeenCalled();
      expect(spies.groupTabs).not.toHaveBeenCalled();
    },
  );

  it("steps a tab back and forward between what it showed, as its arrows do", async () => {
    const { result } = windowOnTwoSides();
    // A page's id is one its guest can be found by.
    const page = StoreId.newTabId();
    act(() => {
      result.current.windowTabs.replace(RIGHT_BEHIND, {
        group: GROUP,
        id: page,
        kind: "page",
        openedAt: 3,
        past: [{ href: "/apps", kind: "screen", visitId: "tab_apps" }],
        side: 1,
      });
    });
    const tabs = () =>
      result.current.windowTabs.allTabs
        .filter((tab) => tab.side === 1)
        .map((tab) => `${tab.id} ${tab.kind}`);

    // The tab goes by the one id it had throughout.
    expect(
      await answerTo({ direction: "back", kind: "step", tabId: page }),
    ).toEqual({ stepped: "tab", tabId: page });
    expect(tabs()).toEqual([`${RIGHT_UP} page`, `${page} screen`]);
    expect(
      await answerTo({ direction: "forward", kind: "step", tabId: page }),
    ).toEqual({ stepped: "tab", tabId: page });
    expect(tabs()).toEqual([`${RIGHT_UP} page`, `${page} page`]);
    expect(
      await answerTo({ direction: "forward", kind: "step", tabId: page }),
    ).toEqual({
      refused: `tab ${page} has nothing to go forward to.`,
    });
  });
});

describe("an agent's change to the tab the person is working in", () => {
  const CHAT = ChatIdSchema.parse("2026-12-09-pricing");
  const PERSONS = StoreId.newTabId();
  const theirs = { id: PERSONS, kind: "page" as const, openedAt: 0 };
  const moveOut = (anyway?: true): TabAct => ({
    ...(anyway ? { anyway } : {}),
    group: OTHER_GROUP,
    kind: "moveTabs",
    tabIds: [PERSONS],
  });
  const changes: [string, (anyway?: true) => TabAct][] = [
    [
      "a step back",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        direction: "back",
        kind: "step",
        tabId: PERSONS,
      }),
    ],
    [
      "a page shown in its place",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        kind: "replace",
        tabId: PERSONS,
        target: { kind: "page", url: "https://example.com/plans" },
      }),
    ],
    ["a move out of its group", moveOut],
    [
      "a new group of it",
      (anyway) => ({
        ...(anyway ? { anyway } : {}),
        kind: "groupTabs",
        tabIds: [PERSONS],
      }),
    ],
  ];
  const ask = (action: TabAct) => answerTo(action, { chatId: CHAT });

  it.each(changes)("leaves it as it is for %s", async (_label, action) => {
    const { result } = windowOnTwoSides({ up: theirs });
    const before = result.current.windowTabs.allTabs;
    expect(await ask(action())).toEqual({
      workedIn: PERSONS,
    });
    expect(result.current.windowTabs.allTabs).toEqual(before);
    expect(spies.moveTabs).not.toHaveBeenCalled();
    expect(spies.groupTabs).not.toHaveBeenCalled();
  });

  it.each(changes)(
    "acts on it for %s when asked to anyway",
    async (_label, action) => {
      windowOnTwoSides({ up: theirs });
      expect(await ask(action(true))).not.toHaveProperty("workedIn");
    },
  );

  it("acts on the chat's own page the person never used", async () => {
    windowOnTwoSides({ up: { ...theirs, openedBy: CHAT } });
    expect(await ask(moveOut())).not.toHaveProperty("workedIn");
    expect(spies.moveTabs).toHaveBeenCalled();
  });

  it("acts on a tab the keyboard is on only in a group a window shows", async () => {
    windowOnTwoSides();
    const move: TabAct = {
      group: GROUP,
      kind: "moveTabs",
      tabIds: [OTHER_UP],
    };
    expect(await ask(move)).toEqual({});
    openWindows.shownElsewhere = OTHER_GROUP;
    expect(await ask(move)).toEqual({
      workedIn: OTHER_UP,
    });
  });

  it.each(["minimized", "hidden"] as const)(
    "acts on it while the only window showing its group is %s",
    async (outOfSight) => {
      windowOnTwoSides({ up: theirs });
      openWindows.outOfSightHere = outOfSight;
      expect(await ask(moveOut())).not.toHaveProperty("workedIn");
      expect(spies.moveTabs).toHaveBeenCalled();
    },
  );

  it("acts on a tab behind the one the person is working in", async () => {
    windowOnTwoSides({ up: theirs });
    expect(
      await ask({ group: OTHER_GROUP, kind: "moveTabs", tabIds: [LEFT_PAGE] }),
    ).toEqual({});
  });
});

describe("an agent tidying tabs and reading History", () => {
  it("makes a group of tabs it names, and refuses a tab that is not open", async () => {
    windowOnTwoSides();
    expect(
      await answerTo({ kind: "groupTabs", tabIds: [OTHER_UP, LEFT_PAGE] }),
    ).toEqual({ group: "group_made" });
    expect(spies.groupTabs).toHaveBeenCalledWith([OTHER_UP, LEFT_PAGE]);
    expect(await answerTo({ kind: "groupTabs", tabIds: ["tab_gone"] })).toEqual(
      { refused: "no tab tab_gone is open." },
    );
  });

  it.each([
    ["no window shows", OTHER_GROUP, undefined, false],
    ["this window shows", GROUP, undefined, true],
    ["another window shows", OTHER_GROUP, OTHER_GROUP, true],
  ])(
    "moves tabs into a group %s, saying whether it is on screen",
    async (_label, group, shownElsewhere, isOnScreen) => {
      windowOnTwoSides();
      openWindows.shownElsewhere = shownElsewhere;
      const moving = group === GROUP ? OTHER_BEHIND : LEFT_PAGE;
      await answerTo({ group, kind: "moveTabs", tabIds: [moving] });
      expect(spies.moveTabs).toHaveBeenCalledWith([moving], group, {
        isOnScreen,
      });
    },
  );

  it("puts a group, or tabs, in a window of their own", async () => {
    windowOnTwoSides();
    await answerTo({ group: OTHER_GROUP, kind: "newWindow", tabIds: [] });
    expect(
      await answerTo({ kind: "newWindow", tabIds: [LEFT_PAGE, LEFT_PAGE] }),
    ).toEqual({ group: "group_made" });
    expect(await answerTo({ kind: "newWindow", tabIds: ["tab_gone"] })).toEqual(
      { refused: "no tab tab_gone is open." },
    );
    expect(spies.newWindow.mock.calls).toEqual([
      [{ group: OTHER_GROUP }],
      [{ tabs: [LEFT_PAGE] }],
    ]);
  });

  it("moves a file's tab by the page it draws", async () => {
    const page = StoreId.newTabId();
    const { result } = windowOnTwoSides();
    act(() => {
      result.current.change("openPageTab", {
        behind: false,
        drawnIn: { tab: LEFT_PAGE },
        newTab: false,
        page: { id: page, openedAt: 6 },
        show: false,
      });
    });
    await answerTo({ group: OTHER_GROUP, kind: "moveTabs", tabIds: [page] });
    expect(spies.moveTabs).toHaveBeenCalledWith([LEFT_PAGE], OTHER_GROUP, {
      isOnScreen: false,
    });
  });

  it("moves tabs onto a side and beside a tab", async () => {
    windowOnTwoSides();
    const asks = [
      { kind: "moveTabs", side: "right", tabIds: [LEFT_PAGE] },
      { kind: "moveTabs", side: "left", tabIds: [OTHER_BEHIND] },
      {
        group: GROUP,
        kind: "moveTabs",
        side: "left",
        tabIds: [OTHER_UP, OTHER_UP],
      },
      {
        kind: "moveTabs",
        place: { anchor: RIGHT_UP, where: "before" },
        tabIds: [OTHER_UP],
      },
    ] as const;
    for (const ask of asks) {
      expect(await answerTo({ ...ask, tabIds: [...ask.tabIds] })).toEqual({});
    }
    expect(spies.moveTabs.mock.calls).toEqual([
      [[LEFT_PAGE], GROUP, { side: 1 }],
      [[OTHER_BEHIND], OTHER_GROUP, { side: 0 }],
      [[OTHER_UP], GROUP, { side: 0 }],
      [[OTHER_UP], GROUP, { place: { anchor: RIGHT_UP, where: "before" } }],
    ]);
  });

  it.each([
    [
      "a side that leaves the other with no tab",
      {
        side: "right",
        tabIds: [CHAT_TAB, LEFT_PAGE],
      },
      "that leaves no tab on the other side, so there is nothing to put them beside.",
    ],
    [
      "a side of a group that is all of them",
      { side: "right", tabIds: [OTHER_UP, OTHER_BEHIND] },
      "that leaves no tab on the other side, so there is nothing to put them beside.",
    ],
    [
      "a side of no one group",
      { side: "right", tabIds: [OTHER_UP, LEFT_PAGE] },
      "those tabs are in different tab groups; name the group to put them in.",
    ],
    [
      "a place beside one of them",
      {
        place: { anchor: LEFT_PAGE, where: "after" },
        tabIds: [LEFT_PAGE],
      },
      "tab_left is one of the tabs to move; name another to put them beside.",
    ],
    [
      "a place beside a tab that is gone",
      { place: { anchor: "tab_gone", where: "after" }, tabIds: [LEFT_PAGE] },
      "no tab tab_gone is open.",
    ],
    [
      "a place beside a tab of another group",
      {
        group: GROUP,
        place: { anchor: OTHER_UP, where: "after" },
        tabIds: [LEFT_PAGE],
      },
      "tab tab_b_up is not in the tab group group_a.",
    ],
    [
      "a group that is gone",
      { group: "group_z", tabIds: [LEFT_PAGE] },
      "no tab group group_z is open.",
    ],
  ] as const)("refuses to move tabs to %s", async (_case, ask, error) => {
    windowOnTwoSides();
    const answer = await answerTo({
      kind: "moveTabs",
      ...ask,
      tabIds: [...ask.tabIds],
    });
    expect(answer).toEqual({ refused: error });
    expect(spies.moveTabs).not.toHaveBeenCalled();
  });

  it("places a group beside another in the sidebar, and refuses one listed apart", async () => {
    const { result, store } = windowOnTwoSides();
    const place = () =>
      answerTo({
        anchor: GROUP,
        group: OTHER_GROUP,
        kind: "placeGroup",
        where: "before",
      });
    await place();
    expect(store.get(windowTabGroupsAtom)).toEqual([OTHER_GROUP, GROUP]);
    act(() => {
      result.current.windowTabs.setGroupOwn(GROUP, { pinned: true });
    });
    expect(await place()).toMatchObject({
      refused: expect.stringContaining("pin or unpin one first"),
    });
  });

  it("lists a closed group by the id its reopen takes, and reopens it", async () => {
    const { store } = windowOnTwoSides();
    act(() => {
      store.set(seedAppTabsAtom, (current) =>
        closeTabGroup(current, {
          id: TabIdSchema.parse("closed_1"),
          pathname: groupHref("group_old"),
          tabs: [
            {
              group: "group_old",
              href: "/settings/",
              id: "tab_old",
              kind: "screen",
            },
          ],
        }),
      );
    });
    const { history } = await answerTo({ kind: "history", limit: 10 });
    expect(history?.map(({ id, kind }) => [kind, id])).toEqual([
      ["closedGroup", "closed_1"],
    ]);
    await answerTo({ entry: "closed_1", kind: "reopenClosed" });
    expect(spies.reopenClosed).toHaveBeenCalledWith("closed_1", {
      byAgent: true,
    });
    // In a turn the person started, as their own reopen.
    act(() => {
      store.set(seedAppTabsAtom, (current) =>
        closeTabGroup(current, {
          id: TabIdSchema.parse("closed_2"),
          pathname: groupHref("group_old"),
          tabs: [
            {
              group: "group_old",
              href: "/settings/",
              id: "tab_old",
              kind: "screen",
            },
          ],
        }),
      );
    });
    await answerTo({
      entry: "closed_2",
      isPersonsTurn: true,
      kind: "reopenClosed",
    });
    expect(spies.reopenClosed).toHaveBeenLastCalledWith("closed_2", {});
    const refused = await answerTo({
      entry: "closed_nope",
      kind: "reopenClosed",
    });
    expect(refused.refused).toContain("nothing in History is closed_nope");
  });

  it("lists the chat's closes another window's list has, and no one else's", async () => {
    windowOnTwoSides();
    const { history } = await answerTo(
      { kind: "history", limit: 10 },
      {
        chatId: PAGES_CHAT,
        closedElsewhere: [
          {
            closedAt: 5,
            groupTab: {
              group: "group_far",
              id: "tab_far",
              kind: "page",
              openedAt: 0,
              openedBy: PAGES_CHAT,
              url: "https://example.com/far",
            },
            id: TabIdSchema.parse("closed_far"),
            pathname: groupHref("group_far"),
          },
          {
            closedAt: 6,
            groupTab: {
              group: "group_other",
              href: "/settings/",
              id: "tab_other",
              kind: "screen",
            },
            id: TabIdSchema.parse("closed_other"),
            pathname: groupHref("group_other"),
          },
        ],
      },
    );
    expect(history?.map((row) => row.id)).toEqual(["closed_far"]);
  });
});

// A tab on an HTML file is named by one id for its whole life, whether its
// page is drawn yet or not, and as it turns from a page into a file's tab;
// the page's own id, which an earlier build handed out, still names it.
describe("an agent naming a tab on an HTML file", () => {
  const REPORT = "/Users/mac-user/site/report.html";

  /** A window whose browser opens a file tab's page as the window does. */
  function windowWithPages({ up }: Pick<SplitWindow, "up"> = {}) {
    const opened: string[] = [];
    const window: { current?: ReturnType<typeof windowOnTwoSides> } = {};
    const browser = {
      openOrFocus: (url: string, options?: { drawnIn?: DrawnIn }) => {
        const id = StoreId.newTabId();
        opened.push(id);
        window.current?.result.current.change("openPageTab", {
          behind: false,
          ...(options?.drawnIn === undefined
            ? {}
            : { drawnIn: options.drawnIn }),
          newTab: false,
          page: { id, openedAt: 7, url },
          show: false,
        });
        return id;
      },
      restore: () => true,
    } as Partial<BrowserTabsHandle> as BrowserTabsHandle;
    window.current = windowOnTwoSides({
      browser,
      ...(up === undefined ? {} : { up }),
    });
    return { opened, ...window.current };
  }

  const fileTabOf = (store: ReturnType<typeof windowOnTwoSides>["store"]) =>
    store
      .get(windowTabsAtom)
      .tabs.find(
        (tab) => tab.kind === "screen" && tab.href === fileHref(REPORT),
      )?.id;

  const read = () => answerTo({ group: OTHER_GROUP, kind: "list" });

  it("answers an open, a list and a read with the file tab's id, and drives its page", async () => {
    const { opened, store } = windowWithPages();
    const open = await answerTo({
      group: OTHER_GROUP,
      kind: "open",
      show: false,
      target: { kind: "path", path: REPORT },
    });
    const file = fileTabOf(store);
    const [page] = opened;
    expect(file).toBeDefined();
    expect(page).toBeDefined();
    expect(open).toMatchObject({ tabId: file });
    const listed = await read();
    expect(listed.pages?.find((each) => each.id === file)).toMatchObject({
      id: file,
      targetId: page,
    });
    expect(
      listed.read?.layout.sides.flatMap((side) =>
        side.tabs.map((tab) => tab.id),
      ),
    ).toContain(file);
    expect(await answerTo({ kind: "read", tabId: file ?? "" })).toEqual({
      tabId: file,
      targetId: page,
    });
  });

  it("takes the page's id an earlier build handed out for the file tab, and answers with the file tab's", async () => {
    const { opened, store } = windowWithPages();
    await answerTo({
      group: OTHER_GROUP,
      kind: "open",
      show: false,
      target: { kind: "path", path: REPORT },
    });
    const file = fileTabOf(store);
    const [page = ""] = opened;
    for (const kind of ["show", "read", "restore"] as const) {
      expect(await answerTo({ kind, tabId: page })).toMatchObject({
        tabId: file,
      });
    }
  });

  it("keeps a page tab's id as an agent shows an HTML file in its place", async () => {
    const { store } = windowWithPages();
    const answer = await answerTo({
      kind: "replace",
      tabId: OTHER_BEHIND,
      target: { kind: "path", path: REPORT },
    });
    expect(answer).toMatchObject({ tabId: OTHER_BEHIND });
    expect(fileTabOf(store)).toBe(OTHER_BEHIND);
    const listed = await read();
    expect(
      listed.read?.layout.sides.flatMap((side) =>
        side.tabs.map((tab) => tab.id),
      ),
    ).toContain(OTHER_BEHIND);
  });

  it("keeps what the chat's own page was as its agent shows a file's screen in its place", async () => {
    const CHAT = ChatIdSchema.parse("2026-12-14-report");
    const NOTES = "/Users/mac-user/site/notes.md";
    const own = "tab_own_page";
    const { result } = windowWithPages({
      up: {
        id: own,
        kind: "page",
        openedAt: 1,
        openedBy: CHAT,
        shownToPerson: true,
      },
    });
    const answer = await answerTo(
      { kind: "replace", tabId: own, target: { kind: "path", path: NOTES } },
      { chatId: CHAT },
    );
    expect(answer).toMatchObject({ tabId: own });
    const shown = result.current.windowTabs.allTabs.find(
      (tab) => tab.kind === "screen" && tab.href === fileHref(NOTES),
    );
    expect(shown).toMatchObject({
      group: GROUP,
      openedBy: CHAT,
      shownToPerson: true,
    });
  });

  // `agent-browser open ./report.html` in a page tab turns it into the
  // file's tab, the guest going on as the page it draws.
  it("keeps a page tab's id as its page lands on an HTML file", async () => {
    const { result } = windowWithPages();
    const before = await read();
    act(() => {
      result.current.change("pageBecomesFile", {
        file: { href: fileHref(REPORT), id: StoreId.newTabId() },
        hosted: StoreId.newTabId(),
        page: OTHER_BEHIND,
      });
    });
    const after = await read();
    const ids = (listed: typeof before) =>
      listed.read?.layout.sides.map((side) => side.tabs.map((tab) => tab.id));
    expect(ids(after)).toEqual(ids(before));
    const pages = (listed: typeof before) =>
      listed.pages?.map(({ id, targetId }) => ({ id, targetId }));
    expect(pages(after)).toEqual(pages(before));
  });
});

describe("what a chat shows on the side the person is working on", () => {
  const CHAT = ChatIdSchema.parse("2026-12-08-trip");
  const ITINERARY = "/Users/mac-user/trip/itinerary.pdf";
  const open = {
    kind: "open",
    show: true,
    target: { kind: "path", path: ITINERARY },
  } as const;

  /** The person's keyboard on the right side, across from the chat's tab. */
  function windowWorkedInOnTheRight() {
    const window = windowOnTwoSides();
    act(() => {
      window.result.current.change("selectTab", RIGHT_UP);
    });
    const tabs = () =>
      window.store
        .get(windowTabsAtom)
        .tabs.filter((tab) => tab.group === GROUP)
        .map((tab) => tab.id);
    return { before: tabs(), store: window.store, tabs };
  }

  const answerFrom = (action: TabAct) =>
    answerTo(action, {
      chatId: CHAT,
      chatTab: CHAT_TAB,
    });

  it.each<[string, TabAct]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])("opens no tab for %s", async (_label, action) => {
    const { before, tabs } = windowWorkedInOnTheRight();
    expect(await answerFrom(action)).toEqual({
      unopened: true,
    });
    expect(tabs()).toEqual(before);
  });

  it("opens the file behind their tab when asked to", async () => {
    const { before, tabs } = windowWorkedInOnTheRight();
    const answer = await answerFrom({ ...open, behind: true });
    expect(answer).toMatchObject({ behind: true });
    expect(tabs()).toHaveLength(before.length + 1);
  });

  it("opens the file over their tab when asked to", async () => {
    const { before, tabs } = windowWorkedInOnTheRight();
    const answer = await answerFrom({ ...open, front: true });
    expect(answer).toMatchObject({ behind: false });
    expect(tabs()).toHaveLength(before.length + 1);
  });

  /** The window switched to another group, the chat's group left as it was. */
  function windowOnAnotherGroup(store: ReturnType<typeof createStore>) {
    openWindows.shownHere = OTHER_GROUP;
    act(() => {
      store.set(seedAppTabsAtom, {
        recentlyClosed: [],
        selectedId: WINDOW_TAB,
        tabs: [{ id: WINDOW_TAB, pathname: groupHref(OTHER_GROUP) }],
      });
    });
  }

  it.each<[string, TabAct]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])(
    "opens no tab for %s in the group another window shows",
    async (_label, action) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      windowOnAnotherGroup(store);
      openWindows.shownElsewhere = GROUP;
      expect(await answerFrom(action)).toEqual({
        unopened: true,
      });
      expect(tabs()).toEqual(before);
    },
  );

  it.each<[string, TabAct]>([
    ["a file it shows", open],
    ["a file its reply hands over", { kind: "handOver", path: ITINERARY }],
  ])(
    "brings %s up over their tab in a group no window shows, the keyboard staying there",
    async (_label, action) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      windowOnAnotherGroup(store);
      const answer = await answerFrom(action);
      expect(answer).toMatchObject({ behind: false });
      const made = tabs().find((id) => !before.includes(id));
      expect(made).toBeDefined();
      expect(groupLayoutOf(store.get(windowTabsAtom), GROUP)).toMatchObject({
        focused: 1,
        sides: [{}, { up: made }],
      });
    },
  );

  it.each(["minimized", "hidden"] as const)(
    "brings a file it shows up over their tab while the only window showing the group is %s",
    async (outOfSight) => {
      const { before, store, tabs } = windowWorkedInOnTheRight();
      openWindows.outOfSightHere = outOfSight;
      expect(await answerFrom(open)).toMatchObject({ behind: false });
      const made = tabs().find((id) => !before.includes(id));
      expect(groupLayoutOf(store.get(windowTabsAtom), GROUP)).toMatchObject({
        focused: 1,
        sides: [{}, { up: made }],
      });
    },
  );

  it("brings a tab up by its id over their tab while the window is minimized", async () => {
    windowWorkedInOnTheRight();
    openWindows.outOfSightHere = "minimized";
    expect(
      await answerFrom({ kind: "show", tabId: LEFT_PAGE }),
    ).not.toHaveProperty("unshown");
  });

  it("leaves a tab of a side made across from the chat behind their tab there", async () => {
    // The chat is up on the left with LEFT_PAGE behind it, which a show
    // moves across to the right, where the person is working.
    windowWorkedInOnTheRight();
    spies.moveTabs.mockClear();
    expect(await answerFrom({ kind: "show", tabId: LEFT_PAGE })).toEqual({
      tabId: LEFT_PAGE,
      unshown: true,
    });
    expect(spies.moveTabs).not.toHaveBeenCalled();
  });
});
