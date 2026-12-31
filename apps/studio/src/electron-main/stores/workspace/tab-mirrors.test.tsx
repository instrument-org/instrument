import { visitIdOf } from "@/shared/window/tab-history";
import { NEW_TAB_HREF } from "@/shared/window/window-tab";
import { NO_CHAT_TAB } from "@/shared/window/agent-opens";
import { groupOfHref } from "@/client/components/window/app-tabs";
import {
  closedTabsOf,
  MAX_RECENTLY_CLOSED,
} from "@/shared/window/closed-entry";
import {
  keptOf as keptOfClosing,
  reopeningOf,
  withGroupClosed,
  withSideClosed,
  withTabClosed,
} from "@/shared/window/closed-tabs";
import { upkeptList } from "@/client/components/window/tab-groups";
import {
  type TabGroupListCommand,
  tabGroupListCommand,
} from "@/shared/window/tab-group-list-ops";
import { joinTabGroups, splitTabGroups } from "@/shared/window/tab-members";
import {
  groupLayoutOf,
  reopenedTab,
  sideIndexOf,
  tabsIn,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { type TabCommand } from "@/shared/window/tab-ops";
import { groupHref } from "@/shared/window/window-href";
import { emptyTabsModel } from "@/shared/tabs-model";
import { type AppTabCommand, appTabCommand } from "@/shared/window/app-tab-ops";
import {
  APP_TABS_KEY,
  KEPT_STATE_CHANNEL,
  type KeptFile,
  type KeptSnapshot,
  keptTabGroupsOf,
  TAB_GROUPS_KEY,
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { neighborAt, type TabId, type TabsModel } from "@/shared/tabs";
import fc from "fast-check";
import { createStore } from "jotai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { type ChatId, StoreId } from "@instrument-org/workspace/schemas";

import { workingTabOf } from "@/shared/working-tab";

import { agentGroupChange } from "./agent-group-changes";
import {
  agentPageInNamedGroup,
  agentPageOpen,
  chatGroupGiven,
  groupsWorkedIn,
  tablessPagePlace,
} from "./agent-page-opens";
import { agentCloseOnList, agentTabClose } from "./agent-tab-closes";
import { type ClosedEntry, closedListOf } from "./closed-list";
import { changesOfAsk, outcomeOfAsk, tabMembersIn } from "./tab-service";

// A window's modules load again for each page, and the RPC client would
// open a channel each time, holding every copy; nothing here calls it.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

/**
 * Two windows and an agent changing the tabs at once, every message on its
 * way for as long as the sequence holds it: each window shows its own asks
 * at once over what main last told it, main applies every ask in the order
 * it arrives, and once everything has arrived each window shows what main
 * keeps. The windows are the real `window-tabs.ts`, one module each, and
 * main is `changesOfAsk` over the kept members as `serve-tab-asks.ts` runs it.
 * The agent also opens pages beside its chat's tab and gives a page it made
 * its tab, each as main answers it (`agentPageOpen`), then marked as its own,
 * with no window open as well, where a chat with no tab is given a group of
 * its own (`chatGroupGiven`), and closes tabs and groups as main makes the
 * close (`agentTabClose`). With a window open it also opens pages into a group it
 * names (`agentPageInNamedGroup`), and joins a group's sides, pins it and
 * names it (`agentGroupChange`), each as main makes the change. Apart from
 * those sequences, an agent whose chat's group only a closed window lists
 * opens its page there (`groupsWorkedIn`), which that window shows as it
 * comes back, and is listed by its tab there.
 */

const GROUPS = ["group:a", "group:b"] as const;
const PREFIX = `${WINDOW_TABS_KEY}/`;
const WINDOWS = ["first", "second"] as const;
type WindowName = (typeof WINDOWS)[number];

const commandArb = fc.oneof(
  fc.record({
    group: fc.nat(1),
    op: fc.constant("openScreen" as const),
    select: fc.boolean(),
  }),
  fc.record({ group: fc.nat(1), op: fc.constant("addPages" as const) }),
  fc.record({ op: fc.constant("closeTab" as const), tab: fc.nat(20) }),
  fc.record({ op: fc.constant("pickTab" as const), tab: fc.nat(20) }),
  fc.record({ op: fc.constant("raiseTab" as const), tab: fc.nat(20) }),
  fc.record({
    group: fc.nat(1),
    index: fc.nat(6),
    op: fc.constant("moveTabTo" as const),
    side: fc.constantFrom(0 as const, 1 as const),
    split: fc.boolean(),
    tab: fc.nat(20),
  }),
  fc.record({ group: fc.nat(1), op: fc.constant("joinSides" as const) }),
  fc.record({
    group: fc.nat(1),
    op: fc.constant("closeSide" as const),
    side: fc.constantFrom(0 as const, 1 as const),
  }),
  fc.record({
    group: fc.nat(1),
    op: fc.constant("withGroupOwn" as const),
    pinned: fc.boolean(),
  }),
);

type Asking = typeof commandArb extends fc.Arbitrary<infer T> ? T : never;

/** The chat whose agent opens pages, with a tab in each group of the start. */
const CHAT = "chat-a" as ChatId;

/** A chat with no tab at the start, which with no window open is given a group of its own. */
const CHAT_WITH_NO_TAB = "chat-b" as ChatId;

/** What the agent asks that main answers itself, by the kind of the ask. */
const agentAskArb = fc.oneof(
  fc.record({
    chat: fc.constantFrom(CHAT, CHAT_WITH_NO_TAB),
    isWindowOpen: fc.boolean(),
    kind: fc.constant("open" as const),
    show: fc.boolean(),
  }),
  fc.record({
    chat: fc.constantFrom(CHAT, CHAT_WITH_NO_TAB),
    isWindowOpen: fc.boolean(),
    kind: fc.constant("adopt" as const),
  }),
  fc.record({ kind: fc.constant("close" as const), tab: fc.nat(20) }),
  fc.record({ group: fc.nat(1), kind: fc.constant("closeGroup" as const) }),
  fc.record({
    group: fc.nat(1),
    isOnScreen: fc.boolean(),
    kind: fc.constant("openInGroup" as const),
  }),
  fc.record({ group: fc.nat(1), kind: fc.constant("joinSides" as const) }),
  fc.record({
    group: fc.nat(1),
    kind: fc.constant("pinGroup" as const),
    pinned: fc.boolean(),
  }),
  fc.record({
    group: fc.nat(1),
    kind: fc.constant("nameGroup" as const),
    name: fc.option(fc.constantFrom("Trip", " Work  ")),
  }),
);

const stepArb = fc.oneof(
  fc.record({
    ask: commandArb,
    kind: fc.constant("window" as const),
    window: fc.constantFrom(...WINDOWS),
  }),
  fc.record({ ask: commandArb, kind: fc.constant("agent" as const) }),
  fc.record({ ask: agentAskArb, kind: fc.constant("agentAsk" as const) }),
  fc.record({
    kind: fc.constant("toMain" as const),
    window: fc.constantFrom(...WINDOWS),
  }),
  fc.record({
    kind: fc.constant("toWindow" as const),
    window: fc.constantFrom(...WINDOWS),
  }),
);

type Step = typeof stepArb extends fc.Arbitrary<infer T> ? T : never;

/** A command made from what its asker sees: a tab picked from the tabs it shows, a fresh id where one is made. */
function commandOf(
  asking: Asking,
  tabs: WindowTabs,
  fresh: () => string,
): TabCommand {
  const ids = tabs.tabs.map((tab) => tab.id);
  const tab = (at: number) => ids[at % Math.max(ids.length, 1)] ?? "none";
  const group = (at: number) => GROUPS[at % GROUPS.length] ?? "group:a";
  switch (asking.op) {
    case "openScreen": {
      return {
        args: [
          {
            group: group(asking.group),
            href: "/settings",
            id: fresh(),
            select: asking.select,
          },
        ],
        op: "openScreen",
      };
    }
    case "addPages": {
      return {
        args: [
          [
            {
              group: group(asking.group),
              id: fresh(),
              openedAt: 0,
              url: "https://example.com/",
            },
          ],
        ],
        op: "addPages",
      };
    }
    case "closeTab":
    case "pickTab":
    case "raiseTab": {
      return { args: [tab(asking.tab)], op: asking.op };
    }
    case "moveTabTo": {
      return {
        args: [
          {
            group: group(asking.group),
            id: tab(asking.tab),
            index: asking.index,
            side: asking.side,
            split: asking.split,
          },
        ],
        op: "moveTabTo",
      };
    }
    case "joinSides": {
      return { args: [group(asking.group)], op: "joinSides" };
    }
    case "closeSide": {
      return { args: [group(asking.group), asking.side], op: "closeSide" };
    }
    case "withGroupOwn": {
      return {
        args: [group(asking.group), { pinned: asking.pinned || undefined }],
        op: "withGroupOwn",
      };
    }
  }
}

/** The kept files as main holds them: the groups every window shares and each window's own. */
function mainProcess(initial: Map<string, unknown>) {
  const groups = new Map<string, unknown>(
    [...initial].map(([member, value]) => [PREFIX + member, value]),
  );
  const own = new Map<WindowName, Map<string, unknown>>(
    WINDOWS.map((name) => [name, new Map()]),
  );
  const keep = (
    window: undefined | WindowName,
    changes: TabsChanged["changes"],
  ) => {
    for (const [file, key, value] of changes) {
      const kept =
        file === WINDOW_KEPT_FILE
          ? window === undefined
            ? undefined
            : own.get(window)
          : groups;
      if (value === undefined) {
        kept?.delete(key);
      } else {
        kept?.set(key, value);
      }
    }
  };
  const membersOf = (window: undefined | WindowName) =>
    new Map([
      ...tabMembersIn("groups", Object.fromEntries(groups)),
      ...tabMembersIn(
        WINDOW_KEPT_FILE,
        Object.fromEntries(window === undefined ? [] : (own.get(window) ?? [])),
      ),
    ]);
  return {
    ask: (window: undefined | WindowName, ask: TabsAsk) => {
      const changes = changesOfAsk(membersOf(window), ask);
      keep(window, changes);
      return changes;
    },
    members: membersOf,
  };
}

/**
 * The window whose page is running: each window's module reads the preload's
 * bridge as it runs, and there is one `window.api` for both.
 */
let running: {
  hear: (told: TabsChanged) => void;
  outbox: TabsAsk[];
} = {
  hear: () => undefined,
  outbox: [],
};

/**
 * One window: its own `window-tabs.ts`, with a bridge that queues what it
 * asks and hears what it is told.
 */
async function openWindow(initial: Map<string, unknown>) {
  vi.resetModules();
  const own = {
    hear: (_told: TabsChanged) => undefined as void,
    outbox: [] as TabsAsk[],
  };
  running = own;
  window.api.keptState = {
    askTabs: (ask) => {
      running.outbox.push(ask);
    },
    initial: {
      groups: Object.fromEntries(
        [...initial].map(([member, value]) => [PREFIX + member, value]),
      ),
    },
    onChange: () => () => undefined,
    onTabsChanged: (listener) => {
      running.hear = listener;
      return () => undefined;
    },
    otherWindows: () => [],
    set: () => undefined,
  };
  const { tabsChangeAtom, windowTabsAtom } =
    await import("@/client/components/window/window-tabs");
  const store = createStore();
  // Mounted, as a drawn window's are, so it hears main's answers.
  store.sub(windowTabsAtom, () => undefined);
  return {
    ask: (command: TabCommand) => {
      running = own;
      store.set(tabsChangeAtom, command);
    },
    hear: (told: TabsChanged) => {
      running = own;
      own.hear(told);
    },
    outbox: own.outbox,
    shown: () => store.get(windowTabsAtom),
  };
}

/**
 * What a window keeps of the tabs, member by member, as main would write
 * them, each object's keys in one order: a window shows the very object it
 * showed before for a tab main tells it again unchanged.
 */
function keptOf(tabs: WindowTabs) {
  const { openers: _own, ...kept } = tabs;
  return JSON.stringify([...splitTabGroups(kept)].toSorted(), (_key, value) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).toSorted())
      : (value as unknown),
  );
}

