import { type TabVisit, type WindowTab } from "@/shared/window/window-tab";
import { visitIdOf } from "@/shared/window/tab-history";
import { splitTabGroups } from "@/shared/window/tab-members";
import { TabIdSchema } from "@/shared/tabs";
import {
  browserTargetOrNull,
  StoreId,
} from "@instrument-org/workspace/schemas";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type ClosedEntry } from "./closed-list";

/** The tabs open, the closed list, and the pages main has up or kept, as each test sets them. */
const state = vi.hoisted(() => ({
  closed: [] as unknown[],
  historyOff: false,
  kept: [] as string[],
  live: [] as string[],
  open: [] as unknown[],
  tell: () => undefined as void,
}));
const manager = vi.hoisted(() => ({
  browser: {
    closeTarget: vi.fn(() => Promise.resolve()),
    listTargets: () => Promise.resolve(state.live.map((id) => ({ id }))),
  },
  callOff: vi.fn(),
  closeForReopen: vi.fn(() => Promise.resolve()),
  forgetKeptPage: vi.fn(() => manager.callOff),
  keptPages: () => state.kept,
  setGuestsPutAway: vi.fn(),
}));

vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => manager,
}));
vi.mock("@/electron-main/lib/main-place", () => ({
  browserSessionDir: () => "/machine/browser/session",
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("@/electron-main/lib/load-note", () => ({
  countPageTabsWith: vi.fn(),
  noteLoad: vi.fn(),
}));
vi.mock("./preferences", () => ({ isHistoryOff: () => state.historyOff }));
vi.mock("./tab-service", () => ({ tabMembersIn: () => state.open }));
vi.mock("./kept-state", () => ({
  everyClosedEntry: () => state.closed,
  everyKeptTabs: () => [{ file: "window", keys: {} }],
  onTabGroupsKept: (listener: () => void) => {
    state.tell = listener;
    return () => undefined;
  },
}));

const { followTabsWithGuests, reopenablePages } = await import("./tab-guests");

const page = () =>
  ({
    group: "group:a",
    id: StoreId.newTabId(),
    kind: "page",
    openedAt: 1,
  }) satisfies WindowTab;
const step = () =>
  ({
    kind: "page",
    openedAt: 1,
    visitId: StoreId.newTabId(),
  }) satisfies TabVisit;
const entry = (tab: WindowTab, closedAt = 1): ClosedEntry => ({
  closedAt,
  groupTab: tab,
  id: TabIdSchema.parse(`closed_${tab.id}`),
  pathname: "/",
});
const targetOf = (tab: WindowTab) => browserTargetOrNull(visitIdOf(tab));

/** What the tabs changing does, once it has been followed. */
async function change(next: { closed: ClosedEntry[]; open: WindowTab[] }) {
  state.closed = next.closed;
  state.open = [...splitTabGroups({ activeByGroup: {}, tabs: next.open })];
  state.tell();
  await new Promise((resolve) => {
    setImmediate(() => setImmediate(resolve));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  state.historyOff = false;
  state.kept = [];
  state.live = [];
  followTabsWithGuests();
});

describe("a closed tab's page", () => {
  const tab = page();

  it.each([
    { historyOff: false, name: "is closed for a reopen", reopens: true },
    {
      historyOff: true,
      name: "is closed with nothing kept while history is off",
      reopens: false,
    },
  ])("$name", async ({ historyOff, reopens }) => {
    state.historyOff = historyOff;
    state.live = [String(targetOf(tab))];
    await change({ closed: [], open: [tab] });
    await change({ closed: [entry(tab)], open: [] });
    expect(manager.closeForReopen).toHaveBeenCalledTimes(reopens ? 1 : 0);
    expect(manager.browser.closeTarget).toHaveBeenCalledTimes(reopens ? 0 : 1);
  });

  it("is closed for a reopen where only the Undo of a chat's delete has it", async () => {
    state.live = [String(targetOf(tab))];
    await change({ closed: [], open: [tab] });
    await change({ closed: [], open: [] });
    expect(manager.closeForReopen.mock.calls).toEqual([[targetOf(tab)]]);
    expect(manager.browser.closeTarget).not.toHaveBeenCalled();
  });

  it("is forgotten as it leaves the closed list, unless a tab has it again", async () => {
    state.kept = [String(targetOf(tab))];
    await change({ closed: [entry(tab)], open: [] });
    expect(manager.forgetKeptPage).not.toHaveBeenCalled();

    await change({ closed: [], open: [] });
    await change({ closed: [], open: [] });
    expect(manager.forgetKeptPage.mock.calls).toEqual([[targetOf(tab)]]);
    expect(manager.callOff).not.toHaveBeenCalled();

    await change({ closed: [], open: [tab] });
    expect(manager.callOff).toHaveBeenCalledTimes(1);
  });
});

describe("reopenablePages", () => {
  it("has the pages of the newest 25 closes, each tab's steps included", () => {
    const behind = step();
    const ahead = step();
    const newest = { ...page(), future: [ahead], past: [behind] };
    const older = Array.from({ length: 25 }, page);
    const pages = reopenablePages([
      ...older.map((tab, at) => entry(tab, 100 - at)),
      entry(newest, 200),
    ]);
    expect(pages).toEqual(
      new Set([newest, behind, ahead, ...older.slice(0, 24)].map(visitIdOf)),
    );
  });
});
