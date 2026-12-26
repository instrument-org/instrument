import {
  commandMenuInPicturesAtom,
  commandMenuTabActionsAtom,
} from "@/client/atoms/command-menu";
import {
  SIDE_PANEL_WIDTH_MIN,
  sidePanelWidthAtom,
} from "@/client/atoms/tab-groups";
import { type CloseChord } from "@/client/atoms/tab-navigation-block";
import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { SwitchToTabIcon } from "@/client/components/icons/switch-to-tab-icon";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { DialogWindowContext } from "@/client/components/ui/dialog-window-hold";
import { useHoldWindow } from "@/client/hooks/use-hold-window";
import { noResultsFor } from "@/client/lib/no-results";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { projectWellCommand } from "@/shared/project-wells";
import { foldWords, matchName } from "@/shared/name-match";
import { leftWidthAt, sideShare } from "@/shared/window/side-widths";
import { groupLayoutOf, projectsGroupIn } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { XIcon } from "@phosphor-icons/react/X";
import { useAtom, useAtomValue } from "jotai";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { TAB_PICTURE, takePictures } from "./all-tabs-switch-motion";
import { useAppsBySlug } from "./apps-by-slug";
import { type Project } from "./chats";
import { type ScopedCommand } from "./command-menu-commands";
import {
  type PickedAction,
  PickedActions,
  usePickedTabCommands,
} from "./command-menu-all-tabs-actions";
import { GroupRowLines } from "./group-row-lines";
import { useTabPictureRatios, useTabPictures } from "./tab-pictures";
import { type OpenGroupRow, useOpenGroupRows } from "./open-group-rows";
import { windowTabGroupsAtom } from "./open-groups";
import { askForSecondClose, pinnedGroupCloses } from "./pinned-group-close";
import { ProjectMark } from "./project-mark";
import {
  groupPinOf,
  projectWellsAtom,
  rowShownProject,
  sidebarRows,
  unpinnedWellsAtom,
} from "./project-wells";
import { TabMark } from "./row-half";
import { useShell } from "./shell-context";
import { useSidePanel } from "./side-panel-state";
import { type TabGroup, useOpenGroups, useTabGroupActions } from "./tab-groups";
import { useTabTitle } from "./tab-title";
import { useWindowTabs, windowTabsAtom } from "./window-tabs";

const NO_GROUPS: readonly string[] = [];

/** How wide a picture beside the list is for its height. */
const PICTURE_SHAPE = 1.6;

/** A key the menu answers, said under it. */
interface KeyHint {
  className?: string;
  keys: string[];
  label: string;
}

/** The keys the list of tab groups answers. */
const LIST_HINTS: KeyHint[] = [
  { keys: ["Up", "Down"], label: "Tab groups" },
  { keys: ["Right"], label: "Tabs" },
  { keys: ["Enter"], label: "Switch to tab group" },
];

/** The keys answered among the pictures of the tab group's tabs. */
const PICTURE_HINTS: KeyHint[] = [
  { keys: ["Up", "Down", "Left", "Right"], label: "Tabs" },
  { keys: ["Enter"], label: "Switch to tab" },
  { keys: ["Escape"], label: "Tab groups" },
];

/**
 * At the far end in both, the window's close chords, which close what is
 * picked and go where the row has no room for them, and the command menu's,
 * which lists the actions of the tab picked, the close chords' among them.
 */
const CHORD_HINTS: KeyHint[] = [
  {
    className: "ml-auto @max-[56rem]:hidden",
    keys: [WINDOW_SHORTCUTS.closeTab.accelerator],
    label: "Close tab",
  },
  {
    className: "@max-[56rem]:hidden",
    keys: [WINDOW_SHORTCUTS.closeGroup.accelerator],
    label: "Close tab group",
  },
  {
    className: "@max-[56rem]:ml-auto",
    keys: [WINDOW_SHORTCUTS.commandMenu.accelerator],
    label: "Actions",
  },
];

/** The actions that bring another tab group or window up, which the menu goes away for. */
const BRINGS_UP = new Set([
  "duplicate-tab-group",
  "move-tab-group-to-new-window",
  "move-tab-to-new-group",
  "move-tab-to-new-window",
]);