const start: WindowTabs = {
  activeByGroup: { "group:a": "a1", "group:b": "b1" },
  groups: {},
  tabs: [
    { group: "group:a", href: "/files", id: "a1", kind: "screen" },
    { group: "group:a", href: "/activity", id: "a2", kind: "screen" },
    { group: "group:a", href: `/chats/${CHAT}`, id: "a3", kind: "screen" },
    { group: "group:b", href: "/settings", id: "b1", kind: "screen" },
  ],
};

async function play(steps: readonly Step[]) {
  const initial = new Map<string, unknown>(splitTabGroups(start));
  const main = mainProcess(initial);
  const windows = new Map<WindowName, Awaited<ReturnType<typeof openWindow>>>();
  for (const name of WINDOWS) {
    windows.set(name, await openWindow(initial));
  }
  const inbox = new Map<WindowName, TabsChanged[]>(
    WINDOWS.map((name) => [name, []]),
  );
  let made = 0;
  const fresh = () => {
    made += 1;
    return `new-${made.toString()}`;
  };
  // A tab id of an agent's page, the same on every run of a sequence.
  const freshTabId = () => {
    made += 1;
    return StoreId.TabSchema.parse(`tab_${made.toString().padStart(26, "0")}`);
  };
  /** The groups given to a chat with no window open. */
  const given = new Set<string>();
  const tell = (asker: undefined | WindowName, ask: TabsAsk) => {
    const changes = main.ask(asker, ask);
    const shared = changes.filter(([file]) => file !== WINDOW_KEPT_FILE);
    for (const name of WINDOWS) {
      if (name === asker) {
        inbox.get(name)?.push({ answers: ask.id, changes });
      } else if (shared.length > 0) {
        inbox.get(name)?.push({ changes: shared });
      }
    }
  };
  const toMain = (name: WindowName) => {
    const ask = windows.get(name)?.outbox.shift();
    if (ask) {
      tell(name, ask);
    }
  };
  const toWindow = (name: WindowName) => {
    const told = inbox.get(name)?.shift();
    if (told) {
      windows.get(name)?.hear(told);
    }
  };
  for (const step of steps) {
    if (step.kind === "window") {
      const window = windows.get(step.window);
      window?.ask(commandOf(step.ask, window.shown(), fresh));
    } else if (step.kind === "agent") {
      const command = commandOf(
        step.ask,
        joinTabGroups(main.members(undefined)),
        fresh,
      );
      tell(undefined, { command, id: `agent-${fresh()}` });
    } else if (
      step.kind === "agentAsk" &&
      (step.ask.kind === "close" || step.ask.kind === "closeGroup")
    ) {
      const state = joinTabGroups(main.members(undefined));
      const ids = state.tabs.map((tab) => tab.id);
      const close = agentTabClose(
        state,
        {
          action:
            step.ask.kind === "close"
              ? {
                  kind: "close",
                  tabId: ids[step.ask.tab % Math.max(ids.length, 1)] ?? "none",
                }
              : {
                  group: GROUPS[step.ask.group % GROUPS.length] ?? "group:a",
                  kind: "closeGroup",
                },
        },
        {
          hostedPageOwner: () => undefined,
          hostedPagesOf: () => [],
          isOnScreen: () => false,
          newTabId: fresh(),
          personUsed: () => false,
        },
      );
      if (
        close !== undefined &&
        !("refused" in close) &&
        !("workedIn" in close)
      ) {
        for (const command of close.commands) {
          tell(undefined, { command, id: `agent-${fresh()}` });
        }
      }
    } else if (step.kind === "agentAsk" && step.ask.kind === "openInGroup") {
      const id = freshTabId();
      const open = agentPageInNamedGroup(
        joinTabGroups(main.members(undefined)),
        {
          group: GROUPS[step.ask.group % GROUPS.length] ?? "group:a",
          isOnScreen: step.ask.isOnScreen,
          url: "https://example.com/",
        },
        { id, now: 0 },
      );
      if (!("refused" in open)) {
        tell(undefined, { command: open.command, id: `agent-${fresh()}` });
        tell(undefined, {
          command: { args: [id, CHAT], op: "markOpenedBy" },
          id: `agent-${fresh()}`,
        });
      }
    } else if (
      step.kind === "agentAsk" &&
      (step.ask.kind === "joinSides" ||
        step.ask.kind === "pinGroup" ||
        step.ask.kind === "nameGroup")
    ) {
      const { ask } = step;
      const group = GROUPS[ask.group % GROUPS.length] ?? "group:a";
      const change = agentGroupChange(
        joinTabGroups(main.members(undefined)),
        ask.kind === "joinSides"
          ? { group, kind: "joinSides" }
          : ask.kind === "pinGroup"
            ? { group, kind: "pinGroup", pinned: ask.pinned }
            : {
                group,
                kind: "nameGroup",
                ...(ask.name === null ? {} : { name: ask.name }),
              },
      );
      if (!("refused" in change)) {
        tell(undefined, { command: change.command, id: `agent-${fresh()}` });
      }
    } else if (step.kind === "agentAsk") {
      const { ask } = step;
      if (ask.kind !== "open" && ask.kind !== "adopt") {
        continue;
      }
      const { chat, isWindowOpen } = ask;
      const id = freshTabId();
      // With no window open, the agent works in the group it was given.
      const isWorkedIn = isWindowOpen
        ? () => true
        : (group: string) => given.has(group);
      if (ask.kind === "adopt") {
        tell(undefined, {
          command: {
            args: [
              {
                id,
                openedAt: 0,
                openedBy: chat,
                url: "https://example.com/",
              },
            ],
            op: "keepPageWithNoGroup",
          },
          id: `agent-${fresh()}`,
        });
      }
      const placeOpen = () => {
        const { tabs } = joinTabGroups(main.members(undefined));
        return ask.kind === "open"
          ? agentPageOpen(
              tabs,
              isWorkedIn,
              {
                action: {
                  kind: "open",
                  show: ask.show,
                  target: { kind: "page", url: "https://example.com/" },
                },
                chatId: chat,
              },
              { id, now: 0 },
            )
          : tablessPagePlace(tabs, isWorkedIn, { chatId: chat, tabId: id });
      };
      let open = placeOpen();
      if (!isWindowOpen && open && "refused" in open) {
        const group = `group:given-${fresh()}`;
        const giving = chatGroupGiven(
          joinTabGroups(main.members(undefined)).tabs,
          chat,
          { group, id: freshTabId() },
        );
        if (giving !== undefined) {
          tell(undefined, { command: giving, id: `agent-${fresh()}` });
          given.add(group);
          open = placeOpen();
        }
      }
      if (open !== undefined && !("refused" in open)) {
        tell(undefined, { command: open.command, id: `agent-${fresh()}` });
        tell(undefined, {
          command: { args: [id, chat], op: "markOpenedBy" },
          id: `agent-${fresh()}`,
        });
      }
    } else if (step.kind === "toMain") {
      toMain(step.window);
    } else {
      toWindow(step.window);
    }
  }
  // Everything on its way arrives.
  while (
    WINDOWS.some(
      (name) =>
        (windows.get(name)?.outbox.length ?? 0) > 0 ||
        (inbox.get(name)?.length ?? 0) > 0,
    )
  ) {
    for (const name of WINDOWS) {
      toMain(name);
    }
    for (const name of WINDOWS) {
      toWindow(name);
    }
  }
  return {
    windows: WINDOWS.map((name) => ({
      main: keptOf(joinTabGroups(main.members(name))),
      name,
      shown: keptOf(windows.get(name)?.shown() ?? start),
    })),
  };
}

