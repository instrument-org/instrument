import {
  closeGroupSide,
  closeGroupTab,
  closeTabGroup,
} from "@/shared/tabs-model";
import { type WindowTab } from "./window-tab";
import { type TabId, type TabsModel } from "@/shared/tabs";

import {
  type GroupLayout,
  type GroupOwn,
  isBlankNewTab,
  restoreGroup,
  sideIndexOf,
  upsAmong,
} from "./tab-model";
import {
  closedGroupTabOf,
  closedSideOf,
  closedTabGroupOf,
} from "./closed-entry";
import { type SideWidth } from "./side-widths";
import { type TabOpArgs } from "./tab-ops";

/**
 * What a close puts on the window's closed list, and what reopening an entry
 * of it does. A blank new tab leaves nothing to bring back.
 */

/**
 * Where an entry goes: its id, the address of the group it closed in, and
 * the groups listed just above and below that group (`sidebarPlaceOf`).
 */
interface EntryPlace {
  id: TabId;
  pathname: string;
  sidebarPlace?: ClosedEntry["sidebarPlace"];
}

/**
 * Tabs as a close keeps them, each by `asClosed`: none when every one is a
 * blank new tab, and otherwise the blank ones too, so a split whose one side
 * is a new tab comes back as the split it was.
 */
export function keptOf(
  tabs: readonly WindowTab[],
  asClosed: (tab: WindowTab) => undefined | WindowTab = (tab) => tab,
): WindowTab[] {
  const kept = tabs.flatMap((tab) => {
    const closed = asClosed(tab);
    return closed ? [closed] : [];
  });
  return kept.every(isBlankNewTab) ? [] : kept;
}

/**
 * One tab's close, `tab` as it is kept, with its place among its own side's
 * tabs. A side's only tab takes the side with it, so it goes on as the side,
 * and comes back as one.
 */
export function withTabClosed(
  closed: TabsModel,
  layout: GroupLayout,
  tab: WindowTab,
  place: EntryPlace,
): TabsModel {
  if (isBlankNewTab(tab)) {
    return closed;
  }
  const side = sideIndexOf(layout, tab.id) ?? 0;
  const sideTabs = layout.sides[side]?.tabs ?? [];
  if (layout.sides.length === 2 && sideTabs.length === 1) {
    return closeGroupSide(closed, {
      ...place,
      // A reopened tab comes up with the keyboard.
      focused: true,
      side,
      tabs: [tab],
      up: 0,
    });
  }
  return closeGroupTab(closed, {
    ...place,
    index: sideTabs.findIndex((each) => each.id === tab.id),
    tab,
  });
}

/** One whole side's close, `kept` being its tabs as they are kept. */
export function withSideClosed(
  closed: TabsModel,
  layout: GroupLayout,
  side: 0 | 1,
  kept: readonly WindowTab[],
  place: EntryPlace,
): TabsModel {
  const up = layout.sides[side]?.up;
  return kept.length === 0
    ? closed
    : closeGroupSide(closed, {
        ...place,
        focused: layout.focused === side,
        side,
        tabs: kept,
        up: Math.max(
          0,
          kept.findIndex((each) => each.id === up),
        ),
      });
}

/**
 * What a group keeps of its own that its closed entry carries, so a reopen
 * brings it back: every close of a whole group reads it here.
 */
export function closedOwnOf(own: GroupOwn | undefined) {
  return {
    name: own?.name,
    namedByLink: own?.namedByLink,
    forOutsideLinks: own?.forOutsideLinks,
    namedForDraft: own?.namedForDraft,
    ...(own?.pinned === true ? { pinned: true } : {}),
    ...(own?.share === undefined ? {} : { share: own.share }),
    sidePanel: own?.sidePanel === true,
    ...(own?.sideWidth === undefined ? {} : { sideWidth: own.sideWidth }),
  };
}

/** A whole group's close, `kept` being its tabs as they are kept. */
export function withGroupClosed(
  closed: TabsModel,
  layout: GroupLayout,
  kept: readonly WindowTab[],
  place: EntryPlace & {
    name?: string | undefined;
    namedByLink?: true | undefined;
    forOutsideLinks?: true | undefined;
    namedForDraft?: string | undefined;
    pinned?: boolean;
    project?: string | undefined;
    share?: number;
    sidePanel?: boolean;
    sideWidth?: SideWidth;
  },
): TabsModel {
  const {
    forOutsideLinks,
    name,
    namedByLink,
    namedForDraft,
    project,
    ...rest
  } = place;
  return kept.length === 0
    ? closed
    : closeTabGroup(closed, {
        ...rest,
        ...(name === undefined ? {} : { name }),
        ...(namedByLink === undefined ? {} : { namedByLink }),
        ...(forOutsideLinks === undefined ? {} : { forOutsideLinks }),
        ...(namedForDraft === undefined ? {} : { namedForDraft }),
        ...(project === undefined ? {} : { project }),
        tabs: kept,
        ups: upsAmong(layout, kept),
      });
}