/** A tab group in the list: its sidebar row, and what the words typed found in it. */
interface ListedGroup {
  /** The project its row names under its title, as its sidebar row does (`rowShownProject`). */
  shownProject: Project | undefined;
  /** The first of its tabs the words found, which the group comes up beside the list with. */
  found: string | undefined;
  group: string;
  row: OpenGroupRow;
  /** What the words matched in each tab's title, by tab id. */
  tabRanges: ReadonlyMap<string, number[]>;
  /** What the words matched in the row's title. */
  titleRanges: null | number[];
}

/** A run of the sidebar's rows under one heading: a project's, the pinned ones, or the rest. */
interface Section {
  groups: ListedGroup[];
  heading: "pinned" | "rest" | Project;
}

/**
 * Every tab group of this window in the sidebar's order, under the
 * sidebar's own headings: each project's, a folded one's included, then the
 * pinned ones, then the rest. With words typed, only the groups whose title
 * or one of whose tabs' titles they find.
 */
function useSections(words: string, enabled: boolean): Section[] {
  const { chatTitles, projects } = useShell();
  const { open } = useOpenGroups();
  const { groupOwn } = useWindowTabs();
  const wells = useAtomValue(projectWellsAtom);
  const unpinnedWells = useAtomValue(unpinnedWellsAtom);
  const listed = useAtomValue(windowTabGroupsAtom) ?? NO_GROUPS;
  const rows = useOpenGroupRows({ chatTitles, enabled });
  const titleOfTab = useTabTitle(chatTitles);
  const folded = foldWords(words);
  const sidebar = sidebarRows({
    groupUp: undefined,
    open,
    projects,
    projectsGroup: projectsGroupIn({ groups: groupOwn }, listed),
    shownAt: () => undefined,
    unpinnedWells,
    wells,
  });
  const listedOf = (
    entries: readonly TabGroup[],
    well: string | undefined,
  ): ListedGroup[] =>
    entries.flatMap((entry) => {
      const row = rows.find((each) => each.entry.group === entry.group);
      if (row === undefined) {
        return [];
      }
      const shownProject = rowShownProject(entry, well, projects);
      const whole = {
        shownProject,
        found: undefined,
        group: entry.group,
        row,
        tabRanges: new Map<string, number[]>(),
        titleRanges: null,
      };
      if (words === "") {
        return [whole];
      }
      const title = matchName(row.name, folded);
      const tabs = row.sides.flatMap((side) =>
        side.tabs.flatMap((tab) => {
          const match = matchName(titleOfTab(tab), folded);
          return match ? [[tab.id, match.ranges] as const] : [];
        }),
      );
      return title === null && tabs.length === 0
        ? []
        : [
            {
              ...whole,
              found: tabs[0]?.[0],
              tabRanges: new Map(tabs),
              titleRanges:
                row.name === row.title ? (title?.ranges ?? null) : null,
            },
          ];
    });
  const sections: Section[] = [
    ...sidebar.wells.map((well) => ({
      groups: listedOf(well.groups, well.project.id),
      heading: well.project,
    })),
    { groups: listedOf(sidebar.pinned, undefined), heading: "pinned" },
  ];
  for (const item of sidebar.loose) {
    if (item.kind === "well") {
      sections.push({
        groups: listedOf(item.well.groups, item.well.project.id),
        heading: item.well.project,
      });
      continue;
    }
    const last = sections.at(-1);
    const groups = listedOf([item.entry], undefined);
    if (last?.heading === "rest") {
      last.groups.push(...groups);
    } else {
      sections.push({ groups, heading: "rest" });
    }
  }
  return sections.filter((section) => section.groups.length > 0);
}

/** How many pictures stand in a row, for how many tabs there are. */
const columnsFor = (tabs: number) => (tabs < 2 ? 1 : tabs < 5 ? 2 : 3);

/** The tab an arrow key goes to from the one at `at`, by where their pictures stand; none past an edge. */
function tabToward(key: string, tabs: readonly WindowTab[], at: number) {
  const columns = columnsFor(tabs.length);
  const column = at % columns;
  switch (key) {
    case "ArrowDown": {
      // A last row with nothing right under goes to its last tab.
      return Math.floor(at / columns) < Math.floor((tabs.length - 1) / columns)
        ? tabs[Math.min(at + columns, tabs.length - 1)]
        : undefined;
    }
    case "ArrowLeft": {
      return column > 0 ? tabs[at - 1] : undefined;
    }
    case "ArrowRight": {
      return column < columns - 1 ? tabs[at + 1] : undefined;
    }
    case "ArrowUp": {
      return tabs[at - columns];
    }
    default: {
      return undefined;
    }
  }
}

