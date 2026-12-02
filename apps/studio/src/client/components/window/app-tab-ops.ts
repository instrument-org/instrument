import {
  addTab,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  duplicateTab,
  emptyTabsModel,
  insertTab,
  removeTab,
  reopenClosed,
  reorderTabs,
  selectAdjacent,
  selectByIndex,
  selectTab,
  setTabPathname,
} from "@/client/lib/tabs-model";
import { type ClosedChange } from "@/shared/kept-state";
import { type TabId, type TabsModel, TabsModelSchema } from "@/shared/tabs";

import { newestFirst } from "./closed-entry";

/**
 * Every change asked of a window's own tabs (`APP_TABS_KEY`: its strip, the
 * tab up, each tab's history and its closed list), by name, with what it
 * needs as plain data, as `tab-ops.ts` does for the tab groups. Main applies
 * them, one after another whichever asked, and is the one writer of the
 * value: a window shows its own asks over what main last told it, and main
 * puts its own changes (an agent's close, another window's merge) in the
 * same order. Ids and times are made by whoever asks.
 */

/** The chat with no chat open: the inbox, and where a tab opens when the last one closes. */
export const INBOX_HREF = "/chats";

export const APP_TAB_OPS = {
  addTab,
  /** What a change made to the closed list: entries added, in place of any with the same id, and ids taken off. */
  closedChanged: (model: TabsModel, change: ClosedChange): TabsModel =>
    withClosedChange(model, change),
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  duplicateTab,
  /** A tab arrived from another window, its keyboard and scrolling put back. */
  hasArrived: (model: TabsModel, { id }: { id: TabId }): TabsModel =>
    model.tabs.some((tab) => tab.id === id && tab.arrivingView !== undefined)
      ? {
          ...model,
          tabs: model.tabs.map((tab) => {
            if (tab.id !== id) {
              return tab;
            }
            const { arrivingView: _done, ...rest } = tab;
            return rest;
          }),
        }
      : model,
  insertTab,
  removeTab,
  /** A closed entry back, by its id; the newest with none named. */
  reopenClosed: (
    model: TabsModel,
    { entry, id }: { entry?: TabId; id: TabId },
  ): TabsModel => {
    const at =
      entry === undefined
        ? 0
        : model.recentlyClosed.findIndex((each) => each.id === entry);
    return at === -1 ? model : reopenClosed(model, { entry: at, id });
  },
  reorderTabs,
  selectAdjacent,
  /** A tab by its place in the strip, counted from one; nine is the last. */
  selectByPlace: (model: TabsModel, { place }: { place: number }) =>
    selectByIndex(model, {
      index: place >= 9 ? model.tabs.length - 1 : place - 1,
    }),
  selectTab,
  setTabPathname,
  /** One tab at `pathname` and nothing else, the closed list included: a window with no tab groups kept yet (`startTabGroupsFromZero`). */
  startOver: (
    _model: TabsModel,
    { id, pathname }: { id: TabId; pathname: string },
  ): TabsModel => ({
    recentlyClosed: [],
    selectedId: id,
    tabs: [{ id, pathname }],
  }),
} satisfies Record<string, (model: TabsModel, arg: never) => TabsModel>;

export type AppTabOp = keyof typeof APP_TAB_OPS;

/** What a change is handed, after the tabs. */
export type AppTabOpArg<K extends AppTabOp> = Parameters<
  (typeof APP_TAB_OPS)[K]
>[1];

/** One change to a window's own tabs, as it is asked for and sent. */
export interface AppTabCommand {
  arg: unknown;
  op: AppTabOp;
}

/** A change by its name and what it is handed, checked together where it is asked for. */
export function appTabCommand<K extends AppTabOp>(
  op: K,
  arg: AppTabOpArg<K>,
): AppTabCommand {
  return { arg, op };
}

export function isAppTabOp(op: string): op is AppTabOp {
  return Object.hasOwn(APP_TAB_OPS, op);
}

/** A window's tabs after one change. */
export function applyAppTabCommand(
  model: TabsModel,
  command: AppTabCommand,
): TabsModel {
  // Every change takes the tabs, then what it is handed, which a command
  // read off a wire can no longer be shown to pair with its name.
  const change = APP_TAB_OPS[command.op] as (
    model: TabsModel,
    arg: unknown,
  ) => TabsModel;
  return change(model, command.arg);
}

/** The closed list with a change made to it: the entries added, in place of any with the same id, the ones forgotten taken off, newest first. */
function withClosedChange(
  model: TabsModel,
  { added, forgotten }: ClosedChange,
): TabsModel {
  if (added.length === 0 && forgotten.length === 0) {
    return model;
  }
  const gone = new Set([...forgotten, ...added.map((entry) => entry.id)]);
  return {
    ...model,
    recentlyClosed: newestFirst([
      ...added,
      ...model.recentlyClosed.filter((entry) => !gone.has(entry.id)),
    ]),
  };
}

/**
 * Whether a kept tab stands on a website earlier builds opened at the
 * window's own level, an address no screen answers: such a tab is left out.
 */
function isWindowSite({ pathname }: { pathname: string }) {
  return pathname.startsWith("/sites/");
}

/**
 * The tabs a kept value gives a window, `initial` where it has none to show.
 * One with no tabs yet, as main writes for a window that has not opened,
 * still brings the closes an agent made for it.
 */
export function keptTabsOf(value: unknown, initial: TabsModel): TabsModel {
  const parsed = TabsModelSchema.safeParse(value);
  if (!parsed.success) {
    return initial;
  }
  const stored = {
    ...parsed.data,
    recentlyClosed: parsed.data.recentlyClosed.filter(
      (tab) => !isWindowSite(tab),
    ),
    tabs: parsed.data.tabs.filter((tab) => !isWindowSite(tab)),
  };
  if (stored.tabs.length === 0) {
    return { ...initial, recentlyClosed: stored.recentlyClosed };
  }
  // Keep selection pointing at a tab that still exists.
  if (stored.tabs.some((tab) => tab.id === stored.selectedId)) {
    return stored;
  }
  return { ...stored, selectedId: stored.tabs[0]?.id ?? null };
}

/** A window's first tabs: one tab, at the inbox. */
export function freshAppTabs(id: TabId): TabsModel {
  return addTab(emptyTabsModel(), { id, pathname: INBOX_HREF });
}
