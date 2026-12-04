import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import {
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
} from "@/client/atoms/tab-groups";
import { zoomAtom } from "@/client/atoms/zoom";
import { layoutMoveInZoom } from "@/client/lib/motion";
import { NetworkStatusIndicator } from "@/client/components/network-status/network-status-pill";
import { type RailBounds } from "@/client/components/studio-sidebar-rail";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/client/components/ui/avatar";
import { UpdateStatusIndicator } from "@/client/components/update-status-indicator";
import { useInlineRename } from "@/client/hooks/use-inline-rename";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { Input } from "@/client/components/ui/input";
import { plainGroupName } from "@instrument-org/shared";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { getInitials } from "@/client/lib/get-initials";
import { cn, isMacOS } from "@/client/lib/utils";
import { SCREENS } from "@/shared/instrument-screens";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { type ChatId } from "@instrument-org/workspace/client";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { ChordHint } from "./chord-hint";
import { HistoryButton, HistoryPopover } from "./recently-closed-menu";
import { PopoverAnchor } from "@/client/components/ui/popover";
import {
  groupChordLabel,
  groupChordNumbers,
  heldHintAtom,
  sidebarRowOrderAtom,
} from "./held-chord-hints";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
} from "motion/react";
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";

import { GroupRowMenu, type GroupRowMenuActions } from "./group-row-menu";
import { HelpButton } from "./help-button";
import { sidebarTopInset } from "./inbox-toggle";
import { isAsking } from "./chat-mark";
import { type Project } from "./chats";
import { type ProjectMarkSpec } from "./project-mark";
import { ProjectsHeading, useWellReorder, WellHead } from "./project-well-head";
import {
  groupPinOf,
  projectWellsAtom,
  rowBadge,
  sidebarRows,
  unpinnedWellsAtom,
  type WellRows,
} from "./project-wells";
import { projectWellCommand } from "@/shared/project-wells";
import { type SidebarPlace } from "@/shared/tabs";
import { tabGroupListCommand } from "./tab-group-list-ops";
import { projectsGroupIn } from "./tab-model";
import { useDeleteProject } from "./use-delete-project";
import { NoticeToasts } from "@/client/components/help/notices";
import { WhatsNewCard } from "./whats-new-card";
import { projectColor } from "./project-colors";
import { projectTint } from "./project-tint";
import { SoftKey } from "@/client/components/soft-key";
import { SidebarSearch } from "./sidebar-search";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { HoverPicture } from "./hover-picture";
import { useGroupPicture } from "./hover-pictures";
import { groupTitleOf, rowSidesOf } from "./group-leads";
import { stopHere } from "./row-shell";
import { GroupRowLines } from "./group-row-lines";
import { RowLinesView } from "./row-half";
import { quiet } from "./row-lines";
import { useTabNames } from "./tab-title";
import {
  pressGroupRow,
  useSidebarDrag,
  useSidebarTarget,
} from "./drag/use-sidebar-drag";
import { DROP_TONE } from "./drag/tone";
import {
  filledRoomAtom,
  LIST_GAP_PX,
  roomSnapsAtom,
  sidebarDropAtom,
} from "./sidebar-drop";
import { windowTabGroupsAtom } from "./open-groups";
import { isPinnedGroup, otherGroups, type TabGroup } from "./tab-groups";
import {
  useGroupLayout,
  useGroupLead,
  useGroupName,
  useWindowTabs,
} from "./window-tabs";
import { TabMenuAtPoint } from "./tab-menu-items";
import { isOnEmptySpace, WindowSpaceMenu } from "./window-space-menu";

/** Dragged narrower than this, the sidebar slides shut rather than stopping at its floor. */
const SIDEBAR_COLLAPSE_THRESHOLD = 140;
/** The least the group beside the sidebar or the side panel keeps while either is dragged wider. */
export const GROUP_WIDTH_MIN = 560;

/**
 * How wide the sidebar may be in a window whose sidebar and group share
 * `width`: the row less what the group keeps, within the sidebar's own floor
 * and ceiling. It slides shut under its floor, since the toggle brings it
 * back.
 */
export function sidebarBounds(width: number): RailBounds {
  return {
    collapse: SIDEBAR_COLLAPSE_THRESHOLD,
    initial: SIDEBAR_WIDTH_DEFAULT,
    max: Math.min(
      SIDEBAR_WIDTH_MAX,
      Math.max(SIDEBAR_WIDTH_MIN, width - GROUP_WIDTH_MIN),
    ),
    min: SIDEBAR_WIDTH_MIN,
  };
}

/**
 * The sidebar of tab groups down the window's left: the window's own row at
 * its top (past the traffic lights, the update pill at its end), search,
 * the Projects row (the row of the group that only ever shows the Projects
 * page, lit while it is up) and the wells of the projects pinned on this
 * computer (`project-wells.ts`), each with this window's groups in it, the
 * pinned groups under a Pinned heading while there are any, a plain line, New, and the loose groups under it, newest
 * first, among them the dashed well of a project unpinned while this window
 * had groups in it, until its last group closes; at its foot, the account,
 * History and Help. A row dragged within
 * the list lands where it is let go, in a well, pinned among the pinned
 * rows, or loose under New, which moves its row and files no chat; one dragged out goes
 * to a window of its own or to another window's list (`pressGroupRow`). A
 * tab or files held over it light the row they would join, or stand as the
 * row they would make in a room between rows (`StandingRow`). A well's head
 * folds it, and is carried to move it among the wells, or an unpinned
 * well's among the rows under New.
 */
