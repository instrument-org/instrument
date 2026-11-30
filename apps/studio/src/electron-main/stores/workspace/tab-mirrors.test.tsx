import {
  joinTabGroups,
  splitTabGroups,
} from "@/client/components/window/tab-members";
import { type WindowTabs } from "@/client/components/window/tab-model";
import { type TabCommand } from "@/client/components/window/tab-ops";
import {
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import fc from "fast-check";
import { createStore } from "jotai";
import { afterEach, expect, it, vi } from "vitest";

import { type ChatId, StoreId } from "@instrument-org/workspace/electron";

import { agentPageOpen } from "./agent-page-opens";
import { changesOfAsk, tabMembersIn } from "./tab-service";

/**
 * Two windows and an agent changing the tabs at once, every message on its
 * way for as long as the sequence holds it: each window shows its own asks
 * at once over what main last told it, main applies every ask in the order
 * it arrives, and once everything has arrived each window shows what main
 * keeps. The windows are the real `window-tabs.ts`, one module each, and
 * main is `changesOfAsk` over the kept members as `serve-tab-asks.ts` runs it.
 * The agent also opens pages beside its chat's tab and gives a page it made
 * its tab, each as main answers it (`agentPageOpen`), then marked as its own.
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

/** What the agent asks that main answers itself, by the kind of the ask. */
const agentAskArb = fc.oneof(
  fc.record({
    kind: fc.constant("open" as const),
    show: fc.boolean(),
  }),
  fc.record({ kind: fc.constant("adopt" as const) }),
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
let running: { hear: (told: TabsChanged) => void; outbox: TabsAsk[] } = {
  hear: () => undefined,
  outbox: [],
};

/** One window: its own `window-tabs.ts`, with a bridge that queues what it asks and hears what it is told. */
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
    } else if (step.kind === "agentAsk") {
      // A tab id of its own, the same on every run of a sequence.
      made += 1;
      const id = StoreId.TabSchema.parse(
        `tab_${made.toString().padStart(26, "0")}`,
      );
      const open = agentPageOpen(
        joinTabGroups(main.members(undefined)).tabs,
        () => true,
        {
          action:
            step.ask.kind === "open"
              ? {
                  kind: "open",
                  show: step.ask.show,
                  target: { kind: "page", url: "https://example.com/" },
                }
              : { kind: "adopt", tabId: id, url: "https://example.com/" },
          chatId: CHAT,
        },
        { id, now: 0 },
      );
      if (open !== undefined && !("error" in open)) {
        if (open.command !== undefined) {
          tell(undefined, { command: open.command, id: `agent-${fresh()}` });
        }
        tell(undefined, {
          command: { args: [open.id, CHAT], op: "markOpenedBy" },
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
  return WINDOWS.map((name) => ({
    main: keptOf(joinTabGroups(main.members(name))),
    name,
    shown: keptOf(windows.get(name)?.shown() ?? start),
  }));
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
        for (const { main, name, shown } of await play(steps)) {
          expect({ name, shown }).toEqual({ name, shown: main });
        }
      }),
      { numRuns: 150, seed: 1 },
    );
  },
);