const was = window.api.keptState;
afterEach(() => {
  window.api.keptState = was;
});

/**
 * `TAB_MIRROR_SEQUENCES` gives the number of sequences in place of 40, and
 * `TAB_MIRROR_SEQUENCES_SEED` picks other ones. Run long after a change to
 * how windows and main pass tab changes:
 *
 *   TAB_MIRROR_SEQUENCES=2000 pnpm --filter @instrument-org/studio exec vitest run src/electron-main/stores/workspace/tab-mirrors.test.tsx -t "whatever order two windows"
 */
it(
  "ends with every window showing the tabs main keeps, whatever order two windows' and an agent's changes arrive in",
  { timeout: 3_600_000 },
  async () => {
    const env: Record<string, string | undefined> = process.env;
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 40 }), async (steps) => {
        const { windows } = await play(steps);
        for (const { main, name, shown } of windows) {
          expect({ name, shown }).toEqual({ name, shown: main });
        }
      }),
      {
        numRuns: Number(env.TAB_MIRROR_SEQUENCES ?? 40),
        seed: Number(env.TAB_MIRROR_SEQUENCES_SEED ?? 1),
      },
    );
  },
);

it.each([
  { isWindowOpen: true, name: "with a window open" },
  { isWindowOpen: false, name: "with no window open" },
])(
  "opens an agent's page in its chat's group a closed window lists, $name, and that window shows it when it comes back",
  async ({ isWindowOpen }) => {
    const inClosedWindow = "group:closed";
    const chatInClosedWindow = "chat-c" as ChatId;
    const initial = new Map<string, unknown>(
      splitTabGroups({
        ...start,
        activeByGroup: { ...start.activeByGroup, [inClosedWindow]: "c1" },
        tabs: [
          ...start.tabs,
          {
            group: inClosedWindow,
            href: `/chats/${chatInClosedWindow}`,
            id: "c1",
            kind: "screen",
          },
        ],
      }),
    );
    const main = mainProcess(initial);
    const tabs = () => joinTabGroups(main.members(undefined)).tabs;
    // The open window lists the start's groups; with none open, no group is
    // open and none was given.
    const isOpen = (group: string) =>
      isWindowOpen && (GROUPS as readonly string[]).includes(group);
    const id = StoreId.TabSchema.parse(`tab_${"1".padStart(26, "0")}`);
    const openFor = (chat: ChatId) =>
      agentPageOpen(
        tabs(),
        groupsWorkedIn(tabs(), chat, {
          isInClosedWindow: (group) => group === inClosedWindow,
          isOpen,
        }),
        {
          action: {
            kind: "open",
            show: false,
            target: { kind: "page", url: "https://example.com/" },
          },
          chatId: chat,
        },
        { id, now: 0 },
      );

    const open = openFor(chatInClosedWindow);
    expect(open).toMatchObject({ group: inClosedWindow });
    // The chat has its group, so none is given.
    expect(
      chatGroupGiven(tabs(), chatInClosedWindow, {
        group: "group:given",
        id: StoreId.newTabId(),
      }),
    ).toBeUndefined();
    if (open === undefined || "refused" in open) {
      throw new Error("the agent's page did not open");
    }
    main.ask(undefined, { command: open.command, id: "agent-open" });

    // The closed window, back, reads the groups main keeps.
    const reopened = await openWindow(main.members(undefined));
    const shown = reopened.shown();
    expect(
      shown.tabs
        .filter((tab) => tab.group === inClosedWindow)
        .map((tab) => tab.id),
    ).toEqual(["c1", id]);
    expect(new Set(shown.tabs.map((tab) => tab.group))).toEqual(
      new Set([...GROUPS, inClosedWindow]),
    );

    // The tab main names with the asks a window answers, which a window's
    // list reads the chat's group by (`agentChatTabs`), is the chat's there.
    expect(
      workingTabOf(
        tabs(),
        chatInClosedWindow,
        groupsWorkedIn(tabs(), chatInClosedWindow, {
          isInClosedWindow: (group) => group === inClosedWindow,
          isOpen,
        }),
      ),
    ).toMatchObject({ group: inClosedWindow, id: "c1" });

    // A chat whose tab the person closed, in no group, still opens nothing.
    expect(openFor(CHAT_WITH_NO_TAB)).toEqual({ refused: NO_CHAT_TAB });
  },
);

/**
 * The closed list across windows, main and an agent. Main here is the real
 * `kept-state.ts` (its IPC handlers, `putOnClosedList`, the closes waiting
 * in `closes-waiting.v2`, each window's own tabs and list of groups changed
 * by `changeWindowKept`)
 * with Electron faked: `ipcMain` hands the test its handlers and
 * `BrowserWindow` lists the open windows, whose `send` queues what main
 * tells each one. A window's changes to the tabs, its own included, are
 * applied as `applyTabAsk` in `serve-tab-asks.ts` applies them, less the
 * guests. Each
 * window is its own `window-tabs.ts`, `app-tabs.ts` and `open-groups.ts`
 * over its own `client/lib/kept-state.ts`, and a person's close, side
 * close, group close and reopen compose them as `app-window.tsx` does
 * (`requestClose`, `closeSideOf`, `closeGroups`, `reopenClosed`). Reopen
 * Closed Tab across windows is `reopenTab` in `app-window.tsx` over
 * `reopenClosedAppWindow` in `windows/app-window.ts`, followed here, since
 * that module needs the whole app. One queue each way per window, as
 * Electron keeps one page's messages in order. Each window's upkeep of its
 * list (`useTabGroupUpkeep`) runs where its effects would, on a new address
 * and on a listed group left with no tabs, over the real `upkeptList`; a
 * person's group close moves the window off it (`moveOff`), and a person
 * can show here a group no other window lists (`showHere`).
 *
 * `CLOSED_LIST_SEQUENCES` gives the number of sequences in place of the
 * default, and `CLOSED_LIST_SEQUENCES_SEED` picks other ones. Run long after
 * a change to the closed list, closes or reopening:
 *
 *   CLOSED_LIST_SEQUENCES=5000 pnpm --filter @instrument-org/studio exec vitest run src/electron-main/stores/workspace/tab-mirrors.test.tsx -t "closed list"
 */

const CLOSED_LIST_RULES = {
  converges:
    "Every open window ends showing the tabs and closed list main keeps",
  listedAsMain:
    "Once every message has arrived, each window lists the groups main keeps for it, each with tabs in main",
  listedHasTabs:
    "No window lists a group with no tabs once it has heard the change that emptied it",
  mainWrites:
    "No window writes its own tabs, closed list or list of groups: it asks main each change by name",
  newest: "Reopen Closed Tab brings back the newest close over every window",
  noLoss:
    "A close main put on a list stays on the stored list until it is reopened or falls off the end",
  noLossSettled:
    "Once every message has arrived, every close not reopened is on its window's list",
  offAfterReopen: "A close reopened stays off every list",
  onListed: "A window on a group lists it",
  oneList: "No close is on two lists, or twice on one",
  reopenOnce: "Reopening brings back the tabs the close held, once",
  throws: "Nothing throws",
  uniqueTabs: "No tab is in two places",
  waiting:
    "A close no window lists waits for the next window to open, which shows it",
} as const;
type ClosedListRule = keyof typeof CLOSED_LIST_RULES;

const SLOTS = ["first", "second", "third"] as const;
type SlotName = (typeof SLOTS)[number];

/** Closes already on each window's list at the start, near the cap, so a run reaches it. */
const OLD_CLOSES = MAX_RECENTLY_CLOSED - 4;

const slotArb = fc.constantFrom(...SLOTS);

const closedListStepArb = fc.oneof(
  {
    arbitrary: fc.record({
      ask: commandArb,
      kind: fc.constant("command" as const),
      window: slotArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("close" as const),
      tab: fc.nat(20),
      what: fc.constantFrom("tab" as const, "side" as const, "group" as const),
      window: slotArb,
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("reopen" as const),
      settled: fc.boolean(),
      window: slotArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      group: fc.nat(3),
      kind: fc.constant("navigate" as const),
      window: slotArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      group: fc.nat(5),
      kind: fc.constant("showGroup" as const),
      window: slotArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("reload" as const),
      window: slotArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("closeWindow" as const),
      window: slotArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("openWindow" as const),
      window: slotArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("agentClose" as const),
      tab: fc.nat(20),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      group: fc.nat(5),
      kind: fc.constant("agentCloseGroup" as const),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      group: fc.nat(2),
      kind: fc.constant("agentOpen" as const),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("toMain" as const),
      window: slotArb,
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      kind: fc.constant("toWindow" as const),
      window: slotArb,
    }),
    weight: 4,
  },
);
type ClosedListStep =
  typeof closedListStepArb extends fc.Arbitrary<infer T> ? T : never;

/** What a window's page sends main, in order. */
type Sent =
  | { ask: TabsAsk; kind: "tabs" }
  | { file: KeptFile; key: string; kind: "set"; value: unknown };