export function GroupSidebar({
  chatTitles,
  groupUp,
  onClose,
  onCloseAll,
  onDuplicate,
  onNew,
  onNewProject,
  onPin,
  onReopenLast,
  onShow,
  open,
  projects,
}: {
  chatTitles: Map<ChatId, string>;
  /** The group this window shows. */
  groupUp: string | undefined;
  onClose: (group: string) => void;
  /** Closes several groups at once, from the row whose menu asked (`keep`). */
  onCloseAll: (groups: string[], keep: string) => void;
  /** A copy of a group just below it, up in the window. */
  onDuplicate: (entry: TabGroup) => void;
  /** New at the top of the loose rows, or a project's page in its well. */
  onNew: (project: string | undefined) => void;
  /** Makes a project, pinned to the sidebar as it lands. */
  onNewProject: () => void;
  /** Pins a group above the line, or takes it back down. */
  onPin: (group: string, pinned: boolean) => void;
  /** What was closed last back, as Shift+Cmd+T does, from the menu of the list's empty space. */
  onReopenLast: () => void;
  onShow: (group: string, options: { newWindow: boolean }) => void;
  open: TabGroup[];
  projects: Project[];
}) {
  const [spaceMenu, setSpaceMenu] = useState<{ x: number; y: number }>();
  const newHere = () => {
    onNew(undefined);
  };

  const { groupOwn, setGroupOwn } = useWindowTabs();
  const [wellsKept, changeWells] = useAtom(projectWellsAtom);
  const [unpinnedKept, setUnpinnedKept] = useAtom(unpinnedWellsAtom);
  const listGroup = useSetAtom(windowTabGroupsAtom);
  const deleteProject = useDeleteProject();
  const { carried, press: pressWell } = useWellReorder((id, before) => {
    changeWells(
      projectWellCommand("move", { id, ...(before ? { before } : {}) }),
    );
  });
  // The group up as the person folded its well, which folds with the rest;
  // a group that comes up in a folded well later stays out of it.
  const [foldedAway, setFoldedAway] = useState<string>();
  if (foldedAway !== undefined && foldedAway !== groupUp) {
    setFoldedAway(undefined);
  }
  const listed = useAtomValue(windowTabGroupsAtom) ?? NO_GROUPS;
  const projectsGroup = projectsGroupIn({ groups: groupOwn }, listed);
  const { loose, order, pinned, wells } = sidebarRows({
    foldedAway,
    groupUp,
    open,
    projects,
    projectsGroup,
    shownAt: (group) => groupOwn[group]?.shownAt,
    unpinnedWells: unpinnedKept,
    wells: wellsKept,
  });
  // An unpinned well carried among the rows under New moves its groups
  // there together, in their order, in front of the first group of the row
  // or well it is let go above, or after the last.
  const { carried: carriedLoose, press: pressLoose } = useWellReorder(
    (id, before) => {
      const moving = loose.find(
        (item) => item.kind === "well" && item.well.project.id === id,
      );
      if (moving?.kind !== "well") {
        return;
      }
      const groups = moving.well.groups.map((entry) => entry.group);
      if (before !== undefined && groups.includes(before)) {
        return;
      }
      const last = loose
        .flatMap((item) =>
          item.kind === "group"
            ? [item.entry.group]
            : item.well.groups.map((entry) => entry.group),
        )
        .filter((group) => !groups.includes(group))
        .at(-1);
      let at: SidebarPlace =
        before !== undefined
          ? { before }
          : last === undefined
            ? {}
            : { after: last };
      for (const group of groups) {
        listGroup(tabGroupListCommand("listGroup", { group, place: at }));
        if (before === undefined) {
          at = { after: group };
        }
      }
    },
    "loose",
  );
  const arriving = useArrivals(listed);
  const drop = useAtomValue(sidebarDropAtom);
  const navRef = useRef<HTMLElement>(null);
  useSidebarTarget(() => navRef.current);
  const { lifted } = useSidebarDrag();
  const roomSnaps = useAtomValue(roomSnapsAtom);
  const filled = useAtomValue(filledRoomAtom);
  const room = drop?.kind === "between" ? drop : undefined;
  const pinnedKey = [
    ...wells.map(
      (well) =>
        `${well.project.id}:${well.folded === true ? "folded" : "open"}`,
    ),
    ...pinned.map((entry) => entry.group),
    ...loose.flatMap((item) =>
      item.kind === "well"
        ? [`${item.well.project.id}:${item.well.folded ? "folded" : "open"}`]
        : [],
    ),
  ].join("\n");
  const glides = usePinGlide(
    pinnedKey,
    lifted !== undefined ||
      drop !== undefined ||
      carried !== undefined ||
      carriedLoose !== undefined,
  );
  const moves = { glides, pinnedKey };
  // The rows the list shows, in its order, which a row's menu closes around,
  // and the groups the chords pick by place, a folded well's head standing
  // for one.
  const shownRows = [
    ...wells.flatMap((well) => well.shown),
    ...pinned,
    ...loose.flatMap((item) =>
      item.kind === "group" ? [item.entry] : item.well.shown,
    ),
  ];
  const orderKey = order.join("\n");
  const setRowOrder = useSetAtom(sidebarRowOrderAtom);
  useEffect(() => {
    setRowOrder(orderKey === "" ? [] : orderKey.split("\n"));
    return () => {
      setRowOrder(undefined);
    };
  }, [setRowOrder, orderKey]);
  const groupNumbers =
    useAtomValue(heldHintAtom) === "groups"
      ? groupChordNumbers(order)
      : undefined;
  const menuOf = (entry: TabGroup): GroupRowMenuActions => {
    // Pinned rows stay open, as a browser's pinned tabs do.
    const closing = (around: TabGroup[]) => {
      const groups = around.flatMap((each) =>
        isPinnedGroup(each) ? [] : [each.group],
      );
      return groups.length === 0
        ? undefined
        : () => {
            onCloseAll(groups, entry.group);
          };
    };
    const at = shownRows.findIndex((each) => each.group === entry.group);
    const others = otherGroups(entry.group, open);
    const pin = groupPinOf(entry, projects, wellsKept);
    return {
      isPinned: entry.pinned,
      onClose: () => {
        onClose(entry.group);
      },
      onCloseAbove: at === -1 ? undefined : closing(shownRows.slice(0, at)),
      onCloseBelow: at === -1 ? undefined : closing(shownRows.slice(at + 1)),
      onCloseOthers:
        others.length === 0
          ? undefined
          : () => {
              onCloseAll(others, entry.group);
            },
      onDuplicate: () => {
        onDuplicate(entry);
      },
      onNewWindow: () => {
        onShow(entry.group, { newWindow: true });
      },
      onName: (name) => {
        setGroupOwn(entry.group, { name });
      },
      onTogglePin: () => {
        if (pin.kind === "project") {
          changeWells(
            projectWellCommand(pin.isPinned ? "unpin" : "pin", {
              id: pin.project.id,
            }),
          );
        } else {
          onPin(entry.group, !entry.pinned);
        }
      },
      ...(pin.kind === "project"
        ? { projectPin: { isPinned: pin.isPinned } }
        : {}),
    };
  };

  // A row's menu acts through this, so a row that kept an earlier menu
  // (`SidebarRow`) acts on the rows as they are when one is picked.
  const latest = useSteadyCallbacks({
    menuFor: (group: string) => {
      const entry = shownRows.find((each) => each.group === group);
      return entry === undefined ? undefined : menuOf(entry);
    },
  });

  // What the list shows in order, for the room a drag opens in it: the
  // items from the one it opens in front of on move aside. A well moves
  // aside whole, and only the rows of the well the room opens in move on
  // their own, its ground stretching under them.
  const items = [
    ":projects",
    ...wells.flatMap((well) => [
      `well:${well.project.id}`,
      `head:${well.project.id}`,
      ...well.shown.map((entry) => `row:${entry.group}`),
    ]),
    ...(pinned.length > 0 ? [":pinned"] : []),
    ...pinned.map((entry) => `row:${entry.group}`),
    ":divider",
    ":new",
    ...loose.flatMap((item) =>
      item.kind === "group"
        ? [`row:${item.entry.group}`]
        : [
            `unpinned:${item.well.project.id}`,
            `head:${item.well.project.id}`,
            ...item.well.shown.map((entry) => `row:${entry.group}`),
          ],
    ),
  ];
  const roomAt = room?.before === undefined ? -1 : items.indexOf(room.before);
  const shiftOf = (item: string) =>
    room && roomAt !== -1 && items.indexOf(item) >= roomAt ? room.gap : 0;
  const place = (item: string, { isInMovedWell = false } = {}) => {
    const shift = isInMovedWell ? 0 : shiftOf(item);
    return {
      item,
      ...(shift === 0 ? {} : { shift }),
      snaps: roomSnaps,
    };
  };
  const listItem = (
    entry: TabGroup,
    section: "pinned" | "rest",
    options?: { isInMovedWell: boolean; well: string },
  ) => (
    <SidebarRow
      {...(section === "rest" && options === undefined
        ? { loose: entry.group }
        : {})}
      badge={rowBadge(entry, options?.well, projects)}
      chatTitles={chatTitles}
      chord={groupNumbers?.get(entry.group)}
      entry={entry}
      isArriving={arriving.has(entry.group) && entry.group !== filled}
      isDropInto={drop?.kind === "into" && drop.group === entry.group}
      isLifted={lifted === entry.group}
      isUp={entry.group === groupUp}
      key={`row:${entry.group}`}
      menu={menuOf(entry)}
      menuFor={latest.menuFor}
      onClose={onClose}
      onShow={onShow}
      section={section}
      well={options?.well}
      {...moves}
      {...place(`row:${entry.group}`, options)}
    />
  );
  // A pinned well, or one under New for a project unpinned while this
  // window had groups in it, which is dashed and lighter, its pin unfilled.
  const wellItem = (well: WellRows, isPinned: boolean) => {
    const { id } = well.project;
    const item = isPinned ? `well:${id}` : `unpinned:${id}`;
    const isMoved = shiftOf(item) !== 0;
    const stretch =
      room && !isMoved && room.place.project === id && room.gap > 0
        ? room.gap
        : 0;
    return (
      <ListItem
        // One key either way, so a well unpinned glides down to its place.
        key={`well:${id}`}
        {...(isPinned ? {} : { loose: well.groups[0]?.group })}
        {...moves}
        {...place(item)}
      >
        <div
          className={cn(
            "relative flex flex-col gap-0.5 rounded-xl p-1 project-tint",
            (isPinned ? carried : carriedLoose)?.id === id && "opacity-50",
          )}
          data-last-group={isPinned ? undefined : well.groups.at(-1)?.group}
          data-project={id}
          data-unpinned-well={isPinned ? undefined : id}
          data-well={isPinned ? id : undefined}
          style={projectTint(projectColor(well.project))}
        >
          {/* The well's ground, which stretches under a room opened in it. */}
          <div
            aria-hidden
            className={cn(
              "absolute inset-x-0 top-0 rounded-xl",
              isPinned
                ? "bg-(--project-tint-surface)/40 dark:bg-(--project-tint-surface)/20"
                : "bg-(--project-tint-surface)/20 dark:bg-(--project-tint-surface)/10",
            )}
            style={{ bottom: -stretch }}
          >
            {!isPinned && (
              // Drawn rather than a dashed border, whose dashes bunch up at
              // the corners, as the empty well under Projects is.
              <svg className="pointer-events-none absolute inset-0 size-full overflow-visible">
                <rect
                  className="fill-none stroke-(--project-tint-edge)"
                  rx="12"
                  strokeDasharray="4 3"
                  strokeLinecap="round"
                  style={{
                    height: "calc(100% - 1px)",
                    width: "calc(100% - 1px)",
                  }}
                  x="0.5"
                  y="0.5"
                />
              </svg>
            )}
          </div>
          <div
            className="relative"
            data-drop-item={`head:${id}`}
            data-folded={well.folded ? "" : undefined}
            data-well-head=""
          >
            <WellHead
              chord={
                well.standsFor === undefined
                  ? undefined
                  : groupNumbers?.get(well.standsFor)
              }
              count={well.groups.length}
              isDropInto={drop?.kind === "well" && drop.project === id}
              isFolded={well.folded}
              isPinned={isPinned}
              isWaiting={well.groups.some(
                (entry) => entry.kind === "chat" && isAsking(entry.chat),
              )}
              onDelete={() => {
                deleteProject(well.project);
              }}
              onEdit={() => {
                openProjectDetails(id);
              }}
              onFold={(folded) => {
                setFoldedAway(
                  folded && well.groups.some((entry) => entry.group === groupUp)
                    ? groupUp
                    : undefined,
                );
                if (isPinned) {
                  changeWells(projectWellCommand("fold", { folded, id }));
                } else {
                  setUnpinnedKept(
                    unpinnedKept.map((each) =>
                      each.id === id ? { ...each, folded } : each,
                    ),
                  );
                }
              }}
              onNew={() => {
                onNew(id);
              }}
              onPress={(event) => {
                if (isPinned) {
                  pressWell(id, event);
                } else {
                  pressLoose(id, event);
                }
              }}
              onTogglePin={() => {
                changeWells(
                  projectWellCommand(isPinned ? "unpin" : "pin", { id }),
                );
              }}
              project={well.project}
            />
          </div>
          <AnimatePresence initial={false}>
            {well.shown.map((entry) =>
              listItem(entry, "rest", { isInMovedWell: isMoved, well: id }),
            )}
          </AnimatePresence>
        </div>
      </ListItem>
    );
  };
  const body = (
    <>
      <AnimatePresence>
        <ListItem key=":projects" {...moves} {...place(":projects")}>
          <ProjectsHeading
            hasWells={wells.length > 0}
            isUp={projectsGroup !== undefined && projectsGroup === groupUp}
            onNew={onNewProject}
          />
        </ListItem>
        {wells.map((well) => wellItem(well, true))}
        {pinned.length > 0 && (
          <ListItem key=":pinned" {...moves} {...place(":pinned")}>
            <h2 className="flex h-7 items-center pt-1 pl-2.5 text-xs font-medium text-muted-foreground">
              Pinned
            </h2>
          </ListItem>
        )}
        {pinned.map((entry) => listItem(entry, "pinned"))}
        <ListItem isInstant key=":divider" {...moves} {...place(":divider")}>
          <div className="mx-2.5 my-1.5 h-px bg-border" />
        </ListItem>
        <ListItem key=":new" {...moves} {...place(":new")}>
          <NewRow onNew={newHere} />
        </ListItem>
        {loose.map((item) =>
          item.kind === "group"
            ? listItem(item.entry, "rest")
            : wellItem(item.well, false),
        )}
      </AnimatePresence>
      {/* A room at the list's end takes up space for a whole group. */}
      {room && room.before === undefined && room.gap > 0 && (
        <div className="shrink-0" style={{ height: room.gap - LIST_GAP_PX }} />
      )}
      {/* The list's empty space under the rows, where a tab held over it
          becomes a group of its own at the list's end, and which moves the
          window like the top row, being the window's own ground. From a
          press until a drag lets go it is the page's alone, so nothing
          carried onto it can be taken for moving the window. */}
      <div
        className="min-h-0 flex-1 [-webkit-app-region:drag] in-data-pressing:[-webkit-app-region:no-drag] in-data-tab-held:[-webkit-app-region:no-drag]"
        data-drop-empty=""
      />
    </>
  );

  return (
    <nav
      aria-label="Tab groups"
      ref={navRef}
      className="relative isolate flex h-full w-full flex-col"
      onContextMenu={(event) => {
        if (!isOnEmptySpace(event)) {
          return;
        }
        event.preventDefault();
        setSpaceMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="relative flex min-h-0 flex-1 flex-col">
        <SidebarTop />
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Search stays put while the list under it scrolls. */}
          <div className="shrink-0 pr-1 pl-2">
            <SidebarSearch />
          </div>
          <GroupList>
            {body}
            {room?.gap === 0 && <ListDropLine top={room.top} />}
            {carried?.landing && <ListDropLine top={carried.landing.line} />}
            {carriedLoose?.landing && (
              <ListDropLine top={carriedLoose.landing.line} />
            )}
          </GroupList>
        </div>
        <WhatsNewCard />
        {/* The foot, the account, set off from the groups by its one line. */}
        <div className="flex shrink-0 flex-col border-t border-border/60">
          <SidebarFoot />
        </div>
      </div>
      <TabMenuAtPoint
        at={spaceMenu}
        onDismiss={() => {
          setSpaceMenu(undefined);
        }}
      >
        <WindowSpaceMenu
          kind="group"
          onNew={newHere}
          onReopenLast={onReopenLast}
        />
      </TabMenuAtPoint>
    </nav>
  );
}

/** The list of a window that has none yet, one array for every render. */
const NO_GROUPS: readonly string[] = [];

/** Whether two entries for a group say the same, field by field. */
function isSameEntry(a: TabGroup, b: TabGroup): boolean {
  const was: Record<string, unknown> = a;
  const now: Record<string, unknown> = b;
  const keys = Object.keys(was);
  return (
    keys.length === Object.keys(now).length &&
    keys.every((key) => key in now && was[key] === now[key])
  );
}

/** A group's menu offering what `menu` offers, whose actions run the latest menu for the group. */
function steadyMenu(
  group: string,
  menu: GroupRowMenuActions,
  latest: (group: string) => GroupRowMenuActions | undefined,
): GroupRowMenuActions {
  const closer = (
    pick: (now: GroupRowMenuActions) => (() => void) | undefined,
  ) =>
    pick(menu) === undefined
      ? undefined
      : () => {
          const now = latest(group);
          if (now) {
            pick(now)?.();
          }
        };
  return {
    isPinned: menu.isPinned,
    onClose: () => latest(group)?.onClose(),
    onCloseAbove: closer((now) => now.onCloseAbove),
    onCloseBelow: closer((now) => now.onCloseBelow),
    onCloseOthers: closer((now) => now.onCloseOthers),
    onDuplicate: () => latest(group)?.onDuplicate(),
    onNewWindow: () => latest(group)?.onNewWindow(),
    onName: (name) => latest(group)?.onName(name),
    onTogglePin: () => latest(group)?.onTogglePin(),
    ...(menu.projectPin === undefined ? {} : { projectPin: menu.projectPin }),
  };
}

/** What a group's menu offers, which a row is drawn again for. */
function offersOf(menu: GroupRowMenuActions): string {
  return [
    menu.isPinned,
    menu.projectPin?.isPinned,
    menu.onCloseAbove !== undefined,
    menu.onCloseBelow !== undefined,
    menu.onCloseOthers !== undefined,
  ].join();
}

/**
 * Whether a row would draw the same: its entry the same field by field,
 * its menu offering the same, and the rest the same values.
 */
function isSameRow(a: SidebarRowProps, b: SidebarRowProps): boolean {
  const was: Record<string, unknown> = a;
  const now: Record<string, unknown> = b;
  const keys = Object.keys(was);
  return (
    keys.length === Object.keys(now).length &&
    keys.every((key) =>
      key === "entry"
        ? isSameEntry(a.entry, b.entry)
        : key === "menu"
          ? offersOf(a.menu) === offersOf(b.menu)
          : key in now && Object.is(was[key], now[key]),
    )
  );
}

type SidebarRowProps = Parameters<typeof SidebarRowView>[0];

/**
 * One group's row in its place in the list. Kept by hand (`memo`, by
 * `isSameRow`): the list draws its rows in a loop the React Compiler keeps
 * nothing of, and draws them all again on every change to the window's
 * tabs, which with dozens of groups is most of what a new tab or a tab
 * switch costs. A row kept with an earlier menu acts through `menuFor`.
 */
const SidebarRow = memo(SidebarRowView, isSameRow);

function SidebarRowView({
  badge,
  chatTitles,
  chord,
  entry,
  glides,
  isArriving,
  isDropInto,
  isLifted,
  isUp,
  item,
  loose,
  menu,
  menuFor,
  onClose,
  onShow,
  pinnedKey,
  section,
  shift,
  snaps,
  well,
}: {
  badge: Project | undefined;
  chatTitles: Map<ChatId, string>;
  chord: number | undefined;
  entry: TabGroup;
  glides: boolean;
  isArriving: boolean;
  isDropInto: boolean;
  isLifted: boolean;
  isUp: boolean;
  item: string;
  /** Its group, for a row under New, which an unpinned well is carried among. */
  loose?: string;
  menu: GroupRowMenuActions;
  /** The menu the list would make for a group now. */
  menuFor: (group: string) => GroupRowMenuActions | undefined;
  onClose: (group: string) => void;
  onShow: (group: string, options: { newWindow: boolean }) => void;
  pinnedKey: string;
  section: "pinned" | "rest";
  shift?: number;
  snaps: boolean;
  /** The project whose well the row sits in. */
  well: string | undefined;
}) {
  return (
    <ListItem
      glides={glides}
      group={entry.group}
      isArriving={isArriving}
      isLifted={isLifted}
      item={item}
      {...(loose === undefined ? {} : { loose })}
      pinnedKey={pinnedKey}
      section={section}
      {...(shift === undefined ? {} : { shift })}
      snaps={snaps}
    >
      <GroupRow
        badge={badge}
        chatTitles={chatTitles}
        chord={chord}
        entry={entry}
        isDropInto={isDropInto}
        isUp={isUp}
        menu={steadyMenu(entry.group, menu, menuFor)}
        onClose={onClose}
        onPress={pressGroupRow}
        onShow={onShow}
        well={well}
      />
    </ListItem>
  );
}

/** How long a row takes to open its room in the list, or to close it. */
const ROW_MOTION_MS = 200;
const ROW_MOTION = {
  duration: ROW_MOTION_MS / 1000,
  ease: [0.2, 0.8, 0.2, 1],
} as const;
/** A row's move to its place when pinned or unpinned, and the rows it passes making way. */
const PIN_MOVE = { layout: ROW_MOTION } as const;
/** A row's move to its place after a drop, which the room it was let go in already showed. */
const PIN_LAND = { layout: { duration: 0 } } as const;

/**
 * Whether the rows glide to their places as the pinned rows change: from a
 * row's menu, its pin control or the command menu, for as long as the move
 * takes. Not when a drag pinned or unpinned it, during the drag or on the
 * render that lets go, since the room it opened already put the rows there.
 */
function usePinGlide(pinnedKey: string, isDragging: boolean): boolean {
  const [last, setLast] = useState({ isDragging, pinnedKey });
  const [glides, setGlides] = useState(false);
  if (last.pinnedKey !== pinnedKey || last.isDragging !== isDragging) {
    setLast({ isDragging, pinnedKey });
    if (last.pinnedKey !== pinnedKey) {
      setGlides(!last.isDragging && !isDragging);
    }
  }
  useEffect(() => {
    if (!glides) {
      return;
    }
    const timer = setTimeout(() => {
      setGlides(false);
    }, ROW_MOTION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [glides, pinnedKey]);
  return glides;
}

/** How long a row arriving wears the inbox's arrival (`chat-arrive`). */
const ARRIVAL_MS = 320;

/**
 * The groups the window has taken on since the sidebar came up, for as long
 * as their rows take to arrive: one made, opened from the chat list or search, or
 * dropped in. Read off the window's list rather than the rows, so groups
 * whose chats are still loading as the window opens never count.
 */
function useArrivals(listed: readonly string[]): ReadonlySet<string> {
  const [last, setLast] = useState(listed);
  const [arriving, setArriving] = useState<ReadonlySet<string>>(new Set());
  if (listed !== last) {
    setLast(listed);
    const fresh = listed.filter((group) => !last.includes(group));
    if (fresh.length > 0) {
      setArriving(new Set([...arriving, ...fresh]));
    }
  }
  useEffect(() => {
    if (arriving.size === 0) {
      return;
    }
    const timer = setTimeout(() => {
      setArriving(new Set());
    }, ARRIVAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [arriving]);
  return arriving;
}

/**
 * One thing in the list: a row arriving opens its room as it slides into
 * it the way a chat arrives in the inbox, and one leaving closes its room as
 * it fades, out of reach meanwhile. While a drag over the list opens a room
 * in front of it, it and everything after it move aside by the room's
 * height; a row lifted out of the list shuts its place. As a group is
 * pinned or unpinned, or a well folds, every item glides from where it was
 * to its new place (`usePinGlide`), measured only when the wells or the
 * pinned rows change. Marked for
 * where a drag lands (`sidebarDropAt`), which measures it as laid out.
 */
function ListItem({
  children,
  glides,
  group,
  isArriving = false,
  isInstant = false,
  isLifted = false,
  item,
  loose,
  pinnedKey,
  section,
  shift = 0,
  snaps,
}: {
  children: ReactNode;
  glides: boolean;
  group?: string;
  isArriving?: boolean;
  /** It moves at once rather than gliding, as the line above New does. */
  isInstant?: boolean;
  isLifted?: boolean;
  item: string;
  /**
   * The first group of a thing under New, a row or an unpinned well, which
   * an unpinned well carried there lands in front of (`useWellReorder`).
   */
  loose?: string | undefined;
  /** The wells and the pinned groups in order, whose change is what it glides on. */
  pinnedKey: string;
  section?: "pinned" | "rest";
  shift?: number;
  /** The room moves at once rather than sliding. */
  snaps: boolean;
}) {
  const isPresent = useIsPresent();
  const isReduced = useReducedMotion() === true;
  const zoom = useAtomValue(zoomAtom);
  return (
    <motion.div
      animate={{
        height: "auto",
        opacity: 1,
        transitionEnd: { overflow: "visible" },
      }}
      className={cn("relative shrink-0", isLifted && "hidden")}
      data-drop-group={group}
      data-drop-item={item}
      data-drop-section={section}
      data-leaving={isPresent ? undefined : ""}
      data-lifted={isLifted ? "" : undefined}
      data-loose-item={loose}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      inert={!isPresent}
      layout="position"
      layoutDependency={pinnedKey}
      {...(zoom === 1 ? {} : { transformTemplate: layoutMoveInZoom(zoom) })}
      // The room opens here, and the row fades in on its own inner box
      // (`chat-arrive`): the two on one box would fight over its opacity,
      // and the row would dip back as the room finished opening.
      initial={
        isArriving ? { height: 0, opacity: 1, overflow: "hidden" } : false
      }
      transition={
        isReduced || isInstant
          ? { duration: 0 }
          : { ...ROW_MOTION, ...(glides ? PIN_MOVE : PIN_LAND) }
      }
    >
      <div
        className={cn(
          isArriving && "chat-arrive",
          !snaps &&
            "transition-[translate] duration-200 ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none",
        )}
        style={shift === 0 ? undefined : { translate: `0 ${shift}px` }}
      >
        {children}
      </div>
    </motion.div>
  );
}

/**
 * The list under search, which scrolls whole, wells and New with it, fading
 * out at an end with more past it, and where a drag over it shows where it
 * lands (`sidebarDropAt`), and a lifted row stands. A drop in it lands at
 * the root but in a well, whose box names its project (`data-project`).
 */
function GroupList({ children }: { children: ReactNode }) {
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto scroll-fade-y pr-1 pb-2 pl-2"
      data-group-list=""
    >
      {children}
    </div>
  );
}

/**
 * The line between two rows where a tab, files or a link held over the
 * list would become a group of their own, the rows staying put, gliding
 * from gap to gap in 90ms as the bookmarks bar's line does across the bar.
 */
function ListDropLine({
  top,
}: {
  /** Its middle, from the list's top in its own px. */
  top: number;
}) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute right-1 left-3 z-10 h-0.5 -translate-y-1/2 rounded-full bg-primary transition-[top] duration-90 ease-out motion-reduce:transition-none"
      data-list-drop-line=""
      style={{ top }}
    />
  );
}

/**
 * New, under which a tab held over it stands as a group of its own. A right
 * click opens History's popover under it, as a right click on a strip's plus
 * lists the tabs closed lately.
 */
function NewRow({ onNew }: { onNew: () => void }) {
  const [isHistoryOpen, setHistoryOpen] = useState(false);
  return (
    <HistoryPopover
      isOpen={isHistoryOpen}
      onOpenChange={setHistoryOpen}
      side="bottom"
    >
      <PopoverAnchor asChild>
        <button
          className="flex h-9 w-full shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-foreground/70 hover:bg-foreground/5 hover:text-foreground"
          onClick={onNew}
          onContextMenu={(event) => {
            event.preventDefault();
            setHistoryOpen(true);
          }}
          type="button"
        >
          <PlusIcon className="size-4" />
          <span className="flex-1 text-left">New</span>
          <SoftKey>
            {formatAcceleratorText(WINDOW_SHORTCUTS.newChat.accelerator)}
          </SoftKey>
        </button>
      </PopoverAnchor>
    </HistoryPopover>
  );
}

/**
 * One tab group as two lines (`GroupRowLines`): its lead tab's mark and
 * title over what the lead tab says, a chat's state among it, then its other
 * tabs' marks. The whole row is one press. While the
 * pointer is on it, one X at its end closes the whole group, as a middle
 * click does, with nothing asked: Reopen brings it back. A pinned row has no
 * X; its menu or a middle click closes it. While a tab held
 * over it would land in its group, it is raised and ringed in place of any
 * other tone. A right click raises its menu (`GroupRowMenu`).
 */
export function GroupRow({
  badge,
  chatTitles,
  chord,
  entry,
  isCloseShown = false,
  isDropInto = false,
  isLifted = false,
  isUp,
  menu,
  onClose,
  onPress,
  onShow,
  well,
}: {
  /** A project its lead mark wears in its corner (`rowBadge`). */
  badge?: ProjectMarkSpec | undefined;
  chatTitles: Map<ChatId, string>;
  /** The group chord's number that picks it, shown at its end while that modifier is held. */
  chord?: number | undefined;
  entry: TabGroup;
  /** Its X kept up whatever the pointer does, for a picture of the row under it. */
  isCloseShown?: boolean;
  isDropInto?: boolean;
  /** The copy of a row lifted out of the list, which stands for it under the pointer. */
  isLifted?: boolean;
  isUp: boolean;
  /** What its menu does, for a row of this window's own groups. */
  menu?: GroupRowMenuActions;
  onClose?: (group: string) => void;
  /** A press that may become a drag of the row. */
  onPress?: (group: string, event: ReactPointerEvent<HTMLElement>) => void;
  onShow?: (group: string, options: { newWindow: boolean }) => void;
  /** The project whose well the row sits in (`GroupRowLines`). */
  well?: string | undefined;
}) {
  const names = useTabNames(chatTitles);
  const held = useGroupLead(entry.group);
  const name = useGroupName(entry.group);
  const naming = useInlineRename({
    allowsBlank: true,
    onSave: (next) => {
      menu?.onName(plainGroupName(next));
      return Promise.resolve();
    },
    value: name ?? "",
  });
  const layout = useGroupLayout(entry.group);
  const sides = rowSidesOf(layout);
  // Named as a group, by the title its row shows, so a row whose tab is a
  // page the sidebar also has a button for (Activity) is told apart from
  // that button.
  const label = `${groupTitleOf(layout, held, names) ?? entry.title} tab group`;
  // The chord closes the group on screen, so only that row shows it.
  const closeChord = isUp ? WINDOW_SHORTCUTS.closeGroup.accelerator : undefined;
  const close = onClose && {
    chord: closeChord,
    label: WINDOW_SHORTCUTS.closeGroup.label,
    run: () => {
      onClose(entry.group);
    },
  };
  const inner = sides ? (
    <GroupRowLines
      badge={badge}
      chatTitles={chatTitles}
      close={close}
      end={
        chord !== undefined && (
          // Pulled into the row's padding, so its gap to the row's edge
          // matches its gap to the row's top.
          <ChordHint className="-mr-1 shrink-0">
            {groupChordLabel(chord)}
          </ChordHint>
        )
      }
      held={held}
      isCloseShown={isCloseShown}
      isOnScreen={isUp}
      name={name}
      nameField={
        naming.isEditing ? (
          // Clicks, presses and keys in the field are the field's, not the row's.
          <span
            className="-my-0.5 flex min-w-0 flex-1"
            onAuxClick={stopHere}
            onClick={stopHere}
            onKeyDown={stopHere}
            onMouseDown={stopHere}
            onPointerDown={stopHere}
          >
            <Input
              aria-label="Tab group name"
              size="xs"
              className="h-6 px-1.5 text-[11px] focus-visible:-outline-offset-3 md:text-[11px]"
              placeholder="Name"
              {...naming.inputProps}
            />
          </span>
        ) : undefined
      }
      pin={
        // A group of a project pins the project, which a row in its pinned
        // well offers only in its menu, the well's head having the pin.
        menu &&
        (menu.projectPin
          ? menu.projectPin.isPinned
            ? undefined
            : {
                isPinned: false,
                label: "Pin Project to Sidebar",
                run: menu.onTogglePin,
              }
          : { isPinned: menu.isPinned, run: menu.onTogglePin })
      }
      sides={sides}
      well={well}
    />
  ) : (
    // A group whose tabs are not in yet goes by its own title.
    <RowLinesView
      close={close}
      isCloseShown={isCloseShown}
      lines={quiet(entry.title, "")}
    />
  );
  const shown = (
    <div
      className={cn(
        "group/row relative flex shrink-0 flex-col rounded-lg px-2.5 py-1.5",
        // The keys stand in for the controls at the first line's end.
        chord !== undefined && "[&_[data-row-end]]:hidden",
        isDropInto
          ? DROP_TONE
          : isUp
            ? // In a project's well, a card in the well's hue standing off
              // its tint: near white in light, a lit tile in dark.
              "bg-card shadow-xs ring-1 ring-black/[0.04] in-data-well:bg-[color-mix(in_oklab,var(--project-tint-raised)_45%,var(--card))]"
            : isCloseShown
              ? "bg-foreground/[0.04] in-data-well:bg-[color-mix(in_oklab,var(--project-tint-raised)_45%,var(--card))]/50"
              : "hover:bg-foreground/[0.04] in-data-well:hover:bg-[color-mix(in_oklab,var(--project-tint-raised)_45%,var(--card))]/50",
        onShow && "cursor-default",
        onPress && "select-none",
      )}
      {...(isLifted ? {} : { "data-group-row": entry.group })}
      data-drop-into={isDropInto ? "" : undefined}
      data-up={isUp && !isLifted ? "" : undefined}
      onAuxClick={(event) => {
        // A middle click closes the group the way its X does.
        if (event.button === 1 && onClose) {
          event.preventDefault();
          onClose(entry.group);
        }
      }}
      onClick={(event) => {
        onShow?.(entry.group, { newWindow: event.shiftKey });
      }}
      // A middle press would start the list's autoscroll.
      onMouseDown={(event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      }}
      onPointerDown={
        onPress
          ? (event) => {
              onPress(entry.group, event);
            }
          : undefined
      }
      {...(isLifted ? {} : { "aria-label": label, role: "button" })}
    >
      {inner}
      {chord !== undefined && !sides && (
        <ChordHint className="absolute top-1/2 right-2 -translate-y-1/2">
          {groupChordLabel(chord)}
        </ChordHint>
      )}
    </div>
  );
  if (!menu) {
    return shown;
  }
  return (
    <GroupRowPicture
      group={entry.group}
      isUp={isUp}
      label={label}
      wrap={(trigger) => (
        <GroupRowMenu
          closeChord={closeChord}
          menu={menu}
          naming={
            sides
              ? { hasName: name !== undefined, start: naming.start }
              : undefined
          }
        >
          {trigger}
        </GroupRowMenu>
      )}
    >
      {shown}
    </GroupRowPicture>
  );
}

/** How long the pointer rests on a row before the first picture; the rows after it show theirs at once. */
const PICTURE_DELAY_MS = 450;

/**
 * A row with a picture beside it on hover: the whole of what picking it
 * would put up, as it last stood. Nothing for the group already up, or one
 * there is no picture of. It takes no pointer, and it goes as the pointer
 * leaves the row or presses.
 */
function GroupRowPicture({
  children,
  group,
  isUp,
  label,
  wrap,
}: {
  children: ReactNode;
  group: string;
  isUp: boolean;
  label: string;
  wrap: (trigger: ReactNode) => ReactNode;
}) {
  const groupPicture = useGroupPicture(group);
  const picture = isUp ? undefined : groupPicture;
  return (
    <Tooltip delayDuration={PICTURE_DELAY_MS} disableHoverableContent>
      {wrap(
        <TooltipTrigger
          asChild
          // A held pointer is carrying a row, or reordering them.
          onPointerMove={(event) => {
            if (event.buttons !== 0) {
              event.preventDefault();
            }
          }}
        >
          {children}
        </TooltipTrigger>,
      )}
      {picture !== undefined && (
        <TooltipContent
          align="start"
          aria-label={label}
          className="pointer-events-none w-80 overflow-hidden rounded-lg border border-foreground/8 p-0 shadow-float-lg"
          collisionPadding={8}
          side="right"
        >
          <HoverPicture url={picture} />
        </TooltipContent>
      )}
    </Tooltip>
  );
}

/**
 * The sidebar's top row, which drags the window, centered on a Mac on the tab
 * strips beside it, and elsewhere on the ground above their card: room for
 * the window's corner, then, against the sidebar's right edge, whatever stays
 * until it is dealt with, the connection first and then the update, and empty
 * ground otherwise.
 */
function SidebarTop() {
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-end gap-1 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]",
        isMacOS() ? "h-12 pt-2" : "h-8",
      )}
      style={{ paddingLeft: sidebarTopInset() }}
    >
      <NetworkStatusIndicator isSlim />
      <UpdateStatusIndicator />
    </div>
  );
}

