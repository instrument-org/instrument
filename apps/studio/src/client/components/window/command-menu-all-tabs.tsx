import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { noResultsFor } from "@/client/lib/no-results";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { foldWords, matchName } from "@/shared/name-match";
import { sideShare } from "@/shared/window/side-widths";
import { projectsGroupIn } from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { useAtomValue } from "jotai";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { type Project } from "./chats";
import { GroupRowLines } from "./group-row-lines";
import { useTabPictures } from "./hover-pictures";
import { type OpenGroupRow, useOpenGroupRows } from "./open-group-rows";
import { windowTabGroupsAtom } from "./open-groups";
import { ProjectMark } from "./project-mark";
import {
  projectWellsAtom,
  rowBadge,
  sidebarRows,
  unpinnedWellsAtom,
} from "./project-wells";
import { TabMark } from "./row-half";
import { useShell } from "./shell-context";
import { type TabGroup, useOpenGroups } from "./tab-groups";
import { useTabTitle } from "./tab-title";
import { useWindowTabs } from "./window-tabs";

const NO_GROUPS: readonly string[] = [];

/** The shape of a group on screen where none is drawn to measure. */
const SHAPE_DEFAULT = { ratio: 4 / 3, width: 1000 };

/** A tab group in the list: its sidebar row, and what the words typed found in it. */
interface ListedGroup {
  /** The project its row wears as a badge, as its sidebar row does (`rowBadge`). */
  badge: Project | undefined;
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
      const badge = rowBadge(entry, well, projects);
      const whole = {
        badge,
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

/** How wide and how tall the group on screen is drawn, which the group beside the list is drawn to. */
function shapeOnScreen() {
  const row = document.querySelector("[data-group-up] [data-group-sides]");
  const box = row?.getBoundingClientRect();
  return box && box.width > 0 && box.height > 0
    ? { ratio: box.width / box.height, width: box.width }
    : SHAPE_DEFAULT;
}

/**
 * The command menu's list of every tab group in this window (All tabs): each
 * as its sidebar row, in the sidebar's order, and beside the list the group
 * picked as it would come up, each side's tabs over a picture of the one it
 * shows. Up and down move through the groups, right and left along the
 * picked group's tabs, and Return brings up the group with the tab picked
 * showing. Words typed keep the groups that have a tab they find, each
 * coming up with that tab picked. Backspace in the empty field goes back to
 * the menu's own rows.
 */
export function AllTabsMenu({
  back,
  close,
  field,
  listId,
  showTab,
}: {
  /** Goes back to the menu's own rows. */
  back: () => void;
  close: () => void;
  /** The menu's field, drawn over the list. */
  field: (field: {
    activeId: string | undefined;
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
  const here = useWindowTabs().active?.group;

  // The group and the tab picked for these words: a tab picked by hand, none
  // (`null`) once left steps back off the tabs, or the one the words found.
  const [picked, setPicked] = useState<{
    group: string;
    isKeyed: boolean;
    tab?: null | string;
    words: string;
  }>();
  const kept =
    picked?.words === words
      ? listed.find((each) => each.group === picked.group)
      : undefined;
  const current =
    kept ??
    (words === "" ? listed.find((each) => each.group === here) : undefined) ??
    listed[0];
  const tabs = current?.row.sides.flatMap((side) => side.tabs) ?? [];
  const tabId =
    kept !== undefined && picked?.tab !== undefined
      ? picked.tab
      : current?.found;
  const tab = tabs.find((each) => each.id === tabId);

  // Where the pointer last moved to on the list: the rows changing under a
  // pointer at rest send a move to the place it already was, which picks
  // nothing.
  const pointer = useRef<{ x: number; y: number }>(undefined);
  const activeId =
    current === undefined ? undefined : `${listId}-${current.group}`;
  const isKeyed = picked?.isKeyed !== false;
  useEffect(() => {
    if (isKeyed && activeId !== undefined) {
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId, isKeyed]);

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
    close();
    if (to) {
      showTab(to);
    } else if (group.group !== here) {
      shell.showGroup(group.group, here === undefined ? {} : { from: here });
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    const input = event.currentTarget;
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
    // Right steps onto the tabs only from the end of the words, and left
    // along them only while one is picked: any other is the caret's.
    const at = tab === undefined ? -1 : tabs.indexOf(tab);
    const isAtEnd =
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length;
    if (event.key === "ArrowRight" && (at !== -1 || isAtEnd)) {
      event.preventDefault();
      const next = tabs[Math.min(tabs.length - 1, at + 1)];
      if (next) {
        setPicked({
          group: current.group,
          isKeyed: true,
          tab: next.id,
          words,
        });
      }
      return;
    }
    if (event.key === "ArrowLeft" && at !== -1) {
      event.preventDefault();
      setPicked({
        group: current.group,
        isKeyed: true,
        tab: tabs[at - 1]?.id ?? null,
        words,
      });
    }
  };

  const onRowMove = (group: string, event: MouseEvent) => {
    const last = pointer.current;
    pointer.current = { x: event.screenX, y: event.screenY };
    const hasMoved =
      last !== undefined &&
      (last.x !== event.screenX || last.y !== event.screenY);
    if (hasMoved && group !== current?.group) {
      setPicked({ group, isKeyed: false, words });
    }
  };

  return (
    <>
      {field({ activeId, onKeyDown, onValueChange: setSearch, value: search })}
      {current === undefined ? (
        <div className="flex h-24 flex-col items-center justify-center gap-1 text-[13px] text-muted-foreground">
          {noResultsFor(words)}
        </div>
      ) : (
        // A press on a row or a tab must not take the caret from the field.
        <div
          className="flex h-[min(33rem,calc(100vh/var(--content-zoom)-132px))] gap-2 px-2 pb-2"
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          <div
            aria-label="Tab groups"
            className="w-84 min-w-52 shrink overflow-y-auto scroll-fade-y"
            id={listId}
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
                        <span className="truncate">{section.heading.name}</span>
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
                    onMove={onRowMove}
                    onPress={() => {
                      go(group, undefined, "click");
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
          <GroupBeside
            group={current}
            key={current.group}
            onPress={(to) => {
              go(current, to, "click");
            }}
            picked={tab}
          />
        </div>
      )}
    </>
  );
}

/** A tab group in the list, as its row in the sidebar (`GroupRowLines`). */
function GroupOption({
  group,
  id,
  isHere,
  isPicked,
  onMove,
  onPress,
}: {
  group: ListedGroup;
  id: string;
  isHere: boolean;
  isPicked: boolean;
  onMove: (group: string, event: MouseEvent) => void;
  onPress: () => void;
}) {
  const { chatTitles } = useShell();
  const own = useWindowTabs().groupOwn[group.group];
  return (
    <div
      aria-selected={isPicked}
      // The command menu's own row for a tab group.
      className="relative flex cursor-default flex-col items-stretch rounded-lg px-2.5 py-1.5 text-[13px] leading-5 font-medium text-foreground/85 outline-hidden select-none data-[selected=true]:bg-foreground/6 data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"
      data-selected={isPicked}
      id={id}
      onClick={onPress}
      onMouseMove={(event) => {
        onMove(group.group, event);
      }}
      role="option"
    >
      <GroupRowLines
        badge={group.badge}
        chatTitles={chatTitles}
        held={own?.lead}
        isOnScreen={isHere}
        name={own?.name}
        sides={group.row.sides}
        titleRanges={group.titleRanges}
      />
    </div>
  );
}

/**
 * The group picked, beside the list, in the shape the group on screen has:
 * each side as wide as its share of the split, its tabs in a row over the
 * picture of the tab it shows (`useTabPictures`), which is the one picked
 * when that is on the side, else the one up there. A tab with no picture,
 * which nobody has had up yet, is its mark and title on a blank card.
 */
function GroupBeside({
  group,
  onPress,
  picked,
}: {
  group: ListedGroup;
  onPress: (tab: WindowTab) => void;
  picked: undefined | WindowTab;
}) {
  const { chatTitles } = useShell();
  const appsBySlug = useAppsBySlug();
  const titleOfTab = useTabTitle(chatTitles);
  const own = useWindowTabs().groupOwn[group.group];
  const { sides } = group.row;
  const pictures = useTabPictures(sides.flatMap((side) => side.tabs));
  const [shape] = useState(shapeOnScreen);
  const leftShare =
    sides.length < 2
      ? 1
      : sideShare({
          chatSide: own?.chatSide,
          room: shape.width,
          share: own?.share,
          sideWidth: own?.sideWidth,
        });
  // The tab picked is kept in sight in its side's row of tabs.
  const pickedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    pickedRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [picked?.id]);
  return (
    <div className="[container-type:size] flex min-w-96 flex-1 items-center justify-center rounded-xl bg-ground p-3">
      <div
        className="flex gap-2"
        style={{
          height: `min(100cqh, calc(100cqw / ${shape.ratio.toString()}))`,
          width: `min(100cqw, calc(100cqh * ${shape.ratio.toString()}))`,
        }}
      >
        {sides.map((side, at) => {
          const shown =
            side.tabs.find((tab) => tab.id === picked?.id) ?? side.up;
          const picture = pictures.get(shown.id);
          return (
            <div
              className="flex min-w-0 basis-0 flex-col gap-1.5"
              key={side.tabs[0]?.id ?? at}
              style={{ flexGrow: at === 0 ? leftShare : 1 - leftShare }}
            >
              <div className="flex h-7 shrink-0 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto scroll-fade-x">
                {side.tabs.map((tab) => (
                  <div
                    className={cn(
                      "flex h-7 items-center gap-1.5 rounded-md px-2 text-xs leading-4",
                      // The tab picked keeps its whole name, up to a width, and
                      // the rest give way to it before the row scrolls.
                      tab.id === picked?.id
                        ? "max-w-56 shrink-0 bg-foreground/10 font-medium text-foreground"
                        : "max-w-44 min-w-20 shrink",
                      tab.id !== picked?.id &&
                        (tab === shown
                          ? "font-medium text-foreground/85"
                          : "text-muted-foreground"),
                    )}
                    key={tab.id}
                    onClick={() => {
                      onPress(tab);
                    }}
                    ref={tab.id === picked?.id ? pickedRef : undefined}
                  >
                    <TabMark
                      appsBySlug={appsBySlug}
                      chatTitles={chatTitles}
                      tab={tab}
                    />
                    <span className="truncate">
                      <FuzzyHighlight
                        ranges={group.tabRanges.get(tab.id) ?? null}
                        text={titleOfTab(tab)}
                      />
                    </span>
                  </div>
                ))}
              </div>
              <div
                className="min-h-0 flex-1 overflow-hidden rounded-lg bg-background shadow-xs ring-1 ring-foreground/8"
                onClick={() => {
                  onPress(shown);
                }}
              >
                {picture === undefined ? (
                  <div className="flex size-full flex-col items-center justify-center gap-4 px-4 text-xs text-muted-foreground">
                    <span className="scale-[2.25] opacity-50">
                      <TabMark
                        appsBySlug={appsBySlug}
                        chatTitles={chatTitles}
                        tab={shown}
                      />
                    </span>
                    <span className="max-w-full truncate">
                      {titleOfTab(shown)}
                    </span>
                  </div>
                ) : (
                  <img
                    alt=""
                    className="block size-full object-cover object-top-left"
                    // Drawn with the group rather than a frame after it.
                    decoding="sync"
                    src={picture}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