/** What main sends a window's page, in order: kept state, a change to the tabs, or an ask to reopen an entry (`askWindow`). */
type Told =
  | { entry: string; kind: "reopen" }
  | { file: KeptFile; key: string; kind: "kept"; value: unknown }
  | { kind: "tabs"; told: TabsChanged };

/** A window's page as loaded: its own modules, store and atoms. */
type Page = Awaited<ReturnType<typeof loadPage>>;

/** One window, open or not, with its web contents and a queue each way. */
interface Slot {
  closedAt?: number;
  contents: {
    id: number;
    isDestroyed: () => boolean;
    send: (channel: string, ...args: unknown[]) => void;
  };
  everOpened: boolean;
  hearKept: (file: KeptFile, key: string, value: unknown) => void;
  hearTabs: (told: TabsChanged) => void;
  inbox: Told[];
  name: SlotName;
  open: boolean;
  outbox: Sent[];
  page?: Page;
}

/** The window whose page code is running, which the one preload bridge sends for. */
let runningSlot: Slot | undefined;

function slotRunning(): Slot {
  if (runningSlot === undefined) {
    throw new Error("no page is running");
  }
  return runningSlot;
}

/** A window's page loading on a snapshot, as a reload or a window opening loads one. */
async function loadPage(slot: Slot, snapshot: unknown) {
  vi.resetModules();
  runningSlot = slot;
  window.api.keptState = {
    askTabs: (ask) => {
      slotRunning().outbox.push({ ask, kind: "tabs" });
    },
    // The load handler's answer, a `KeptSnapshot`.
    initial: snapshot as KeptSnapshot,
    onChange: (listener) => {
      slotRunning().hearKept = listener;
      return () => undefined;
    },
    onTabsChanged: (listener) => {
      slotRunning().hearTabs = listener;
      return () => undefined;
    },
    otherWindows: () => [],
    set: (file, key, value) => {
      slotRunning().outbox.push({ file, key, kind: "set", value });
    },
  };
  const [{ tabsChangeAtom, windowTabsAtom }, { appTabsAtom }, groupsModule] =
    await Promise.all([
      import("@/client/components/window/window-tabs"),
      import("@/client/components/window/app-tabs"),
      import("@/client/components/window/open-groups"),
    ]);
  const { windowTabGroupsAtom } = groupsModule;
  const store = createStore();
  // Mounted, as a drawn window's are, so each hears what main tells it.
  store.sub(windowTabsAtom, () => undefined);
  store.sub(appTabsAtom, () => undefined);
  store.sub(windowTabGroupsAtom, () => undefined);
  const asPage = <T,>(work: () => T): T => {
    runningSlot = slot;
    return work();
  };
  return {
    appTabs: () => store.get(appTabsAtom),
    ask: (op: TabCommand["op"], ...args: unknown[]) => {
      asPage(() => store.set(tabsChangeAtom, { args, op } as TabCommand));
    },
    command: (command: TabCommand) => {
      asPage(() => store.set(tabsChangeAtom, command));
    },
    /** The address of the window's tab up. */
    href: () => {
      const model = store.get(appTabsAtom);
      return model.tabs.find((tab) => tab.id === model.selectedId)?.pathname;
    },
    listed: () => store.get(windowTabGroupsAtom) ?? [],
    appTabsChange: (command: AppTabCommand) => {
      asPage(() => {
        store.set(appTabsAtom, command);
      });
    },
    /** A close onto the window's list, as `listClosed` in app-window.tsx puts it there. */
    listClosed: (close: (closed: TabsModel) => TabsModel) => {
      const { recentlyClosed: added } = close(emptyTabsModel());
      if (added.length > 0) {
        asPage(() => {
          store.set(
            appTabsAtom,
            appTabCommand("closedChanged", { added, forgotten: [] }),
          );
        });
      }
    },
    listChange: (command: TabGroupListCommand) => {
      asPage(() => {
        store.set(windowTabGroupsAtom, command);
      });
    },
    shown: () => store.get(windowTabsAtom),
  };
}

/** A window's own closes at the start, each a tab of a group closed long ago. */
function oldCloses(slot: number): ClosedEntry[] {
  return Array.from({ length: OLD_CLOSES }, (_, at) => {
    const name = `${slot.toString()}-${at.toString()}`;
    const group = `group:old-${name}`;
    return {
      // Newest first, every one older than anything the run closes.
      closedAt: (OLD_CLOSES - at) * SLOTS.length + slot,
      groupTab: { group, href: "/settings", id: `old-${name}`, kind: "screen" },
      id: `old-close-${name}` as TabId,
      index: 0,
      pathname: groupHref(group),
    };
  });
}

/** Ids that appear more than once. */
function twiceIn(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  return [
    ...new Set(
      ids.filter((id) => {
        const isSeen = seen.has(id);
        seen.add(id);
        return isSeen;
      }),
    ),
  ];
}

/** The closes of a window's tabs as written, the old ones left out, for a story. */
function closesIn(value: unknown) {
  return (closedListOf(value) ?? [])
    .map((entry) => entry.id)
    .filter((id) => !id.startsWith("old-"))
    .join(", ");
}

/** The start: `first` lists group:a, of two sides, `second` group:b, and no window group:c. `third` has never opened. */
const closedListStart: WindowTabs = {
  activeByGroup: { "group:a": "a1", "group:b": "b1", "group:c": "c1" },
  besideByGroup: { "group:a": "a3" },
  groups: {},
  tabs: [
    { group: "group:a", href: "/files", id: "a1", kind: "screen" },
    { group: "group:a", href: "/activity", id: "a2", kind: "screen" },
    {
      group: "group:a",
      href: `/chats/${CHAT}`,
      id: "a3",
      kind: "screen",
      side: 1,
    },
    { group: "group:b", href: "/settings", id: "b1", kind: "screen" },
    { group: "group:b", href: "/bookmarks", id: "b2", kind: "screen" },
    { group: "group:c", href: "/apps", id: "c1", kind: "screen" },
    { group: "group:c", href: "/browser", id: "c2", kind: "screen" },
  ],
};

/**
 * Plays a sequence, checking every rule, and answers what each step did and broke, up to the first step that broke a
 * rule.
 */