type ClosedEntry = TabsModel["recentlyClosed"][number];

/** A closed entry without some of its tabs, the rest as they stood; none for one left with nothing. */
export function withoutTabs(
  entry: ClosedEntry,
  isLeftOut: (tab: WindowTab) => boolean,
): ClosedEntry | undefined {
  const tabs = closedTabGroupOf(entry);
  if (!tabs) {
    const tab = closedGroupTabOf(entry);
    return tab && isLeftOut(tab) ? undefined : entry;
  }
  const left = tabs.filter((tab) => !isLeftOut(tab));
  if (left.length === tabs.length) {
    return entry;
  }
  const placeOf = (at: number) => {
    const up = tabs[at];
    return up ? left.indexOf(up) : -1;
  };
  const beside = placeOf(entry.ups?.beside ?? -1);
  return left.length === 0
    ? undefined
    : {
        ...entry,
        groupTabs: left,
        ...(entry.index !== undefined && {
          index: Math.max(0, placeOf(entry.index)),
        }),
        ...(entry.ups && {
          ups: {
            active: Math.max(0, placeOf(entry.ups.active)),
            ...(beside !== -1 && { beside }),
          },
        }),
      };
}

/**
 * The groups listed just above and below a group in a window's sidebar
 * list, which a closed entry keeps; none for a group the list does not have.
 */
export function sidebarPlaceOf(
  listed: readonly string[],
  group: string,
): ClosedEntry["sidebarPlace"] {
  const at = listed.indexOf(group);
  if (at === -1) {
    return undefined;
  }
  const after = listed[at - 1];
  const before = listed[at + 1];
  return {
    ...(after === undefined ? {} : { after }),
    ...(before === undefined ? {} : { before }),
  };
}

/**
 * What reopening an entry does: a side or a tab back into its group while it
 * is open (`isOpen`), or else a group of its own, a tab or a side alone
 * standing on the one side it has, listed where its group was (`place`:
 * just above the group that was below it, else just below the one that was
 * above it, else at the top), and a whole group with the name it had. Every
 * tab comes back under a new id (`again`), since a tab id is never opened
 * twice. None for an entry with no tabs.
 */
export function reopeningOf(
  entry: ClosedEntry,
  {
    again,
    isOpen,
  }: {
    again: (tab: WindowTab) => WindowTab;
    isOpen: (group: string) => boolean;
  },
):
  | undefined
  | { group: string; kind: "side"; placing: TabOpArgs<"reopenSide">[0] }
  | { group: string; kind: "tab"; placing: TabOpArgs<"reopenTab">[0] }
  | {
      isWholeGroup: boolean;
      kind: "group";
      name: string | undefined;
      place: { after?: string; before?: string } | undefined;
      tabs: readonly WindowTab[];
      ups: Parameters<typeof restoreGroup>[3];
    } {
  const place = entry.sidebarPlace;
  const side = closedSideOf(entry);
  if (side && isOpen(side.group)) {
    return {
      group: side.group,
      kind: "side",
      placing: { ...side, tabs: side.tabs.map(again) },
    };
  }
  const tab = closedGroupTabOf(entry);
  if (tab && isOpen(tab.group)) {
    return {
      group: tab.group,
      kind: "tab",
      placing: {
        index: entry.index ?? Number.POSITIVE_INFINITY,
        tab: again(tab),
      },
    };
  }
  if (side) {
    return {
      isWholeGroup: false,
      kind: "group",
      name: undefined,
      place,
      tabs: side.tabs.map((each) => ({ ...again(each), side: undefined })),
      ups: { active: side.up },
    };
  }
  const whole = closedTabGroupOf(entry);
  if (whole) {
    return {
      isWholeGroup: true,
      kind: "group",
      name: entry.name,
      place,
      tabs: whole.map(again),
      ups: entry.ups,
    };
  }
  return tab
    ? {
        isWholeGroup: false,
        kind: "group",
        name: undefined,
        place,
        tabs: [{ ...again(tab), side: undefined }],
        ups: entry.ups,
      }
    : undefined;
}