/**
 * The command menu's list of every tab group in this window (All Tabs): each
 * as its sidebar row, in the sidebar's order from the top, and beside the
 * list a picture of each of the picked group's tabs. Up and down move
 * through the groups and Return brings one up; right steps in among its
 * pictures, on the tab in front, where the arrows go from one to the next
 * and Return brings up the group with that tab showing. Left past the first
 * of a row, or Escape, steps back out to the list. Words typed
 * keep the groups that have a tab they find, each coming up with that tab
 * picked. Backspace in the empty field goes back to the menu's own rows, as
 * Escape does when they were opened from there (`commandMenuBackAtom`).
 * The window's close chords close the tab picked and its group, as they
 * close the ones on screen, and the menu stays up with the pick on what
 * took their place; Reopen Closed Tab's brings the last one back. The
 * command menu's chord puts what the tab picked and its tab group can do
 * where the list was, to move through, search and run the same way, and
 * Escape, the chord again or Backspace in the empty field brings the list
 * back, as running one does unless it brings another tab group or window up.
 */
export function AllTabsMenu({
  back,
  close,
  closeGroups,
  field,
  listId,
  showTab,
}: {
  /** Goes back to the menu's own rows. */
  back: () => void;
  close: () => void;
  /** Closes the tab groups named, asking first when that stops a chat in them; `chord` is the close chord pressed. */
  closeGroups: (groups: string[], keep?: string, chord?: CloseChord) => void;
  /** The menu's field, drawn over the list. */
  field: (field: {
    activeId: string | undefined;
    /** Whether the field searches the actions of the tab picked. */
    isActions: boolean;
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
    onValueChange: (value: string) => void;
    value: string;
  }) => ReactNode;
  listId: string;
  /** Brings a tab of this window up with the keyboard, its group on screen. */
  showTab: (tab: WindowTab) => void;
}) {
  const shell = useShell();
  const [search, setSearch] = useState("");
  const words = useDeferredValue(search.trim());
  const sections = useSections(words, true);
  const listed = sections.flatMap((section) => section.groups);
  const { active, groupOwn } = useWindowTabs();
  const here = active?.group;
  const windowTabs = useAtomValue(windowTabsAtom);

  // The group and the tab picked for these words. With no group picked it
  // is the one on screen while nothing is typed, else the first listed. With
  // no tab picked by hand it is the one the words found, else the one that
  // has the keyboard in its group. `next` is the group the pick goes to once
  // a close takes its own, and `nextTab` the tab.
  const [picked, setPicked] = useState<{
    group: string;
    isKeyed: boolean;
    next?: string | undefined;
    nextTab?: string | undefined;
    tab?: string | undefined;
    words: string;
  }>();
  const kept =
    picked?.words === words
      ? (listed.find((each) => each.group === picked.group) ??
        listed.find((each) => each.group === picked.next))
      : undefined;
  const current =
    kept ??
    (words === "" ? listed.find((each) => each.group === here) : undefined) ??
    listed[0];
  const tabs = current?.row.sides.flatMap((side) => side.tabs) ?? [];
  const front =
    current === undefined
      ? undefined
      : (current.row.sides[groupLayoutOf(windowTabs, current.group).focused]
          ?.up ?? current.row.sides[0].up);
  // Whether the arrows are among the picked group's pictures, where a tab is
  // picked by hand.
  const [picturesAsked, setInPictures] = useAtom(commandMenuInPicturesAtom);
  const isInPictures =
    picturesAsked && kept !== undefined && kept.group === picked?.group;
  const tab =
    (isInPictures
      ? (tabs.find((each) => each.id === picked.tab) ??
        tabs.find((each) => each.id === picked.nextTab))
      : undefined) ??
    tabs.find((each) => each.id === current?.found) ??
    front;
  // How much of the window's width the side panel takes from the group on
  // screen, and from the group picked once that is on screen, in layout px.
  const panelWidth = Math.max(
    SIDE_PANEL_WIDTH_MIN,
    useAtomValue(sidePanelWidthAtom),
  );
  const panelHere = useSidePanel(here).isOpen ? panelWidth : 0;
  const panelPicked = useSidePanel(current?.group).isOpen ? panelWidth : 0;

  // Where the pointer last moved to on the list: the rows changing under a
  // pointer at rest send a move to the place it already was, which picks
  // nothing.
  const pointer = useRef<{ x: number; y: number }>(undefined);
  const list = useRef<HTMLDivElement>(null);
  const go = (
    group: ListedGroup,
    to: undefined | WindowTab,
    by: "click" | "key",
  ) => {
    rpcClient.window.noteCommandMenuPick
      .call({
        by,
        otherGroup: group.group !== here,
        place: "here",
        row: to ? "all-tabs-tab" : "all-tabs-group",
        switchToTab: false,
      })
      .catch(() => {
        // The log line is all it is for.
      });
    // The pictures beside the list grow into the window when they are of
    // the tabs the switch brings up, and it brings up one that was not. The
    // menu then goes and the switch is asked for once they are on their way.
    const up = group.row.sides.map((side) => ({
      hasTabsRow: side.tabs.length > 1,
      tab: (side.tabs.find((each) => each.id === to?.id) ?? side.up).id,
    }));
    const own = groupOwn[group.group];
    const grow =
      group === current &&
      (group.group !== here ||
        group.row.sides.some((side, at) => side.up.id !== up[at]?.tab))
        ? takePictures(
            document.getElementById(listId)?.parentElement ?? null,
            up,
            {
              leftWidth: (room) =>
                leftWidthAt(
                  sideShare({
                    chatSide: own?.chatSide,
                    room,
                    share: own?.share,
                    sideWidth: own?.sideWidth,
                  }),
                  room,
                ),
              widerBy: panelHere - panelPicked,
            },
          )
        : undefined;
    const show = () => {
      close();
      if (to) {
        showTab(to);
      } else if (group.group !== here) {
        shell.showGroup(group.group, here === undefined ? {} : { from: here });
      }
    };
    if (grow) {
      grow(show);
    } else {
      show();
    }
  };

  // The pick stays on a group while a close leaves it a tab, else goes to
  // the row after it, or the one before the last; among the pictures it goes
  // to the tab after the one closed in the same way.
  const pickPast = (
    group: ListedGroup,
    closing: undefined | WindowTab,
    isKeyed: boolean,
  ) => {
    const at = listed.indexOf(group);
    const its = group.row.sides.flatMap((side) => side.tabs);
    const from = isInPictures && group === current ? tab : undefined;
    const tabAt = closing === undefined ? -1 : its.indexOf(closing);
    setPicked({
      group: group.group,
      isKeyed,
      next: (listed[at + 1] ?? listed[at - 1])?.group,
      nextTab: (its[tabAt + 1] ?? its[tabAt - 1])?.id,
      tab: from?.id,
      words,
    });
    if (closing === undefined || its.length === 1) {
      setInPictures(false);
    }
  };
  const [pinnedCloses] = useState(pinnedGroupCloses);
  const closePicked = (chord: CloseChord) => {
    if (current === undefined) {
      return;
    }
    if (chord === "closeGroup" || tab === undefined) {
      pickPast(current, undefined, true);
      closeGroups([current.group], undefined, chord);
      return;
    }
    // A pinned group closes on a second press, as it does on screen.
    if (
      tabs.length === 1 &&
      groupOwn[current.group]?.pinned === true &&
      !pinnedCloses(current.group)
    ) {
      askForSecondClose(current.row.title);
      return;
    }
    pickPast(current, tab, true);
    shell.requestClose(tab.id, { chord });
  };
  const dialog = useContext(DialogWindowContext);
  useHoldWindow(true, {
    ancestors: dialog ? [...dialog.ancestors, dialog.key] : undefined,
    answers: [
      {
        chord: "closeTab",
        run: () => {
          closePicked("closeTab");
        },
      },
      {
        chord: "closeGroup",
        run: () => {
          closePicked("closeGroup");
        },
      },
      { chord: "reopenTab", run: shell.reopenTab },
    ],
    back: false,
    closeForLink: close,
    onClose: close,
  });

  // What the tab picked and its tab group can do, listed where the tab
  // groups were while the command menu's chord has asked for them.
  const [actionsAsked, setActionsAsked] = useAtom(commandMenuTabActionsAtom);
  const showsActions =
    actionsAsked && current !== undefined && tab !== undefined;
  useEffect(() => {
    if (actionsAsked && !showsActions) {
      setActionsAsked(false);
    }
  }, [actionsAsked, setActionsAsked, showsActions]);
  const commands = usePickedTabCommands({ closeGroups, tab });
  const [actionSearch, setActionSearch] = useState("");
  const [actionPicked, setActionPicked] = useState<{
    id: string;
    isKeyed: boolean;
  }>();
  // The actions start from the top with nothing typed each time they are
  // listed, and the tab groups come back with the one picked in sight.
  const [shownActions, setShownActions] = useState(showsActions);
  if (showsActions !== shownActions) {
    setShownActions(showsActions);
    setActionSearch("");
    setActionPicked(undefined);
    if (picked) {
      setPicked({ ...picked, isKeyed: true });
    }
  }
  const actionWords = actionSearch.trim();
  const actionsOf = (offered: readonly ScopedCommand[]): PickedAction[] => {
    const folded = foldWords(actionWords);
    return offered.flatMap(({ chord, icon, id, label, run }) => {
      const match =
        actionWords === "" ? { ranges: null } : matchName(label, folded);
      return match === null
        ? []
        : [
            {
              ...(chord === undefined ? {} : { chord }),
              icon,
              id,
              label,
              ranges: match.ranges,
              run: () => {
                // The menu's own list of tab groups to move the tab to.
                if (id === "move-tab-to-group") {
                  run();
                  back();
                  return;
                }
                if (BRINGS_UP.has(id)) {
                  close();
                } else {
                  setActionsAsked(false);
                }
                // The closes are the close chords', which keep the pick.
                if (id === "close-tab") {
                  closePicked("closeTab");
                } else if (id === "close-tab-group") {
                  closePicked("closeGroup");
                } else {
                  run();
                }
              },
            },
          ];
    });
  };
  const tabActions =
    current === undefined || tab === undefined
      ? []
      : actionsOf([
          {
            chord: "Enter",
            icon: <SwitchToTabIcon className="size-4" />,
            id: "switch-to-tab",
            label: "Switch to Tab",
            run: () => {
              go(current, tab, "key");
            },
          },
          ...commands.ofTab,
        ]);
  const groupActions = actionsOf(commands.ofGroup);
  const actions = [...tabActions, ...groupActions];
  const action =
    actions.find((each) => each.id === actionPicked?.id) ?? actions[0];
  const actionId = (id: string) => `${listId}-action-${id}`;

  const rows: readonly unknown[] = showsActions ? actions : listed;
  const row = showsActions ? action : current;
  const activeId = showsActions
    ? action && actionId(action.id)
    : current && `${listId}-${current.group}`;
  const tabOptionId = (id: string) => `${listId}-tab-${id}`;
  const isKeyed = (showsActions ? actionPicked : picked)?.isKeyed !== false;
  const isUnpicked = !showsActions && picked === undefined;
  const end =
    row === rows[0] ? "first" : row === rows.at(-1) ? "last" : undefined;
  useEffect(() => {
    if (!isKeyed || activeId === undefined) {
      return;
    }
    // The first row comes with the heading over it and the last with the
    // room under it, so the list is at that end and nothing fades there.
    if (end !== undefined && list.current) {
      list.current.scrollTop = end === "first" ? 0 : list.current.scrollHeight;
    } else {
      const shown = document.getElementById(activeId);
      shown?.scrollIntoView({ block: "nearest" });
      // A row the list opens on comes with about a row of what follows it.
      if (isUnpicked && shown && list.current && list.current.scrollTop > 0) {
        list.current.scrollTop += shown.offsetHeight;
      }
    }
  }, [activeId, end, isKeyed, isUnpicked]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    const input = event.currentTarget;
    if (showsActions) {
      if (event.key === "Backspace" && input.value === "") {
        event.preventDefault();
        setActionsAsked(false);
      } else if (event.key === "Enter") {
        event.preventDefault();
        action?.run();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const by = event.key === "ArrowDown" ? 1 : -1;
        const at = action === undefined ? -1 : actions.indexOf(action);
        // Cmd with an arrow goes to that end of the list.
        const next = event.metaKey
          ? by > 0
            ? actions.length - 1
            : 0
          : Math.max(0, Math.min(actions.length - 1, at + by));
        const id = actions[next]?.id;
        if (id !== undefined) {
          setActionPicked({ id, isKeyed: true });
        }
      }
      return;
    }
    if (event.key === "Backspace" && input.value === "") {
      event.preventDefault();
      back();
      return;
    }
    if (current === undefined) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (words === search.trim()) {
        go(current, tab, "key");
      }
      return;
    }
    const pickTab = (to: undefined | WindowTab) => {
      setPicked({ group: current.group, isKeyed: true, tab: to?.id, words });
    };
    if (isInPictures && event.key.startsWith("Arrow")) {
      event.preventDefault();
      const at = tab === undefined ? 0 : tabs.indexOf(tab);
      const to = tabToward(event.key, tabs, at);
      if (to !== undefined) {
        pickTab(to);
      } else if (
        event.key === "ArrowLeft" &&
        at % columnsFor(tabs.length) === 0
      ) {
        setInPictures(false);
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const by = event.key === "ArrowDown" ? 1 : -1;
      const at = listed.indexOf(current);
      // Cmd with an arrow goes to that end of the list.
      const next = event.metaKey
        ? by > 0
          ? listed.length - 1
          : 0
        : Math.max(0, Math.min(listed.length - 1, at + by));
      const group = listed[next]?.group;
      if (group !== undefined) {
        setPicked({ group, isKeyed: true, words });
      }
      return;
    }
    // Left and right are the caret's in typed words, until right is pressed
    // at the end of them.
    if (
      event.key === "ArrowRight" &&
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length
    ) {
      event.preventDefault();
      pickTab(tab);
      setInPictures(true);
    }
  };

  const hasMovedTo = (event: MouseEvent) => {
    const last = pointer.current;
    pointer.current = { x: event.screenX, y: event.screenY };
    return (
      last !== undefined &&
      (last.x !== event.screenX || last.y !== event.screenY)
    );
  };
  const onRowMove = (group: string, event: MouseEvent) => {
    if (hasMovedTo(event) && group !== current?.group) {
      setPicked({ group, isKeyed: false, words });
      setInPictures(false);
    }
  };
  const onActionMove = (id: string, event: MouseEvent) => {
    if (hasMovedTo(event) && id !== action?.id) {
      setActionPicked({ id, isKeyed: false });
    }
  };

  return (
    <>
      {field({
        activeId:
          isInPictures && !showsActions && tab ? tabOptionId(tab.id) : activeId,
        isActions: showsActions,
        onKeyDown,
        onValueChange: showsActions
          ? setActionSearch
          : (value) => {
              setSearch(value);
              setInPictures(false);
            },
        value: showsActions ? actionSearch : search,
      })}
      {current === undefined ? (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-[13px] text-muted-foreground">
          {noResultsFor(words)}
        </div>
      ) : (
        // A press on a row or a tab must not take the caret from the field.
        <div
          className="flex h-[min(33rem,calc(100vh/var(--content-zoom)-168px))] gap-2 pl-2"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          {showsActions ? (
            <PickedActions
              groupName={groupOwn[current.group]?.name}
              id={listId}
              ofGroup={groupActions}
              ofTab={tabActions}
              onMove={onActionMove}
              optionId={actionId}
              picked={action?.id}
              ref={list}
              tab={tab}
              words={actionWords}
            />
          ) : (
            <div
              aria-label="Tab groups"
              className="mb-2 w-84 min-w-52 shrink overflow-y-auto scroll-fade-y"
              id={listId}
              ref={list}
              role="listbox"
            >
              {sections.map((section, index) => (
                <div
                  // The sections stand in the sidebar's order, which a search
                  // only takes from.
                  key={
                    typeof section.heading === "string"
                      ? `${section.heading}:${index.toString()}`
                      : section.heading.id
                  }
                >
                  {section.heading === "rest" ? (
                    index > 0 && (
                      <div className="px-2.5 py-2">
                        {/* A border, which is drawn one screen pixel thin. */}
                        <div className="h-px border-t-[0.5px]" />
                      </div>
                    )
                  ) : (
                    <div
                      className={cn(
                        "flex items-center gap-1.5 px-2.5 pb-1 text-xs leading-4 font-medium text-muted-foreground",
                        index === 0 ? "pt-1" : "pt-5",
                      )}
                    >
                      {section.heading === "pinned" ? (
                        "Pinned"
                      ) : (
                        <>
                          <ProjectMark project={section.heading} size="sm" />
                          <span className="truncate">
                            {section.heading.name}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                  {section.groups.map((group) => (
                    <GroupOption
                      group={group}
                      id={`${listId}-${group.group}`}
                      isHere={group.group === here}
                      isPicked={group === current}
                      key={group.group}
                      onClose={() => {
                        pickPast(group, undefined, false);
                        closeGroups([group.group]);
                      }}
                      onMove={onRowMove}
                      onPress={() => {
                        go(group, undefined, "click");
                      }}
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
          <GroupBeside
            group={current}
            isInPictures={isInPictures && !showsActions}
            key={current.group}
            onClose={(closing) => {
              pickPast(current, closing, false);
              shell.requestClose(closing.id);
            }}
            optionId={tabOptionId}
            onPress={(to) => {
              go(current, to, "click");
            }}
            picked={tab}
          />
        </div>
      )}
      {current !== undefined && (
        <div
          aria-hidden
          className="@container flex h-9 shrink-0 items-center gap-4 overflow-hidden border-t-[0.5px] px-4.5 text-xs whitespace-nowrap text-muted-foreground"
        >
          {(showsActions
            ? ([
                { keys: ["Up", "Down"], label: "Actions" },
                // The action Return runs, which gives way to the hints beside it.
                ...(action
                  ? [
                      {
                        className: "min-w-0 shrink",
                        keys: ["Enter"],
                        label: action.label,
                      },
                    ]
                  : []),
                {
                  className: "ml-auto",
                  keys: ["Escape"],
                  label: "Back to tabs",
                },
              ] satisfies KeyHint[])
            : [...(isInPictures ? PICTURE_HINTS : LIST_HINTS), ...CHORD_HINTS]
          ).map(({ className, keys, label }: KeyHint) => (
            <span
              className={cn("flex shrink-0 items-center gap-1.5", className)}
              key={keys.join(" ")}
            >
              <span className="flex gap-0.5">
                {keys.map((key) => (
                  <ShortcutKeys accelerator={key} key={key} />
                ))}
              </span>
              <span className="truncate">{label}</span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/** A tab group in the list, as its row in the sidebar (`GroupRowLines`), its pin and X under the pointer. */
function GroupOption({
  group,
  id,
  isHere,
  isPicked,
  onClose,
  onMove,
  onPress,
}: {
  group: ListedGroup;
  id: string;
  isHere: boolean;
  isPicked: boolean;
  onClose: () => void;
  onMove: (group: string, event: MouseEvent) => void;
  onPress: () => void;
}) {
  const { chatTitles, projects } = useShell();
  const own = useWindowTabs().groupOwn[group.group];
  const groupActions = useTabGroupActions();
  const [wells, changeWells] = useAtom(projectWellsAtom);
  const pin = groupPinOf(group.row.entry, projects, wells);
  return (
    <div
      aria-selected={isPicked}
      // The command menu's own row for a tab group.
      className="group/row relative flex cursor-default flex-col items-stretch rounded-lg px-2.5 py-1.5 text-[13px] leading-5 font-medium text-foreground/85 outline-hidden select-none data-[selected=true]:bg-foreground/6 data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"
      data-selected={isPicked}
      id={id}
      onClick={onPress}
      onMouseMove={(event) => {
        onMove(group.group, event);
      }}
      role="option"
    >
      <GroupRowLines
        shownProject={group.shownProject}
        chatTitles={chatTitles}
        close={{
          ...(isPicked
            ? { chord: WINDOW_SHORTCUTS.closeGroup.accelerator }
            : {}),
          label: WINDOW_SHORTCUTS.closeGroup.label,
          run: onClose,
        }}
        held={own?.lead}
        isOnScreen={isHere}
        name={own?.name}
        pin={
          pin.kind === "group"
            ? {
                isPinned: pin.isPinned,
                run: () => {
                  groupActions.pin(group.group, !pin.isPinned);
                },
              }
            : // A pinned project's own heading says it is pinned.
              pin.isPinned
              ? undefined
              : {
                  isPinned: false,
                  label: "Pin Project to Sidebar",
                  run: () => {
                    changeWells(
                      projectWellCommand("pin", { id: pin.project.id }),
                    );
                  },
                }
        }
        sides={group.row.sides}
        titleRanges={group.titleRanges}
      />
    </div>
  );
}

/**
 * The tabs of the group picked, beside the list, both sides of a split
 * together: a picture of each (`useTabPictures`) over its title, one alone,
 * two across, or three from five tabs on, scrolling past what fits. One is
 * ringed: the tab Return brings up and Close Tab closes, in the brand color
 * once the arrows are among the pictures. A lone tab is ringed only then. A
 * tab with no picture, which nobody has had up yet, is its mark on a blank
 * card.
 */
function GroupBeside({
  group,
  isInPictures,
  onClose,
  onPress,
  optionId,
  picked,
}: {
  group: ListedGroup;
  isInPictures: boolean;
  onClose: (tab: WindowTab) => void;
  onPress: (tab: WindowTab) => void;
  /** A tab's element id. */
  optionId: (tab: string) => string;
  picked: undefined | WindowTab;
}) {
  const { chatTitles } = useShell();
  const appsBySlug = useAppsBySlug();
  const titleOfTab = useTabTitle(chatTitles);
  const tabs = group.row.sides.flatMap((side) => side.tabs);
  const pictures = useTabPictures(tabs);
  const ratios = useTabPictureRatios(tabs);
  const columns = columnsFor(tabs.length);
  // How much of a picture's height is the app's toolbar over the page, which
  // is cut off it.
  const [toolbar] = useState(() => {
    const height =
      document.querySelector<HTMLElement>("[data-group-up] [data-side-page]")
        ?.offsetHeight ?? 0;
    return height > TOOLBAR_HEIGHT * 2 ? TOOLBAR_HEIGHT / height : 0;
  });
  const pickedRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    pickedRef.current?.scrollIntoView({ block: "nearest" });
  }, [picked?.id]);
  return (
    <div className="flex min-w-96 flex-1 overflow-y-auto border-l-[0.5px] scroll-fade-y p-3">
      <div
        aria-label="Tabs"
        className={cn(
          "m-auto grid w-full gap-x-3 gap-y-3.5",
          columns === 1
            ? "max-w-130"
            : columns === 2
              ? "grid-cols-2"
              : "grid-cols-3",
        )}
        role="listbox"
      >
        {tabs.map((tab) => {
          const picture = pictures.get(tab.id);
          const isPicked = tab.id === picked?.id;
          // How tall the picture is for its card: as wide as the card, and
          // taller when that leaves its foot short of the card's.
          const height = Math.max(
            PICTURE_SHAPE / (ratios.get(tab.id) ?? PICTURE_SHAPE),
            1 / (1 - toolbar),
          );
          return (
            <div
              aria-selected={isPicked}
              className="group/tab relative min-w-0 scroll-m-3"
              id={optionId(tab.id)}
              key={tab.id}
              onClick={() => {
                onPress(tab);
              }}
              ref={isPicked ? pickedRef : undefined}
              role="option"
            >
              <div
                className={cn(
                  "relative aspect-[1.6] overflow-hidden rounded-lg bg-foreground/6 shadow-xs outline-offset-2 after:absolute after:inset-0 after:rounded-lg after:ring-1 after:ring-foreground/10 after:ring-inset group-hover/tab:after:bg-foreground/5",
                  isPicked &&
                    (isInPictures
                      ? "outline-[2.5px] outline-brand-500 dark:outline-brand-400"
                      : tabs.length > 1 && "outline-2 outline-foreground/50"),
                )}
                {...{ [TAB_PICTURE]: tab.id }}
              >
                {picture === undefined ? (
                  <div className="grid size-full place-items-center">
                    <span className="scale-[2.25] opacity-60">
                      <TabMark
                        appsBySlug={appsBySlug}
                        chatTitles={chatTitles}
                        tab={tab}
                      />
                    </span>
                  </div>
                ) : (
                  <img
                    alt=""
                    className="absolute left-0 max-w-none"
                    // Drawn with the group rather than a frame after it.
                    decoding="sync"
                    src={picture}
                    style={{
                      height: `${(height * 100).toString()}%`,
                      top: `${(-toolbar * height * 100).toString()}%`,
                    }}
                  />
                )}
              </div>
              <div
                className={cn(
                  "mt-1.75 px-1 text-center text-xs leading-4 text-balance wrap-anywhere",
                  columns === 3 ? "line-clamp-2 min-h-8" : "line-clamp-1",
                  isPicked ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <FuzzyHighlight
                  ranges={group.tabRanges.get(tab.id) ?? null}
                  text={titleOfTab(tab)}
                />
              </div>
              <button
                aria-label={`Close ${titleOfTab(tab)}`}
                className="absolute -top-1.75 -right-1.75 hidden size-5 place-items-center rounded-full bg-popover text-foreground shadow-float-sm group-hover/tab:grid hover:bg-accent"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab);
                }}
                tabIndex={-1}
                type="button"
              >
                <XIcon className="size-3" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