async function playClosedList(steps: readonly ClosedListStep[]) {
  const record: { label: string; violations: string[] }[] = [];
  let violations: string[] = [];
  const fail = (rule: ClosedListRule, detail: string) => {
    violations.push(`BROKE "${CLOSED_LIST_RULES[rule]}": ${detail}`);
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "closed-list-"));
  let clock = 10_000;
  // Nothing is written to disk: main's writes wait on a timer that never runs.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(clock);

  const slots = new Map<SlotName, Slot>(
    SLOTS.map((name) => [
      name,
      {
        contents: { id: 0, isDestroyed: () => true, send: () => undefined },
        everOpened: false,
        hearKept: () => undefined,
        hearTabs: () => undefined,
        inbox: [],
        name,
        open: false,
        outbox: [],
      },
    ]),
  );
  const slotOf = (name: SlotName) => {
    const slot = slots.get(name);
    if (slot === undefined) {
      throw new Error(`no window ${name}`);
    }
    return slot;
  };
  const openSlots = () => [...slots.values()].filter((slot) => slot.open);
  let contentsMade = 0;
  const contentsFor = (slot: Slot): Slot["contents"] => {
    contentsMade += 1;
    const id = contentsMade;
    return {
      id,
      isDestroyed: () => !slot.open || slot.contents.id !== id,
      send: (channel, ...args) => {
        if (channel === KEPT_STATE_CHANNEL.tabsChanged) {
          // What main sends on a channel is that channel's own.
          slot.inbox.push({ kind: "tabs", told: args[0] as TabsChanged });
        } else if (channel === KEPT_STATE_CHANNEL.changed) {
          slot.inbox.push({
            file: args[0] as KeptFile,
            key: String(args[1]),
            kind: "kept",
            value: args[2],
          });
        }
      },
    };
  };

  // Main, launched on this run's folder.
  vi.resetModules();
  const handlers = new Map<string, (...args: unknown[]) => void>();
  vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
    workspaceWindowDir: () => dir,
  }));
  // electron-log holds on to the process's streams, and with them every run.
  vi.doMock("@/electron-main/lib/electron-logger", () => ({
    logger: {
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    },
  }));
  vi.doMock("electron", () => ({
    BrowserWindow: {
      getAllWindows: () =>
        openSlots().map((slot) => ({
          isDestroyed: () => false,
          webContents: slot.contents,
        })),
    },
    ipcMain: {
      on: (channel: string, handler: (...args: unknown[]) => void) => {
        handlers.set(channel, handler);
      },
    },
  }));
  const kept = await import("./kept-state");
  const ids = await import("@/electron-main/windows/app-window-ids");
  kept.serveKeptState();
  const handler = (channel: string) => {
    const found = handlers.get(channel);
    if (found === undefined) {
      throw new Error(`main serves no ${channel}`);
    }
    return found;
  };

  for (const [member, value] of splitTabGroups(closedListStart)) {
    kept.setKeptState("groups", `${PREFIX}${member}`, value);
  }
  for (const [at, name] of (["first", "second"] as const).entries()) {
    kept.setWindowKeptState(name, APP_TABS_KEY, {
      recentlyClosed: oldCloses(at),
      selectedId: `app-${name}`,
      tabs: [{ id: `app-${name}`, pathname: groupHref(GROUPS[at] ?? "") }],
    });
    kept.setWindowKeptState(name, TAB_GROUPS_KEY, [GROUPS[at]]);
  }

  let made = 0;
  const fresh = (prefix: string) => {
    made += 1;
    return `${prefix}${made.toString()}`;
  };

  /** What main keeps: each window's closed list, the closes waiting, and the shared groups' tabs. */
  const storedList = (name: SlotName) =>
    closedListOf(kept.getWindowKeptState(name, APP_TABS_KEY)) ?? [];
  const waitingList = () =>
    closedListOf(kept.getKeptState("layout", "closes-waiting.v2")) ?? [];
  const listOf = (holder: "waiting" | SlotName) =>
    holder === "waiting" ? waitingList() : storedList(holder);
  const nameOf = (holder: "waiting" | SlotName) =>
    holder === "waiting" ? "the closes waiting" : `${holder}'s stored list`;
  const mainGroups = () =>
    joinTabGroups(
      new Map(tabMembersIn("groups", kept.keptTabsOf(undefined).groups)),
    );
  const listedBy = (name: SlotName) =>
    keptTabGroupsOf(kept.getWindowKeptState(name, TAB_GROUPS_KEY)) ?? [];

  /** Every close the run made: where it should be, and whether main put it there. */
  const ledger = new Map<
    string,
    { byAgent: boolean; closedAt: number; holder: "waiting" | SlotName }
  >();
  /** Closes reopened, by the window that reopened each. */
  const reopened = new Map<string, SlotName>();
  /** Windows closed to come back, newest first. */
  const closedOrder: SlotName[] = [];

  /** The window's tab up to an address, as the window's router goes there. */
  const goTo = (page: Page, pathname: string) => {
    const current = page.appTabs();
    const id = current.selectedId ?? current.tabs[0]?.id;
    if (id !== undefined) {
      page.appTabsChange(appTabCommand("setTabPathname", { id, pathname }));
    }
  };
  /** A group of the window's own made and come up (`groups.make`). */
  const makeGroup = (page: Page) => {
    const group = fresh("group:made-");
    page.listChange(tabGroupListCommand("listGroup", { group }));
    page.ask(
      "openInGroup",
      { group, href: NEW_TAB_HREF, id: fresh("new-"), kind: "screen" },
      { group, select: true },
    );
    goTo(page, groupHref(group));
  };
  /**
   * The window off a group that is going, when it is on it (`moveOff`): to
   * its neighbor in `order`, the list as it was, among those still listed,
   * or to a new group.
   */
  const moveOff = (page: Page, group: string, order: readonly string[]) => {
    if (groupOfHref(page.href() ?? "") !== group) {
      return;
    }
    const listed = page.listed();
    const left = order.filter(
      (each) => each === group || listed.includes(each),
    );
    const at = left.indexOf(group);
    const next = at === -1 ? left[0] : neighborAt(left, at);
    if (next === undefined) {
      makeGroup(page);
    } else {
      goTo(page, groupHref(next));
    }
  };
  /** The groups a window lists with no tabs, as one key. */
  const emptyListed = (page: Page) =>
    page
      .listed()
      .filter((group) => tabsIn(page.shown(), group).length === 0)
      .join("\n");
  /** What each window's upkeep last ran on: its address and the groups it listed with no tabs. */
  const upkeptOn = new Map<SlotName, { empty: string; href?: string }>();
  /**
   * A window's upkeep (`useTabGroupUpkeep`), run as its effects run: on a
   * new address (`keep`), and on a listed group left with no tabs
   * (`leaveEmptied`). It keeps the list (`upkeptList`), moves the window
   * off a group it is on that left it, and lists a group it came to.
   */
  const upkeep = (slot: Slot) => {
    const page = slot.open ? slot.page : undefined;
    for (let runs = 0; page !== undefined && runs < 5; runs += 1) {
      const href = page.href();
      const empty = emptyListed(page);
      const last = upkeptOn.get(slot.name);
      upkeptOn.set(slot.name, { empty, href });
      const isArrived = last === undefined || last.href !== href;
      const isEmptied = empty !== "" && empty !== last?.empty;
      if (!isArrived && !isEmptied) {
        return;
      }
      const listed = page.listed();
      const { kept: upkept, opening } = upkeptList(listed, page.shown());
      for (const { group, href: tabHref } of opening) {
        page.ask(
          "openInGroup",
          { group, href: tabHref, id: fresh("new-"), kind: "screen" },
          { group, select: true },
        );
      }
      if (upkept.length !== listed.length) {
        page.listChange(
          tabGroupListCommand("unlistGroups", {
            groups: listed.filter((group) => !upkept.includes(group)),
          }),
        );
      }
      const group = href === undefined ? undefined : groupOfHref(href);
      if (group !== undefined && !upkept.includes(group)) {
        if (tabsIn(page.shown(), group).length === 0) {
          moveOff(page, group, listed);
        } else if (isArrived) {
          page.listChange(tabGroupListCommand("listGroup", { group }));
        }
      }
    }
  };
  const upkeepAll = () => {
    for (const slot of slots.values()) {
      upkeep(slot);
    }
  };

  // `applyTabAsk` in serve-tab-asks.ts, less the guests.
  const applyAsk = (ask: TabsAsk, asker?: Slot) => {
    const windowId =
      asker === undefined ? undefined : ids.appWindowIdOf(asker.contents.id);
    if (ask.windowKey !== undefined) {
      // `answerWindowKeptAsk` in serve-tab-asks.ts.
      let ownChanges: TabsChanged["changes"] = [];
      try {
        ownChanges =
          windowId === undefined
            ? []
            : kept.changeWindowKept(windowId, ask.windowKey, {
                arg: ask.command.args[0],
                op: ask.command.op,
              });
      } catch (error) {
        fail("throws", `${ask.command.op}: ${String(error)}`);
      }
      asker?.contents.send(KEPT_STATE_CHANNEL.tabsChanged, {
        answers: ask.id,
        changes: ownChanges,
      } satisfies TabsChanged);
      return;
    }
    const { groups, own } = kept.keptTabsOf(windowId);
    const members = new Map([
      ...tabMembersIn("groups", groups),
      ...tabMembersIn(WINDOW_KEPT_FILE, own),
    ]);
    let changes: TabsChanged["changes"] = [];
    try {
      ({ changes } = outcomeOfAsk(members, ask));
    } catch (error) {
      fail("throws", `${ask.command.op}: ${String(error)}`);
    }
    kept.keepTabChanges(windowId, changes, ask.command.op);
    const shared = changes.filter(([file]) => file !== WINDOW_KEPT_FILE);
    for (const slot of openSlots()) {
      if (slot === asker) {
        slot.contents.send(KEPT_STATE_CHANNEL.tabsChanged, {
          answers: ask.id,
          changes,
        } satisfies TabsChanged);
      } else if (shared.length > 0) {
        slot.contents.send(KEPT_STATE_CHANNEL.tabsChanged, {
          changes: shared,
        } satisfies TabsChanged);
      }
    }
  };

  const toMain = (slot: Slot) => {
    const sent = slot.outbox.shift();
    if (sent?.kind === "tabs") {
      applyAsk(sent.ask, slot);
    } else if (sent?.kind === "set") {
      if (
        sent.file === WINDOW_KEPT_FILE &&
        (sent.key === APP_TABS_KEY || sent.key === TAB_GROUPS_KEY)
      ) {
        fail("mainWrites", `${slot.name} wrote its own ${sent.key}`);
      }
      handler(KEPT_STATE_CHANNEL.set)(
        { sender: slot.contents },
        sent.file,
        sent.key,
        sent.value,
      );
    }
    return sent !== undefined;
  };
  const toWindow = (slot: Slot) => {
    const told = slot.inbox.shift();
    if (told === undefined || !slot.open) {
      return false;
    }
    runningSlot = slot;
    if (told.kind === "tabs") {
      slot.hearTabs(told.told);
    } else if (told.kind === "kept") {
      slot.hearKept(told.file, told.key, told.value);
    } else {
      reopenInWindow(slot, told.entry);
    }
    return true;
  };
  const settle = () => {
    let isMoving = true;
    while (isMoving) {
      isMoving = false;
      for (const slot of slots.values()) {
        while (toMain(slot)) {
          isMoving = true;
        }
      }
      for (const slot of slots.values()) {
        while (toWindow(slot)) {
          upkeep(slot);
          isMoving = true;
        }
      }
    }
  };

  /** A window loading, as it opens or reloads: main answers its load, and its page reads that. */
  const load = async (slot: Slot) => {
    const waiting = waitingList().map((entry) => entry.id);
    const event = { returnValue: undefined as unknown, sender: slot.contents };
    handler(KEPT_STATE_CHANNEL.load)(event);
    slot.inbox = [];
    slot.page = await loadPage(slot, event.returnValue);
    // Its upkeep runs as it mounts.
    upkeptOn.delete(slot.name);
    upkeep(slot);
    const stored = new Set(storedList(slot.name).map((entry) => entry.id));
    const shown = new Set(
      slot.page.appTabs().recentlyClosed.map((entry) => entry.id),
    );
    for (const id of waiting) {
      const entry = ledger.get(id);
      if (entry !== undefined) {
        entry.holder = slot.name;
      }
      if (!stored.has(id) || !shown.has(id)) {
        fail(
          "waiting",
          `${id} waited for a window, and ${slot.name} opened, ${stored.has(id) ? "keeping" : "not keeping"} it and ${shown.has(id) ? "showing" : "not showing"} it`,
        );
      }
    }
    if (waitingList().length > 0) {
      fail("waiting", `closes still wait after ${slot.name} opened`);
    }
  };
  const openSlot = async (slot: Slot) => {
    const at = closedOrder.indexOf(slot.name);
    if (at !== -1) {
      closedOrder.splice(at, 1);
    }
    slot.contents = contentsFor(slot);
    slot.open = true;
    slot.everOpened = true;
    slot.closedAt = undefined;
    ids.nameAppWindow(slot.contents.id, slot.name);
    await load(slot);
  };
  /** A window's page goes: what it sent arrives, what main sent it does not. */
  const leavePage = (slot: Slot) => {
    while (toMain(slot)) {
      // Sent before the page went.
    }
    slot.inbox = [];
  };

  /** The entry the last reopen brought back, or the window. */
  let lastReopen: string | undefined;
  /** The last reopen's new tab ids. */
  let reopenedTabs: string[] = [];

  /** A window's reopen of one entry of its list (`reopenClosed` in app-window.tsx). */
  function reopenInWindow(slot: Slot, id: string) {
    const page = slot.page;
    const entry = page?.appTabs().recentlyClosed.find((each) => each.id === id);
    if (!page || !entry) {
      return;
    }
    lastReopen = id;
    const before = reopened.get(id);
    if (before !== undefined) {
      fail(
        "offAfterReopen",
        `${slot.name} reopened ${id} again, after ${before}`,
      );
    }
    reopened.set(id, slot.name);
    page.appTabsChange(
      appTabCommand("closedChanged", { added: [], forgotten: [entry.id] }),
    );
    const state = page.shown();
    const listed = page.listed();
    const again: string[] = [];
    const reopening = reopeningOf(entry, {
      again: (tab) => {
        const tabId = fresh("again-");
        again.push(tabId);
        return reopenedTab(tab, tabId);
      },
      isOpen: (group) =>
        listed.includes(group) &&
        state.tabs.some((each) => each.group === group),
    });
    reopenedTabs = again;
    const held = closedTabsOf(entry).length;
    if (again.length !== held) {
      fail(
        "reopenOnce",
        `${id} held ${held.toString()} tabs and ${again.length.toString()} came back`,
      );
    }
    if (reopening?.kind === "side") {
      page.ask("reopenSide", reopening.placing);
    } else if (reopening?.kind === "tab") {
      page.ask("reopenTab", {
        index: reopening.placing.index,
        tab: reopening.placing.tab,
      });
    } else if (reopening?.kind === "group") {
      // `groups.make` with `fill`.
      const group = fresh("group:again-");
      page.listChange(tabGroupListCommand("listGroup", { group }));
      if (reopening.isWholeGroup && entry.pinned === true) {
        page.ask("withGroupOwn", group, { pinned: true });
      }
      page.ask(
        "restoreGroup",
        group,
        reopening.tabs.map((each) => ({ ...each, group })),
        reopening.ups,
      );
      const [closedTab] = closedTabsOf(entry);
      if (closedTab) {
        page.appTabsChange(
          appTabCommand("groupCameBack", { from: closedTab.group, to: group }),
        );
      }
    }
  }

  const isPastCap = (list: readonly ClosedEntry[], closedAt: number) =>
    list.length >= MAX_RECENTLY_CLOSED &&
    list.every((entry) => (entry.closedAt ?? 0) >= closedAt);

  /** After every step: no close twice, no tab twice, and every close main put on a list still there. */
  const checkStep = () => {
    const lists: [string, string[]][] = [
      ...SLOTS.filter((name) => slotOf(name).everOpened).map(
        (name): [string, string[]] => [
          nameOf(name),
          storedList(name).map((entry) => entry.id),
        ],
      ),
      [nameOf("waiting"), waitingList().map((entry) => entry.id)],
    ];
    for (const [where, list] of lists) {
      const twice = twiceIn(list);
      if (twice.length > 0) {
        fail("oneList", `${twice.join(", ")} twice on ${where}`);
      }
    }
    const across = twiceIn(lists.flatMap(([, list]) => [...new Set(list)]));
    if (across.length > 0) {
      fail("oneList", `${across.join(", ")} on two lists`);
    }
    for (const slot of openSlots()) {
      const shown =
        slot.page?.appTabs().recentlyClosed.map((entry) => entry.id) ?? [];
      const twice = twiceIn(shown);
      if (twice.length > 0) {
        fail("oneList", `${twice.join(", ")} twice on ${slot.name}'s list`);
      }
      const tabs = twiceIn(slot.page?.shown().tabs.map((tab) => tab.id) ?? []);
      if (tabs.length > 0) {
        fail("uniqueTabs", `${tabs.join(", ")} twice in ${slot.name}`);
      }
    }
    for (const slot of openSlots()) {
      const page = slot.page;
      if (!page) {
        continue;
      }
      const empty = emptyListed(page);
      if (empty !== "") {
        fail(
          "listedHasTabs",
          `${slot.name} lists ${empty.replaceAll("\n", ", ")} with no tabs`,
        );
      }
      const up = groupOfHref(page.href() ?? "");
      if (up !== undefined && !page.listed().includes(up)) {
        fail("onListed", `${slot.name} is on ${up}, which it does not list`);
      }
    }
    const mainTwice = twiceIn(mainGroups().tabs.map((tab) => tab.id));
    if (mainTwice.length > 0) {
      fail("uniqueTabs", `${mainTwice.join(", ")} twice in main's groups`);
    }
    for (const [id, { byAgent, closedAt, holder }] of ledger) {
      const list = listOf(holder);
      if (
        byAgent &&
        !reopened.has(id) &&
        !list.some((entry) => entry.id === id) &&
        !isPastCap(list, closedAt)
      ) {
        fail(
          "noLoss",
          `the agent's close ${id} is gone from ${nameOf(holder)}`,
        );
      }
    }
  };

  /** With every message arrived: each close on its window's list, none reopened still there, and every window showing what main keeps. */
  const checkSettled = () => {
    for (const [id, { closedAt, holder }] of ledger) {
      const list = listOf(holder);
      const isListed = list.some((entry) => entry.id === id);
      if (reopened.has(id)) {
        if (isListed) {
          fail(
            "offAfterReopen",
            `${id} was reopened and is on ${nameOf(holder)}`,
          );
        }
      } else if (!isListed && !isPastCap(list, closedAt)) {
        fail("noLossSettled", `${id} is not on ${nameOf(holder)}`);
      }
    }
    for (const slot of openSlots()) {
      const page = slot.page;
      if (!page) {
        continue;
      }
      const shown = page.appTabs().recentlyClosed.map((entry) => entry.id);
      const stored = storedList(slot.name).map((entry) => entry.id);
      if (JSON.stringify(shown) !== JSON.stringify(stored)) {
        const recent = (list: string[]) =>
          list.filter((id) => !id.startsWith("old-")).join(", ");
        fail(
          "converges",
          `${slot.name} shows closes [${recent(shown)}] and main keeps [${recent(stored)}] (${shown.length.toString()} and ${stored.length.toString()} with the old ones)`,
        );
      }
      const { groups, own } = kept.keptTabsOf(slot.name);
      const mainTabs = keptOf(
        joinTabGroups(
          new Map([
            ...tabMembersIn("groups", groups),
            ...tabMembersIn(WINDOW_KEPT_FILE, own),
          ]),
        ),
      );
      if (keptOf(page.shown()) !== mainTabs) {
        fail("converges", `${slot.name} shows other tabs than main keeps`);
      }
      const listed = page.listed();
      const listedInMain = listedBy(slot.name);
      const inMain = mainGroups();
      const emptyInMain = listedInMain.filter(
        (group) => tabsIn(inMain, group).length === 0,
      );
      if (
        JSON.stringify(listed) !== JSON.stringify(listedInMain) ||
        emptyInMain.length > 0
      ) {
        fail(
          "listedAsMain",
          `${slot.name} lists [${listed.join(", ")}] and main keeps [${listedInMain.join(", ")}]${emptyInMain.length > 0 ? `, ${emptyInMain.join(", ")} with no tabs in main` : ""}`,
        );
      }
    }
  };

  /** A list's close with tabs that `newestClosedInOtherWindow` and `reopenTab` take: the first. */
  const firstWithTabs = (list: readonly ClosedEntry[]) =>
    list.find((entry) => closedTabsOf(entry).length > 0);

  /** Reopen Closed Tab in a window: `reopenTab` in app-window.tsx, over `reopenClosedAppWindow` in main. */
  const reopenClosedTab = async (slot: Slot, settled: boolean) => {
    const page = slot.page;
    if (!page) {
      return "nothing";
    }
    let expected: string | undefined;
    if (settled) {
      settle();
      checkSettled();
      // The newest close over every open window's list, or the window closed last.
      let newest: undefined | { at: number; what: string };
      for (const each of openSlots()) {
        for (const entry of each.page?.appTabs().recentlyClosed ?? []) {
          const at = entry.closedAt ?? Number.NEGATIVE_INFINITY;
          if (
            closedTabsOf(entry).length > 0 &&
            (newest === undefined || at > newest.at)
          ) {
            newest = { at, what: entry.id };
          }
        }
      }
      for (const each of slots.values()) {
        if (
          !each.open &&
          each.closedAt !== undefined &&
          (newest === undefined || each.closedAt > newest.at)
        ) {
          newest = { at: each.closedAt, what: `window ${each.name}` };
        }
      }
      expected = newest?.what;
    }
    lastReopen = undefined;
    reopenedTabs = [];
    const own = firstWithTabs(page.appTabs().recentlyClosed);
    const after = own === undefined ? undefined : (own.closedAt ?? 0);
    // Main: the window closed last, and the newest close on another open window's list.
    const closedWindow = closedOrder.find((name) => !slotOf(name).open);
    const windowAt =
      closedWindow === undefined ? undefined : slotOf(closedWindow).closedAt;
    let other: undefined | { at: number; entry: string; slot: Slot };
    for (const each of openSlots()) {
      const entry =
        each === slot ? undefined : firstWithTabs(storedList(each.name));
      const at = entry?.closedAt ?? Number.NEGATIVE_INFINITY;
      if (entry !== undefined && (other === undefined || at > other.at)) {
        other = { at, entry: entry.id, slot: each };
      }
    }
    let label: string;
    if (
      other !== undefined &&
      (after === undefined || other.at > after) &&
      (windowAt === undefined || other.at >= windowAt)
    ) {
      other.slot.inbox.push({ entry: other.entry, kind: "reopen" });
      label = `asks ${other.slot.name} to reopen ${other.entry}`;
    } else if (
      closedWindow !== undefined &&
      !(after !== undefined && windowAt !== undefined && windowAt <= after)
    ) {
      await openSlot(slotOf(closedWindow));
      lastReopen = `window ${closedWindow}`;
      label = `brings back window ${closedWindow}`;
    } else if (own === undefined) {
      label = "has nothing to reopen";
    } else {
      reopenInWindow(slot, own.id);
      label = `reopens its own ${own.id}`;
    }
    if (settled) {
      settle();
      if (lastReopen !== expected) {
        fail(
          "newest",
          `the newest close was ${expected ?? "none"}, and ${lastReopen ?? "nothing"} came back`,
        );
      }
      // A reopened tab is found by the visit the reopen gave it.
      const mainVisits = mainGroups().tabs.map((tab) => visitIdOf(tab));
      for (const visitId of reopenedTabs) {
        const count = mainVisits.filter((each) => each === visitId).length;
        if (count !== 1) {
          fail(
            "reopenOnce",
            `reopened visit ${visitId} is in main's groups ${count.toString()} times`,
          );
        }
      }
      checkSettled();
    }
    return label;
  };

  for (const name of ["first", "second"] as const) {
    await openSlot(slotOf(name));
  }

  /** The tab a step names, among the tabs of the groups a window lists. */
  const listedTab = (page: Page, at: number) => {
    const listed = page.listed();
    const tabs = page
      .shown()
      .tabs.filter(
        (tab) => tab.group !== undefined && listed.includes(tab.group),
      );
    return tabs[at % Math.max(tabs.length, 1)];
  };
  /** A close the window put on its list, into the ledger. */
  const noteMade = (slot: Slot, page: Page, id: string) => {
    const entry = page.appTabs().recentlyClosed.find((each) => each.id === id);
    if (entry !== undefined) {
      ledger.set(id, {
        byAgent: false,
        closedAt: entry.closedAt ?? 0,
        holder: slot.name,
      });
    }
  };
  /** A whole group onto the window's list and off its sidebar (`closeGroups`, `listClosedGroup`, `groups.close`). */
  const closeGroupInWindow = (slot: Slot, page: Page, group: string) => {
    const state = page.shown();
    const closing = keptOfClosing(tabsIn(state, group));
    const id = fresh("closed-") as TabId;
    if (closing.length > 0) {
      const isPinned = state.groups?.[group]?.pinned === true;
      page.listClosed((current) =>
        withGroupClosed(current, groupLayoutOf(state, group), closing, {
          id,
          pathname: groupHref(group),
          ...(isPinned ? { pinned: true } : {}),
          project: undefined,
        }),
      );
      noteMade(slot, page, id);
    }
    const order = page.listed();
    page.listChange(tabGroupListCommand("unlistGroups", { groups: [group] }));
    page.ask("dropGroup", group);
    moveOff(page, group, order);
    return `${slot.name}: close group ${group} (${id})`;
  };

  const doStep = async (step: ClosedListStep): Promise<string | undefined> => {
    switch (step.kind) {
      case "command": {
        const slot = slotOf(step.window);
        const page = slot.open ? slot.page : undefined;
        if (!page) {
          return undefined;
        }
        const command = commandOf(step.ask, page.shown(), () => fresh("new-"));
        page.command(command);
        return `${step.window}: ${command.op} ${JSON.stringify(command.args)}`;
      }
      case "close": {
        const slot = slotOf(step.window);
        const page = slot.open ? slot.page : undefined;
        const tab = page && listedTab(page, step.tab);
        if (!page || tab?.group === undefined) {
          return undefined;
        }
        const { group } = tab;
        const state = page.shown();
        const layout = groupLayoutOf(state, group);
        if (step.what === "group") {
          return closeGroupInWindow(slot, page, group);
        }
        if (step.what === "side") {
          // `closeSideOf`: a group of one side closes whole.
          const side = sideIndexOf(layout, tab.id);
          if (side === undefined || layout.sides.length < 2) {
            return `${closeGroupInWindow(slot, page, group)}, as the side of ${tab.id}`;
          }
          const closing = keptOfClosing(layout.sides[side]?.tabs ?? []);
          const id = fresh("closed-") as TabId;
          page.listClosed((current) =>
            withSideClosed(current, layout, side, closing, {
              id,
              pathname: groupHref(group),
            }),
          );
          noteMade(slot, page, id);
          page.ask("closeSide", group, side);
          return `${step.window}: close side ${side.toString()} of ${group} (${id})`;
        }
        // `requestClose`: a group's last tab closes the group.
        if (
          state.tabs.every((each) => each.group !== group || each.id === tab.id)
        ) {
          return `${closeGroupInWindow(slot, page, group)}, as its last tab ${tab.id}`;
        }
        const id = fresh("closed-") as TabId;
        page.listClosed((current) =>
          withTabClosed(current, layout, tab, {
            id,
            pathname: groupHref(group),
          }),
        );
        noteMade(slot, page, id);
        page.ask("closeTab", tab.id, {});
        return `${step.window}: close tab ${tab.id} of ${group} (${id})`;
      }
      case "reopen": {
        const slot = slotOf(step.window);
        if (!slot.open) {
          return undefined;
        }
        const label = await reopenClosedTab(slot, step.settled);
        return `${step.window}: Reopen Closed Tab${step.settled ? " with nothing on its way" : ""}, ${label}`;
      }
      case "navigate": {
        const slot = slotOf(step.window);
        const page = slot.open ? slot.page : undefined;
        if (!page) {
          return undefined;
        }
        const listed = page.listed();
        const pathname =
          listed.length === 0
            ? "/chats"
            : groupHref(listed[step.group % listed.length] ?? "");
        goTo(page, pathname);
        return `${step.window}: goes to ${pathname}, writing its tabs`;
      }
      case "showGroup": {
        // The sidebar's `show` of a group no other window lists, open or
        // closed to come back (`showHere`).
        const slot = slotOf(step.window);
        const page = slot.open ? slot.page : undefined;
        if (!page) {
          return undefined;
        }
        const listedElsewhere = SLOTS.filter(
          (name) => name !== step.window,
        ).flatMap(listedBy);
        const free = [
          ...new Set(
            mainGroups().tabs.flatMap((tab) =>
              tab.group === undefined ? [] : [tab.group],
            ),
          ),
        ].filter(
          (group) =>
            !listedElsewhere.includes(group) && !page.listed().includes(group),
        );
        const group = free[step.group % Math.max(free.length, 1)];
        if (group === undefined) {
          return undefined;
        }
        page.listChange(tabGroupListCommand("listGroup", { group }));
        goTo(page, groupHref(group));
        return `${step.window}: shows ${group} here`;
      }
      case "reload": {
        const slot = slotOf(step.window);
        if (!slot.open) {
          return undefined;
        }
        leavePage(slot);
        await load(slot);
        return `${step.window}: reloads`;
      }
      case "closeWindow": {
        const slot = slotOf(step.window);
        if (!slot.open) {
          return undefined;
        }
        leavePage(slot);
        slot.open = false;
        slot.page = undefined;
        slot.closedAt = clock;
        ids.forgetAppWindowName(slot.contents.id);
        closedOrder.unshift(slot.name);
        return `${step.window}: closes, to come back`;
      }
      case "openWindow": {
        const slot = slotOf(step.window);
        if (slot.open) {
          return undefined;
        }
        const isNew = !slot.everOpened;
        await openSlot(slot);
        return isNew
          ? `${step.window}: opens as a new window`
          : `${step.window}: comes back`;
      }
      case "agentClose":
      case "agentCloseGroup": {
        const state = mainGroups();
        const tabIds = state.tabs.map((tab) => tab.id);
        const groups = [
          ...new Set([
            ...state.tabs.flatMap((tab) =>
              tab.group === undefined ? [] : [tab.group],
            ),
            "group:c",
          ]),
        ];
        const action =
          step.kind === "agentClose"
            ? {
                kind: "close" as const,
                tabId: tabIds[step.tab % Math.max(tabIds.length, 1)] ?? "none",
              }
            : {
                group: groups[step.group % groups.length] ?? "group:c",
                kind: "closeGroup" as const,
              };
        // `closeForAgent` in agent-tab-asks.ts.
        const close = agentTabClose(
          state,
          { action },
          {
            hostedPageOwner: () => undefined,
            hostedPagesOf: () => [],
            isOnScreen: () => false,
            newTabId: fresh("pinned-new-"),
            personUsed: () => false,
          },
        );
        if (close === undefined || "refused" in close || "workedIn" in close) {
          return undefined;
        }
        const id = fresh("agent-closed-") as TabId;
        const onList =
          close.closed === undefined
            ? undefined
            : agentCloseOnList(state, close.closed, id);
        const isNoneOpen = openSlots().length === 0;
        if (close.closed !== undefined && onList !== undefined) {
          const { group } = close.closed;
          kept.putOnClosedList(group, onList);
          const [holder] = [...SLOTS, "waiting" as const].filter(
            (each) =>
              (each === "waiting" || slotOf(each).everOpened) &&
              listOf(each).some((entry) => entry.id === id),
          );
          if (holder === undefined) {
            fail(
              "noLoss",
              `the agent's close ${id} of ${group} went on no list`,
            );
          } else {
            const entry = listOf(holder).find((each) => each.id === id);
            ledger.set(id, {
              byAgent: true,
              closedAt: entry?.closedAt ?? 0,
              holder,
            });
          }
          const isListed = SLOTS.some((name) => listedBy(name).includes(group));
          if (isNoneOpen && !isListed && holder !== "waiting") {
            fail(
              "waiting",
              `the agent's close ${id} with no window open went on ${holder ?? "no list"}`,
            );
          }
        }
        for (const command of close.commands) {
          applyAsk({ command, id: fresh("main-") });
        }
        const what =
          action.kind === "close"
            ? `tab ${action.tabId}`
            : `group ${action.group}`;
        return `agent: close ${what}${isNoneOpen ? " with no window open" : ""}${onList === undefined ? ", keeping nothing" : ` (${id})`}`;
      }
      case "agentOpen": {
        const group =
          ["group:a", "group:b", "group:c"][step.group] ?? "group:c";
        made += 1;
        const id = StoreId.TabSchema.parse(
          `tab_${made.toString().padStart(26, "0")}`,
        );
        const open = agentPageInNamedGroup(
          mainGroups(),
          { group, isOnScreen: false, url: "https://example.com/" },
          { id, now: 0 },
        );
        if ("refused" in open) {
          return undefined;
        }
        applyAsk({ command: open.command, id: fresh("main-") });
        applyAsk({
          command: { args: [id, CHAT], op: "markOpenedBy" },
          id: fresh("main-"),
        });
        return `agent: open its page ${id} in ${group}`;
      }
      case "toMain": {
        const slot = slotOf(step.window);
        const sent = slot.outbox[0];
        if (sent === undefined || !toMain(slot)) {
          return undefined;
        }
        return `${step.window} → main: ${
          sent.kind === "tabs"
            ? `${sent.ask.command.op}${
                sent.ask.command.op === "closedChanged"
                  ? ` ${JSON.stringify(sent.ask.command.args[0], (key, value: unknown) => (key === "added" && Array.isArray(value) ? value.map((each: { id: string }) => each.id) : value))}`
                  : ""
              }`
            : `${sent.key}${sent.key === APP_TABS_KEY ? ` [${closesIn(sent.value)}]` : ""}`
        }`;
      }
      case "toWindow": {
        const slot = slotOf(step.window);
        const told = slot.inbox[0];
        if (told === undefined || !toWindow(slot)) {
          return undefined;
        }
        return `main → ${step.window}: ${
          told.kind === "tabs"
            ? `tabs changed${told.told.answers === undefined ? "" : `, answering ${told.told.answers}`}${told.told.changes
                .flatMap(([, key, value]) =>
                  key === APP_TABS_KEY
                    ? [`, closed list [${closesIn(value)}]`]
                    : [],
                )
                .join("")}`
            : told.kind === "reopen"
              ? `reopen ${told.entry}`
              : `${told.key}${told.key === APP_TABS_KEY ? ` [${closesIn(told.value)}]` : ""}`
        }`;
      }
    }
  };

  try {
    for (const step of steps) {
      clock += 10;
      vi.setSystemTime(clock);
      let label: string | undefined;
      try {
        label = await doStep(step);
      } catch (error) {
        fail(
          "throws",
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error),
        );
        label = `${step.kind} threw`;
      }
      upkeepAll();
      if (label === undefined) {
        continue;
      }
      checkStep();
      record.push({ label, violations });
      if (violations.length > 0) {
        return record;
      }
      violations = [];
    }
    settle();
    checkStep();
    checkSettled();
    record.push({ label: "everything on its way arrives", violations });
    return record;
  } finally {
    vi.useRealTimers();
    vi.doUnmock("@/electron-main/lib/get-workspace-folder");
    vi.doUnmock("electron");
    vi.doUnmock("@/electron-main/lib/electron-logger");
    fs.rmSync(dir, { force: true, recursive: true });
  }
}