/**
 * The sidebar's foot: the person signed in, or Settings when nobody is,
 * either opening Settings and each a link to it as well (`useScreenLink`);
 * then History and Help, whose corner the window's notices toast from. The space around them moves the window, as the top
 * row's does.
 */
function SidebarFoot() {
  const { data: user, isPending } = useLiveUser();
  const settings = useScreenLink(SCREENS.settings.href, {
    open: () => {
      openSettings();
    },
    title: SCREENS.settings.title,
  });
  return (
    <div className="relative flex h-11 shrink-0 items-center gap-1 pl-2 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
      <button
        className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-foreground/5"
        {...settings}
        type="button"
      >
        {user ? (
          <>
            <Avatar className="size-6 rounded-md">
              <AvatarImage alt="" src={user.image ?? undefined} />
              <AvatarFallback className="rounded-md text-[10px]">
                {getInitials(user.name)}
              </AvatarFallback>
            </Avatar>
            <span className="min-w-0 truncate text-[13px] font-medium">
              {user.name}
            </span>
          </>
        ) : (
          !isPending && (
            <>
              <span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
                <GearSixIcon className="size-4" />
              </span>
              <span className="min-w-0 truncate text-[13px] font-medium">
                Settings
              </span>
            </>
          )
        )}
      </button>
      <HistoryButton />
      <HelpButton />
      <NoticeToasts />
    </div>
  );
}
