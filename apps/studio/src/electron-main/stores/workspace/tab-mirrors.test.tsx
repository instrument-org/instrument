import { NO_CHAT_TAB } from "@/client/components/window/agent-opens";
import {
  joinTabGroups,
  splitTabGroups,
} from "@/client/components/window/tab-members";
import { type WindowTabs } from "@/client/components/window/tab-model";
import { type TabCommand } from "@/client/components/window/tab-ops";
import {
  type AgentClosed,
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import fc from "fast-check";
import { createStore } from "jotai";
import { afterEach, expect, it, vi } from "vitest";

import { type ChatId, StoreId } from "@instrument-org/workspace/electron";

import { workingTabOf } from "@/shared/working-tab";

import { agentGroupChange } from "./agent-group-changes";
import {
  agentPageInNamedGroup,
  agentPageOpen,
  chatGroupGiven,
  groupsWorkedIn,
} from "./agent-page-opens";
import { agentTabClose } from "./agent-tab-closes";
import { changesOfAsk, tabMembersIn } from "./tab-service";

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
 * close (`agentTabClose`), which
 * a window with nothing of its own on the way must hear of while it still
 * shows what closed. With a window open it also opens pages into a group it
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
  inFlight: Set<string>;
  outbox: TabsAsk[];
} = {
  hear: () => undefined,
  inFlight: new Set(),
  outbox: [],
};

/**
 * One window: its own `window-tabs.ts`, with a bridge that queues what it
 * asks and hears what it is told. It notes each agent's close it hears while
 * no ask of its own is unanswered that it does not show as it hears it: main
 * tells a close with the change that makes it, which the window has to put
 * on its closed list from the tabs it still shows.
 */
async function openWindow(
  initial: Map<string, unknown>,
  missed: AgentClosed[],
) {
  vi.resetModules();
  const own = {
    hear: (_told: TabsChanged) => undefined as void,
    inFlight: new Set<string>(),
    outbox: [] as TabsAsk[],
  };
  running = own;
  window.api.keptState = {
    askTabs: (ask) => {
      running.outbox.push(ask);
      running.inFlight.add(ask.id);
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
  const { onAgentClosed } = await import("@/client/lib/kept-state");
  const store = createStore();
  // Mounted, as a drawn window's are, so it hears main's answers.
  store.sub(windowTabsAtom, () => undefined);
  onAgentClosed((closed) => {
    const { tabs } = store.get(windowTabsAtom);
    const isShown =
      closed.tab === undefined
        ? tabs.some((tab) => tab.group === closed.group)
        : tabs.some(
            (tab) => tab.id === closed.tab && tab.group === closed.group,
          );
    if (own.inFlight.size === 0 && !isShown) {
      missed.push(closed);
    }
  });
  return {
    ask: (command: TabCommand) => {
      running = own;
      store.set(tabsChangeAtom, command);
    },
    hear: (told: TabsChanged) => {
      running = own;
      own.hear(told);
      if (told.answers !== undefined) {
        own.inFlight.delete(told.answers);
      }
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
  const missed: AgentClosed[] = [];
  const windows = new Map<WindowName, Awaited<ReturnType<typeof openWindow>>>();
  for (const name of WINDOWS) {
    windows.set(name, await openWindow(initial, missed));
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
  const tell = (
    asker: undefined | WindowName,
    ask: TabsAsk,
    closed?: AgentClosed,
  ) => {
    const changes = main.ask(asker, ask);
    const shared = changes.filter(([file]) => file !== WINDOW_KEPT_FILE);
    const told = closed === undefined || shared.length === 0 ? {} : { closed };
    for (const name of WINDOWS) {
      if (name === asker) {
        inbox.get(name)?.push({ answers: ask.id, changes, ...told });
      } else if (shared.length > 0) {
        inbox.get(name)?.push({ changes: shared, ...told });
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
          isListedOpen: () => true,
          newTabId: fresh(),
          personUsed: () => false,
        },
      );
      if (close !== undefined && !("error" in close)) {
        close.commands.forEach((command, at) => {
          tell(
            undefined,
            { command, id: `agent-${fresh()}` },
            at === close.commands.length - 1 ? close.closed : undefined,
          );
        });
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
      if (!("error" in open)) {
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
      if (!("error" in change)) {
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
      const request = {
        action:
          ask.kind === "open"
            ? {
                kind: "open" as const,
                show: ask.show,
                target: { kind: "page" as const, url: "https://example.com/" },
              }
            : {
                kind: "adopt" as const,
                tabId: id,
                url: "https://example.com/",
              },
        chatId: chat,
      };
      const placeOpen = () =>
        agentPageOpen(
          joinTabGroups(main.members(undefined)).tabs,
          isWorkedIn,
          request,
          { id, now: 0 },
        );
      let open = placeOpen();
      if (!isWindowOpen && open && "error" in open) {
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
      if (open !== undefined && !("error" in open)) {
        if (open.command !== undefined) {
          tell(undefined, { command: open.command, id: `agent-${fresh()}` });
        }
        tell(undefined, {
          command: { args: [open.id, chat], op: "markOpenedBy" },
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
    missed,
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

it(
  "ends with every window showing the tabs main keeps, whatever order two windows' and an agent's changes arrive in",
  { timeout: 60_000 },
  async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 40 }), async (steps) => {
        const { missed, windows } = await play(steps);
        for (const { main, name, shown } of windows) {
          expect({ name, shown }).toEqual({ name, shown: main });
        }
        expect(missed).toEqual([]);
      }),
      { numRuns: 150, seed: 1 },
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
    expect(open).toMatchObject({ group: inClosedWindow, id });
    // The chat has its group, so none is given.
    expect(
      chatGroupGiven(tabs(), chatInClosedWindow, {
        group: "group:given",
        id: StoreId.newTabId(),
      }),
    ).toBeUndefined();
    if (open === undefined || "error" in open || open.command === undefined) {
      throw new Error("the agent's page did not open");
    }
    main.ask(undefined, { command: open.command, id: "agent-open" });

    // The closed window, back, reads the groups main keeps.
    const reopened = await openWindow(main.members(undefined), []);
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
    // list reads the chat's group by (`agentChatTab`), is the chat's there.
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
    expect(openFor(CHAT_WITH_NO_TAB)).toEqual({ error: NO_CHAT_TAB });
  },
);