/** A played sequence as a story, each step with the rules it broke. */
function storyOf(record: Awaited<ReturnType<typeof playClosedList>>) {
  return record
    .map(({ label, violations }) =>
      [label, ...violations.map((each) => `  ${each}`)].join("\n"),
    )
    .join("\n");
}

it(
  "keeps the closed list whole whatever order windows', main's and an agent's closes and reopens arrive in",
  { timeout: 3_600_000 },
  async () => {
    const env: Record<string, string | undefined> = process.env;
    const result = await fc.check(
      fc.asyncProperty(
        fc.array(closedListStepArb, { maxLength: 50, size: "max" }),
        async (steps) =>
          !(await playClosedList(steps)).some(
            ({ violations }) => violations.length > 0,
          ),
      ),
      {
        numRuns: Number(env.CLOSED_LIST_SEQUENCES ?? 40),
        seed: Number(env.CLOSED_LIST_SEQUENCES_SEED ?? 1),
      },
    );
    const [shortest] = result.counterexample ?? [];
    if (shortest) {
      expect.fail(
        `found after ${result.numRuns.toString()} sequences, seed ${String(result.seed)}\n${storyOf(await playClosedList(shortest))}`,
      );
    }
  },
);

/**
 * Shortest sequences the property found that once broke a rule, kept so
 * each runs every time. The comments tell what went wrong then.
 */
const CLOSED_LIST_REGRESSIONS: {
  name: string;
  steps: ClosedListStep[];
}[] = [
  {
    // agent: close tab a1 (agent-closed-2)
    // agent: close group group:a (agent-closed-5)
    // first: close tab a1 of group:a (closed-7)
    // everything on its way arrives
    //   BROKE "Once every message has arrived, every close not reopened is
    //   on its window's list": closed-7 is not on first's stored list
    //
    // `first` wrote its list with closed-7 before it heard main's two
    // tells. Main told whole tabs then, which the window took in as they
    // were, with no closed-7, and wrote back, so closed-7 went. Main now
    // tells only what it adds (`TabsChanged.closed`), which the window
    // merges into its own list.
    name: "a person's close made while main's tells are on their way",
    steps: [
      { kind: "agentClose", tab: 0 },
      { group: 0, kind: "agentCloseGroup" },
      { kind: "close", tab: 0, what: "tab", window: "first" },
    ],
  },
  {
    // agent: close tab b1 (agent-closed-2)
    // agent: close tab b2 (agent-closed-5)
    // first: Reopen Closed Tab, asks second to reopen agent-closed-5
    // everything on its way arrives
    //   BROKE "A close reopened stays off every list": agent-closed-5 was
    //   reopened and is on second's stored list
    //
    // `second` echoed main's first whole-tabs tell, which had
    // agent-closed-2 and not agent-closed-5, then reopened agent-closed-5.
    // Main merged the echo, put agent-closed-5 back as one the window had
    // not heard, and told the window, which took it in after the reopen, so
    // Reopen Closed Tab brought the same tabs back a second time.
    name: "an agent's close reopened while main's tells are on their way",
    steps: [
      { kind: "agentClose", tab: 3 },
      { kind: "agentClose", tab: 3 },
      { kind: "reopen", settled: false, window: "first" },
    ],
  },
  {
    // agent: close tab c1 (agent-closed-2)
    // third: opens as a new window
    //   BROKE "A close no window lists waits for the next window to open,
    //   which shows it": agent-closed-2 waited for a window, and third
    //   opened, keeping it and not showing it
    //
    // A window opened with no tabs kept (New Window) took the closes
    // waiting in tabs with none (`takeClosesWaiting`), which the window
    // read as nothing kept, so it showed no closes and its first write took
    // the close off.
    name: "an agent's close waiting for a window, and a new window opens",
    steps: [
      { kind: "agentClose", tab: 5 },
      { kind: "openWindow", window: "third" },
    ],
  },
  {
    // agent: close group group:a (agent-closed-2)
    // everything on its way arrives
    //   BROKE "No window lists a group with no tabs once it has heard the
    //   change that emptied it": first lists group:a with no tabs
    //
    // Main dropped the group's tabs, and the window that listed it kept it
    // as a row with nothing in it, standing on it: its upkeep ran only on a
    // new address. It now runs too when a listed group is left with no tabs.
    name: "an agent's close of the group a window is on",
    steps: [{ group: 0, kind: "agentCloseGroup" }],
  },
  {
    // first: shows group:c here
    // agent: close group group:a (agent-closed-2)
    // first: close group group:c (closed-4)
    // everything on its way arrives
    //   BROKE "No window lists a group with no tabs once it has heard the
    //   change that emptied it": first lists group:a with no tabs
    //
    // The person's close moved the window onto group:a, which still had
    // its tabs there, and the agent's drop of it arrived after: the window
    // stood on an empty group until the next screen it opened landed in it.
    name: "an agent's group close crossing a person's close of another group",
    steps: [
      { group: 0, kind: "showGroup", window: "first" },
      { group: 0, kind: "agentCloseGroup" },
      { kind: "close", tab: 3, what: "group", window: "first" },
    ],
  },
];

it.each(CLOSED_LIST_REGRESSIONS)(
  "keeps the closed list whole: $name",
  async ({ steps }) => {
    const record = await playClosedList(steps);
    if (record.some(({ violations }) => violations.length > 0)) {
      expect.fail(storyOf(record));
    }
  },
);
