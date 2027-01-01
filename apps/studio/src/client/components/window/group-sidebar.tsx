import { HAS_DEVELOPER_STRIP } from "@/client/atoms/developer-strip";
import { featuresAtom } from "@/client/atoms/features";
import { DeveloperVersion } from "@/client/components/developer-strip/developer-version";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { openSettings } from "@/client/atoms/settings-modal";
import {
  sidebarOpenAtom,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
} from "@/client/atoms/tab-groups";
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
import { useDropToFit } from "@/client/hooks/use-drop-to-fit";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { useWindowDragPress } from "@/client/hooks/use-window-drag-press";
import { Input } from "@/client/components/ui/input";
import { plainGroupName } from "@instrument-org/shared";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { getInitials } from "@/client/lib/get-initials";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { cn, isMacOS } from "@/client/lib/utils";
import { SCREENS } from "@/shared/instrument-screens";
import { SIDE_WIDTH_MIN } from "@/shared/window/side-widths";
import { WINDOW_CARD_GAP } from "@/shared/constants";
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
  sidebarWellGroupsAtom,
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
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";

import { GroupRowMenu, type GroupRowMenuActions } from "./group-row-menu";
import { HelpButton } from "./help-button";
import { useSidebarTopInset } from "./inbox-toggle";
import { type Project } from "./chats";
import { EmptySlot, ProjectsHeading, WellHead } from "./project-well-head";
import {
  groupPinOf,
  groupsAround,
  groupsElsewhereByProject,
  projectWellsAtom,
  rowShownProject,
  sidebarRows,
  unpinnedWellsAtom,
  type WellRows,
} from "./project-wells";
import { projectWellCommand } from "@/shared/project-wells";
import { type SidebarPlace } from "@/shared/tabs";
import { tabGroupListCommand } from "@/shared/window/tab-group-list-ops";
import { chatOfTab, projectsGroupIn } from "@/shared/window/tab-model";
import { starterNoteAtom } from "./starter-note";
import { StarterNoteCard } from "./starter-note-card";
import { useDeleteProject } from "./use-delete-project";
import { NoticeToasts } from "@/client/components/help/notices";
import { FeedbackButton } from "./feedback-button";
import { FeedbackQuestionCard } from "./feedback-question-card";
import { NowPlayingCard } from "./now-playing-card";
import { WorkForElsewhereCard } from "./work-for-elsewhere-card";
import { WhatsNewCard } from "./whats-new-card";
import { projectColor } from "./project-colors";
import { projectTint } from "./project-tint";
import { SoftKey } from "@/client/components/soft-key";
import { SidebarSearch } from "./sidebar-search";
import {
  ToolbarTooltipProvider,
  useSharedTooltipGround,
  useSharedTooltips,
  useSharedTooltipTrigger,
} from "@/client/components/toolbar-tooltip-surface";
import { Slot } from "@radix-ui/react-slot";
import { GROUP_PICTURE_LOOK, HoverPicture } from "./hover-picture";
import { useGroupPicture } from "./tab-pictures";
import { washRows } from "./group-arrival";
import { groupTitleOf, leadTabOf, rowSidesOf } from "./group-leads";
import { useWaitingChats } from "./use-waiting-chats";
import { unique } from "radashi";
import { GroupLeadItems } from "./group-lead-items";
import { ChatTabRenameField } from "./chat-tab-menu";
import { stopHere } from "./row-shell";
import { GroupRowLines, leadsWithName, pageTargetsOf } from "./group-row-lines";
import { ROW_HEIGHT_GLIDE, RowLinesView } from "./row-half";
import { quiet } from "./row-lines";
import { useTabNames } from "./tab-title";
import {
  pressGroupRow,
  pressWellHead,
  useSidebarDrag,
  useSidebarTarget,
  useWellTarget,
} from "./drag/use-sidebar-drag";
import { DROP_TONE } from "./drag/tone";
import { type Held, type Landing } from "./drag/types";
import {
  filledRoomAtom,
  fillRoom,
  LIST_GAP_PX,
  roomSnapsAtom,
  sidebarDropAtom,
} from "./sidebar-drop";
import {
  bringForwardOtherWindow,
  useTabGroupsByOtherWindow,
  windowTabGroupsAtom,
} from "./open-groups";
import { type TabGroup } from "./tab-groups";
import {
  useGroupLayout,
  useGroupLead,
  useGroupName,
  useWindowTabs,
} from "./window-tabs";
import { TabMenuAtPoint } from "./tab-menu-items";
import { isOnEmptySpace, WindowSpaceMenu } from "./window-space-menu";

/**
 * The list's own ground, which moves the window as the top row does. From a
 * press until a drag lets go it is the page's alone, so nothing carried onto
 * it can be taken for moving the window.
 */
const LIST_GROUND =
  "[-webkit-app-region:drag] in-data-pressing:[-webkit-app-region:no-drag] in-data-tab-held:[-webkit-app-region:no-drag]";

/** Dragged narrower than this, the sidebar slides shut rather than stopping at its floor. */
const SIDEBAR_COLLAPSE_THRESHOLD = 140;
/** The least the group beside the sidebar or the side panel keeps while either is dragged wider. */
export const GROUP_WIDTH_MIN = 560;

/** The least a group of two sides keeps beside the sidebar: both sides at their narrowest and the gap between. */
const SPLIT_WIDTH_MIN = SIDE_WIDTH_MIN * 2 + WINDOW_CARD_GAP;

/**
 * How wide the sidebar may be in a window whose sidebar and group share
 * `width`: the row less what the group keeps, within the sidebar's own floor
 * and ceiling. It slides shut under its floor, since the toggle brings it
 * back.
 *
 * Beside a group of two sides it also leaves them the room they need, out
 * of `widthWithPanel`, which counts the side panel's room as the group's:
 * the panel steps away from sides it leaves too narrow, and its slide would
 * otherwise move the sidebar on every frame.
 */
export function sidebarBounds({
  sides,
  width,
  widthWithPanel,
}: {
  sides: number;
  width: number;
  widthWithPanel: number;
}): RailBounds {
  const room = Math.min(
    width - GROUP_WIDTH_MIN,
    sides > 1 ? widthWithPanel - SPLIT_WIDTH_MIN : Number.POSITIVE_INFINITY,
  );
  return {
    collapse: SIDEBAR_COLLAPSE_THRESHOLD,
    initial: SIDEBAR_WIDTH_DEFAULT,
    max: Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, room)),
    min: SIDEBAR_WIDTH_MIN,
  };
}

/**
 * The sidebar of tab groups down the window's left: the window's own row at
 * its top (past the traffic lights, search and the connection pill), the
 * Projects row (the row of the group that only ever shows the Projects
 * page, lit while it is up) and the wells of the projects pinned on this
 * computer (`project-wells.ts`), each with this window's groups in it, the
 * pinned groups under a Pinned heading while there are any, a plain line, New, and the loose groups under it, newest
 * first, among them the dashed well of a project unpinned while this window
 * had groups in it, until its last group closes; at its foot, the account,
 * the update pill, Feedback, History and Help. A row dragged within
 * the list lands where it is let go, in a well, pinned among the pinned
 * rows, or loose under New, which moves its row and files no chat; one dragged out goes
 * to a window of its own or to another window's list (`pressGroupRow`). A
 * tab or files held over it light the row they would join, or stand as the
 * row they would make in a room between rows (`StandingRow`). A well's head
 * folds it, and dragged, lifts it to move among the wells, pinned, or among
 * the rows under New (`pressWellHead`). While a group is held with none
 * pinned, the Pinned heading stands over an empty place that pins it.
 */
export function GroupSidebar({
  chatTitles,
  elsewhere,
  groupUp,
  onClose,
  onCloseAll,
  onDuplicate,
  onMoveToWindow,
  onNew,
  onNewProject,
  onPin,
  onPlace,
  onReopenLast,
  onShow,
  open,
  projects,
}: {
  chatTitles: Map<ChatId, string>;
  /** The groups the other open windows have open. */
  elsewhere: TabGroup[];
  /** The group this window shows. */
  groupUp: string | undefined;
  onClose: (group: string) => void;
  /** Closes several groups at once, from the row whose menu asked (`keep`). */
  onCloseAll: (groups: string[], keep?: string) => void;
  /** A copy of a group just below it, up in the window. */
  onDuplicate: (entry: TabGroup) => void;
  /** Moves a group to another open window, by the window's id. */
  onMoveToWindow: (group: string, windowId: string) => void;
  /** New at the top of the loose rows, or a project's page in its well. */
  onNew: (project: string | undefined) => void;
  /** Makes a project, pinned to the sidebar as it lands. */
  onNewProject: () => void;
  /** Pins a group above the line, or takes it back down. */
  onPin: (group: string, pinned: boolean) => void;
  /** Moves a group to a place in the list, as letting it go there does, which files no chat. */
  onPlace: (group: string, at: SidebarPlace) => void;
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
  const otherWindows = useTabGroupsByOtherWindow();
  const listGroup = useSetAtom(windowTabGroupsAtom);
  const deleteProject = useDeleteProject();
  const [starterNote, setStarterNote] = useAtom(starterNoteAtom);
  const { dismiss, dismissals } = useDismissals();
  // The group up as the person folded its well, which folds with the rest
  // until a chat in it has something for them, which keeps it out for as long
  // as it is up; a group that comes up in a folded well later stays out of it.
  const [foldedAway, setFoldedAway] = useState<string>();
  if (
    foldedAway !== undefined &&
    (foldedAway !== groupUp ||
      open.some(
        (entry) => entry.group === foldedAway && entry.need !== undefined,
      ))
  ) {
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
  const elsewhereByProject = groupsElsewhereByProject({
    elsewhere,
    projects,
    unpinnedWells: unpinnedKept,
    wells: wellsKept,
    windows: otherWindows ?? [],
  });
  // A well let go among the wells is pinned there; one let go among the
  // rows under New is kept as a dashed well there, its groups moved together,
  // in their order, in front of the first group of the row or well it was
  // let go above, or after the last.
  const landWell = (
    held: Extract<Held, { kind: "well" }>,
    landing: Landing,
  ) => {
    if (landing.kind !== "sidebar" || landing.drop.kind !== "wellRoom") {
      return;
    }
    const { next, pinned: toPinned } = landing.drop.place;
    const id = held.project;
    fillRoom(undefined);
    if (toPinned) {
      if (!held.isPinned) {
        changeWells(projectWellCommand("pin", { id }));
      }
      changeWells(
        projectWellCommand("move", { id, ...(next ? { before: next } : {}) }),
      );
      return;
    }
    const groups =
      [
        ...wells,
        ...loose.flatMap((item) => (item.kind === "well" ? [item.well] : [])),
      ]
        .find((well) => well.project.id === id)
        ?.groups.map((entry) => entry.group) ?? [];
    if (held.isPinned) {
      // Kept before it is unpinned, so its groups stay where it was let go
      // rather than going to the top under New (`KeepUnpinnedWells`).
      const folded = wellsKept?.find((well) => well.id === id)?.folded;
      setUnpinnedKept([
        ...unpinnedKept,
        { id, ...(folded === true ? { folded } : {}) },
      ]);
      changeWells(projectWellCommand("unpin", { id }));
    }
    if (next !== undefined && groups.includes(next)) {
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
      next !== undefined
        ? { before: next }
        : last === undefined
          ? {}
          : { after: last };
    for (const group of groups) {
      listGroup(tabGroupListCommand("listGroup", { group, place: at }));
      if (next === undefined) {
        at = { after: group };
      }
    }
  };
  const arriving = useArrivals(listed);
  const drop = useAtomValue(sidebarDropAtom);
  const navRef = useRef<HTMLElement>(null);
  useGroupUpInView(navRef, groupUp);
  useSidebarTarget(() => navRef.current);
  useWellTarget(() => navRef.current, landWell);
  const { holdsGroup, lifted, liftedWell } = useSidebarDrag();
  const roomSnaps = useAtomValue(roomSnapsAtom);
  const filled = useAtomValue(filledRoomAtom);
  const room =
    drop?.kind === "between" || drop?.kind === "wellRoom" ? drop : undefined;
  // While a whole group is held and none other is pinned, the room it opens
  // among the pinned rows, just above the line over New, says it pins: shown
  // only once the group is held there, so nothing moves as it is picked up.
  const pinsInRoom =
    holdsGroup &&
    room?.kind === "between" &&
    room.gap > 0 &&
    room.place.pinned &&
    pinned.every((entry) => entry.group === lifted);
  const pinnedKey = [
    ...wells.map(
      (well) =>
        `${well.project.id}:${well.folded === true ? "folded" : "open"}`,
    ),
    ...pinned.map((entry) => entry.group),
    // Marked apart from the pinned wells, so a well pinned again from the
    // end of the wells changes the key, and glides up to its place.
    ...loose.flatMap((item) =>
      item.kind === "well"
        ? [
            `unpinned:${item.well.project.id}:${item.well.folded ? "folded" : "open"}`,
          ]
        : [],
    ),
  ].join("\n");
  const glides = usePinGlide(
    pinnedKey,
    lifted !== undefined || liftedWell !== undefined || drop !== undefined,
  );
  const moves = { glides, pinnedKey };
  // The rows the list shows, whose menus it answers for.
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
  const wellsKey = [
    ...wells,
    ...loose.flatMap((item) => (item.kind === "well" ? [item.well] : [])),
  ]
    .filter((well) => well.groups.length > 0)
    .map((well) => well.groups.map((entry) => entry.group).join(" "))
    .join("\n");
  const setWellGroups = useSetAtom(sidebarWellGroupsAtom);
  useEffect(() => {
    setWellGroups(
      wellsKey === ""
        ? []
        : wellsKey.split("\n").map((groups) => groups.split(" ")),
    );
    return () => {
      setWellGroups(undefined);
    };
  }, [setWellGroups, wellsKey]);
  const groupNumbers =
    useAtomValue(heldHintAtom) === "groups"
      ? groupChordNumbers(order)
      : undefined;
  const menuOf = (entry: TabGroup): GroupRowMenuActions => {
    const closing = (groups: string[]) =>
      groups.length === 0
        ? undefined
        : () => {
            onCloseAll(groups, entry.group);
          };
    const around = groupsAround(entry.group, { loose, wells });
    const pin = groupPinOf(entry, projects, wellsKept);
    const shownWells = [
      ...wells,
      ...loose.flatMap((item) => (item.kind === "well" ? [item.well] : [])),
    ];
    const isInWell = shownWells.some((well) =>
      well.groups.some((each) => each.group === entry.group),
    );
    return {
      // The wells the sidebar shows, as letting the row go on a well's head
      // moves it to the top of that well.
      moveToProject: {
        onPick: (project) => {
          onPlace(entry.group, { pinned: false, project });
        },
        projects: shownWells
          .filter(
            (well) => !well.groups.some((each) => each.group === entry.group),
          )
          .map((well) => well.project),
      },
      onRemoveFromProject: isInWell
        ? () => {
            onPlace(entry.group, { pinned: false, project: null });
          }
        : undefined,
      isPinned: entry.pinned,
      onClose: () => {
        onClose(entry.group);
      },
      onCloseAbove: closing(around.above),
      onCloseBelow: closing(around.below),
      onCloseOthers: closing(around.others),
      onDuplicate: () => {
        onDuplicate(entry);
      },
      onMoveToNewWindow:
        open.length > 1
          ? () => {
              onShow(entry.group, { newWindow: true });
            }
          : undefined,
      onMoveToWindow: (windowId) => {
        onMoveToWindow(entry.group, windowId);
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
      shownProject={rowShownProject(entry, options?.well, projects)}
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
    const inOtherWindows = elsewhereByProject.get(id);
    const item = isPinned ? `well:${id}` : `unpinned:${id}`;
    const isMoved = shiftOf(item) !== 0;
    const stretch =
      room?.kind === "between" &&
      !isMoved &&
      room.place.project === id &&
      room.gap > 0
        ? room.gap
        : 0;
    return (
      <ListItem
        // One key either way, so a well unpinned glides down to its place.
        key={`well:${id}`}
        isLifted={liftedWell === id}
        {...(isPinned ? {} : { loose: well.groups[0]?.group })}
        {...moves}
        {...place(item)}
      >
        <div
          className="relative flex flex-col gap-0.5 rounded-xl p-1 project-tint"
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
              elsewhere={inOtherWindows}
              isDropInto={drop?.kind === "well" && drop.project === id}
              isFolded={well.folded}
              isPinned={isPinned}
              onBringForward={bringForwardOtherWindow}
              onCloseGroups={() => {
                onCloseAll(well.groups.map((entry) => entry.group));
              }}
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
                pressWellHead(
                  {
                    count: well.groups.length,
                    isPinned,
                    kind: "well",
                    project: id,
                  },
                  event,
                );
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
            {starterNote === id &&
              !well.folded &&
              dismissals !== undefined &&
              dismissals[dismissalKey.starterNote(id)] === undefined && (
                <StarterNoteCard
                  onClose={() => {
                    setStarterNote("");
                    dismiss(dismissalKey.starterNote(id));
                  }}
                  onDelete={() => {
                    deleteProject(well.project);
                  }}
                />
              )}
          </AnimatePresence>
          <AnimatePresence initial={false} presenceAffectsLayout={false}>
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
      {/* Motion renders every item again with the list unless
          `presenceAffectsLayout` is off, for items that measure as others
          come and go. These measure only as `pinnedKey` changes. */}
      <AnimatePresence presenceAffectsLayout={false}>
        <ListItem key=":projects" {...moves} {...place(":projects")}>
          <ProjectsHeading
            isUp={projectsGroup !== undefined && projectsGroup === groupUp}
            onNew={onNewProject}
          />
        </ListItem>
        {wells.map((well) => wellItem(well, true))}
        {pinned.length > 0 && (
          <ListItem key=":pinned" {...moves} {...place(":pinned")}>
            <h2
              className={cn(
                "flex h-7 items-end pl-2.5 text-xs font-medium text-muted-foreground",
                LIST_GROUND,
              )}
            >
              Pinned
            </h2>
          </ListItem>
        )}
        {pinned.map((entry) => listItem(entry, "pinned"))}
        <ListItem isInstant key=":divider" {...moves} {...place(":divider")}>
          <div className={cn("py-1.5", LIST_GROUND)}>
            <div className="mx-2.5 h-px bg-border" />
          </div>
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
          becomes a group of its own at the list's end. It moves the window,
          as do the Pinned heading and the line above New. */}
      <div className={cn("min-h-0 flex-1", LIST_GROUND)} data-drop-empty="" />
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
      <LightWaitingRows nav={navRef} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <SidebarTop />
        <div className="flex min-h-0 flex-1 flex-col">
          <ToolbarTooltipProvider>
            <GroupList>
              {body}
              {room?.kind === "between" && room.gap === 0 && (
                <ListDropLine top={room.top} />
              )}
              {pinsInRoom && <PinRoom gap={room.gap} top={room.top} />}
            </GroupList>
          </ToolbarTooltipProvider>
        </div>
        <WhatsNewCard otherwise={<FeedbackQuestionCard />} />
        <WorkForElsewhereCard />
        <NowPlayingCard />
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
    moveToProject: {
      onPick: (project) => latest(group)?.moveToProject.onPick(project),
      projects: menu.moveToProject.projects,
    },
    onDuplicate: () => latest(group)?.onDuplicate(),
    onMoveToNewWindow: closer((now) => now.onMoveToNewWindow),
    onMoveToWindow: (windowId) => latest(group)?.onMoveToWindow(windowId),
    onName: (name) => latest(group)?.onName(name),
    onRemoveFromProject: closer((now) => now.onRemoveFromProject),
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
    menu.onMoveToNewWindow !== undefined,
    menu.onRemoveFromProject !== undefined,
    ...menu.moveToProject.projects.map(({ color, emoji, icon, id, name }) =>
      JSON.stringify([id, name, color, emoji, icon]),
    ),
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
  shownProject,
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
  shownProject: Project | undefined;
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
        shownProject={shownProject}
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
 * Scrolls the list just far enough to show the row of the group up whenever
 * another group comes up, whatever brought it (a row, ⌘N, the command
 * menu, a link from outside, a close, the window restored), and as the
 * sidebar opens. Waits a frame for a new group's row to be drawn.
 */
function useGroupUpInView(
  nav: RefObject<HTMLElement | null>,
  groupUp: string | undefined,
) {
  useEffect(() => {
    if (groupUp === undefined) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      bringRowIntoView(nav.current, groupUp);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [groupUp, nav]);
}

/** Scrolls the list just far enough to show a group's row. */
function bringRowIntoView(nav: HTMLElement | null, group: string) {
  const row = nav?.querySelector<HTMLElement>(
    `[data-group-row="${CSS.escape(group)}"]`,
  );
  const list = row?.closest<HTMLElement>("[data-group-list]");
  if (!row || !list) {
    return;
  }
  const shown = list.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  if (at.top < shown.top) {
    list.scrollTop -= shown.top - at.top;
  } else if (at.bottom > shown.bottom) {
    list.scrollTop += at.bottom - shown.bottom;
  }
}

/** How long after the sidebar starts to slide out its rows wash, so the wash isn't spent on the slide. */
const WASH_AFTER_SLIDE_MS = 200;

/**
 * As the sidebar comes back, washes the rows of the chats its button's dot
 * stood for, with the most pressing one scrolled into view. Draws nothing: a
 * component of its own, so the chats it reads never draw the list again.
 */
function LightWaitingRows({ nav }: { nav: RefObject<HTMLElement | null> }) {
  const isOpen = useAtomValue(sidebarOpenAtom);
  const chats = useWaitingChats();
  const wasOpen = useRef(isOpen);
  const light = useEffectEvent(() => {
    const groups = unique(chats.map(({ group }) => group));
    const [first] = groups;
    if (first === undefined) {
      return;
    }
    bringRowIntoView(nav.current, first);
    return setTimeout(() => {
      washRows(groups);
    }, WASH_AFTER_SLIDE_MS);
  });
  useEffect(() => {
    const isComingBack = isOpen && !wasOpen.current;
    wasOpen.current = isOpen;
    if (!isComingBack) {
      return;
    }
    const timer = light();
    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);
  return null;
}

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
   * a well held there lands in front of (`wellDropAt`).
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
  return (
    <motion.div
      // The gap above it opens and closes with it, so nothing moves by the
      // gap at once as it starts arriving or is taken away.
      animate={{
        height: "auto",
        marginTop: 0,
        opacity: 1,
        transitionEnd: { overflow: "visible" },
      }}
      className={cn(
        "relative shrink-0",
        isLifted && "hidden",
        // A row on its way to or from the pinned ones passes New and the
        // rows between, over them and on the list's ground, so no words
        // show through its own.
        glides && (section === "pinned" || loose !== undefined) && "bg-ground",
        glides && section === "pinned" && "z-1",
      )}
      data-drop-group={group}
      data-drop-item={item}
      data-drop-section={section}
      data-leaving={isPresent ? undefined : ""}
      data-lifted={isLifted ? "" : undefined}
      data-loose-item={loose}
      exit={{
        height: 0,
        marginTop: -LIST_GAP_PX,
        opacity: 0,
        overflow: "hidden",
      }}
      inert={!isPresent}
      layout="position"
      layoutDependency={pinnedKey}
      // The room opens here, and the row fades in on its own inner box
      // (`chat-arrive`): the two on one box would fight over its opacity,
      // and the row would dip back as the room finished opening.
      initial={
        isArriving
          ? {
              height: 0,
              marginTop: -LIST_GAP_PX,
              opacity: 1,
              overflow: "hidden",
            }
          : false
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
 * Moving the pointer over rows with no picture, a heading or the group
 * already up, keeps the next row's picture quick.
 */
function GroupList({ children }: { children: ReactNode }) {
  const ground = useSharedTooltipGround(useSharedTooltips());
  const list = useRef<HTMLDivElement>(null);
  // A window made shorter keeps the group up in sight.
  useEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const was = height;
      height = element.clientHeight;
      if (height < was) {
        element
          .querySelector("[data-up]")
          ?.scrollIntoView({ block: "nearest" });
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      {...ground}
      className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto scroll-fade-y pr-1 pb-2 pl-2"
      data-group-list=""
      ref={list}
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
 * What the room a held group opens among the pinned rows shows while none is
 * pinned: the place it pins in, drawn in the room rather than laid out in
 * the list, so the list measures and moves as for any other room.
 */
function PinRoom({
  gap,
  top,
}: {
  /** The room's height with the gap under it. */
  gap: number;
  /** Its top, from the list's top in its own px. */
  top: number;
}) {
  return (
    <motion.div
      animate={{ opacity: 1 }}
      aria-hidden
      className="pointer-events-none absolute right-1 left-2 z-10"
      initial={{ opacity: 0 }}
      style={{ height: gap - LIST_GAP_PX, top }}
      transition={ROW_MOTION}
    >
      <EmptySlot className="h-full" isDropInto>
        Drop here to pin
      </EmptySlot>
    </motion.div>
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
  shownProject,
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
  /** The project it names under its title (`rowShownProject`). */
  shownProject?: Project | undefined;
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
  // A closed group's tabs are gone before its row has left the list, which
  // draws it as it last was rather than as a group whose tabs are not in yet.
  const layoutNow = useGroupLayout(entry.group);
  const hasTabs = rowSidesOf(layoutNow) !== undefined;
  const [lastLayout, setLastLayout] = useState(layoutNow);
  if (hasTabs && layoutNow !== lastLayout) {
    setLastLayout(layoutNow);
  }
  const layout = hasTabs ? layoutNow : lastLayout;
  const sides = rowSidesOf(layout);
  // A double-click names the group only when its first click lands on the
  // row already up: a plain press there marks the click, and the second
  // click of the pair names it. A press that becomes a drag has no click.
  const isNamingPress = useRef(false);
  const isFirstClickOnUp = useRef(false);
  // A plain press puts the group up as the button goes down, as a macOS tab
  // does, so a press that goes on to drag the row has already put it up. The
  // click that ends the press then has nothing left to show.
  const wasShownOnPress = useRef(false);
  // Named as a group, by the title its row shows, so a row whose tab is a
  // page the sidebar also has a button for (Activity) is told apart from
  // that button.
  const isNamedDraft = sides !== undefined && leadsWithName(name, sides);
  const title = isNamedDraft
    ? name
    : (groupTitleOf(layout, held, names) ?? entry.title);
  const label = `${title} tab group`;
  // The tab the row is named for, whose own items lead its menu; none where
  // the row goes by the group's name.
  const lead = sides && !isNamedDraft ? leadTabOf(sides, held) : undefined;
  const isTimeShown = useAtomValue(featuresAtom).chat_times === true;
  // The lead chat being renamed in the row, in place of its title.
  const [renamingChat, setRenamingChat] = useState<ChatId>();
  const tabCount = sides?.flatMap((side) => side.tabs).length ?? 0;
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
      shownProject={shownProject}
      chatTitles={chatTitles}
      close={close}
      end={
        chord !== undefined && (
          // Pulled into the row's padding, so its gap to the row's edge
          // matches its gap to the row's top.
          <ChordHint className="-mr-1 shrink-0 short:order-1">
            {groupChordLabel(chord)}
          </ChordHint>
        )
      }
      held={held}
      isCloseShown={isCloseShown}
      isTimeShown={isTimeShown}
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
      titleField={
        renamingChat && (
          // Clicks, presses and keys in the field are the field's, not the row's.
          <span
            className="-my-1.5 flex min-w-0 flex-1"
            onAuxClick={stopHere}
            onClick={stopHere}
            onKeyDown={stopHere}
            onMouseDown={stopHere}
            onPointerDown={stopHere}
          >
            <ChatTabRenameField
              chatId={renamingChat}
              className="text-[13px] font-medium"
              onDone={() => {
                setRenamingChat(undefined);
              }}
            />
          </span>
        )
      }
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
        "group/row relative flex shrink-0 flex-col rounded-lg px-2.5 py-1.5 short:py-1",
        ROW_HEIGHT_GLIDE,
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
        // A click with no press before it (detail 0) is the keyboard's.
        if (!wasShownOnPress.current || event.detail === 0) {
          onShow?.(entry.group, { newWindow: false });
        }
        wasShownOnPress.current = false;
        const isNamingClick = isNamingPress.current;
        isNamingPress.current = false;
        if (event.detail === 1) {
          isFirstClickOnUp.current = isNamingClick;
        } else if (
          event.detail === 2 &&
          isNamingClick &&
          isFirstClickOnUp.current
        ) {
          isFirstClickOnUp.current = false;
          naming.start();
        }
      }}
      // A middle press would start the list's autoscroll.
      onMouseDown={(event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      }}
      onPointerDown={(event) => {
        const isPlainPress =
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey &&
          !(event.target instanceof Element && event.target.closest("button"));
        isNamingPress.current =
          isUp && sides !== undefined && menu !== undefined && isPlainPress;
        wasShownOnPress.current = false;
        if (isPlainPress && !isUp && !isLifted && onShow) {
          wasShownOnPress.current = true;
          onShow(entry.group, { newWindow: false });
        }
        onPress?.(entry.group, event);
      }}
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
          lead={
            lead &&
            ((keepFocus) => (
              <GroupLeadItems
                isOnScreen={isUp}
                keepFocus={keepFocus}
                onRenameChat={() => {
                  setRenamingChat(chatOfTab(lead));
                }}
                tab={lead}
                title={title}
              />
            ))
          }
          menu={menu}
          naming={
            // A group of one tab goes by that tab, which the lead's own
            // items rename, until it has a name of its own.
            sides && (tabCount > 1 || name !== undefined)
              ? { hasName: name !== undefined, start: naming.start }
              : undefined
          }
          pages={sides && pageTargetsOf(sides)}
        >
          {trigger}
        </GroupRowMenu>
      )}
    >
      {shown}
    </GroupRowPicture>
  );
}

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
  const trigger = useSharedTooltipTrigger(
    useSharedTooltips(),
    useId(),
    picture === undefined
      ? null
      : {
          content: (
            <div className="w-80">
              <HoverPicture url={picture} />
            </div>
          ),
          label,
          look: GROUP_PICTURE_LOOK,
        },
  );
  return wrap(<Slot {...trigger}>{children}</Slot>);
}

/**
 * The sidebar's top: on a Mac a row that drags the window, centered on the
 * tab strips beside it, with room for the traffic lights, then search, which
 * takes the room the connection's pill leaves it while one shows. Elsewhere
 * the window's own menu bar has the band above the card, so search is the
 * first row under it.
 */
function SidebarTop() {
  return isMacOS() ? (
    <MacSidebarTop />
  ) : (
    <>
      <div className="h-8 shrink-0 [-webkit-app-region:drag]" />
      <div className="flex shrink-0 items-center gap-1.5 pr-1 pb-1 pl-2">
        <SidebarSearch />
        <NetworkStatusIndicator isSlim />
      </div>
    </>
  );
}

function MacSidebarTop() {
  return (
    <div
      className="relative flex h-12 shrink-0 items-center gap-1.5 pt-2 pr-1 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]"
      style={{ paddingLeft: useSidebarTopInset() }}
    >
      <SidebarSearch />
      <NetworkStatusIndicator isSlim />
    </div>
  );
}

/** What the sidebar's foot leaves out when it runs short of room. */
const FOOT_DROPS = ["[data-foot-feedback]"];

/**
 * The sidebar's foot: the person signed in, or Settings when nobody is,
 * either opening Settings and each a link to it as well (`useScreenLink`),
 * though on a Mac a press on it that moves drags the window, not the link;
 * with a released build's version under it in developer mode (`DeveloperVersion`);
 * then an update that needs seeing to, Feedback, History and Help, whose corner the window's notices toast from. The space around them moves the window, as the top
 * row's does.
 */
function SidebarFoot() {
  const rowRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountNeedRef = useRef<HTMLSpanElement>(null);
  useDropToFit({
    content: accountNeedRef,
    dropOrder: FOOT_DROPS,
    row: rowRef,
    slot: accountRef,
  });
  const { data: user, isPending } = useLiveUser();
  const settings = useScreenLink(SCREENS.settings.href, {
    open: () => {
      openSettings();
    },
    title: SCREENS.settings.title,
  });
  const windowDrag = useWindowDragPress();
  const isDeveloperMode = useDeveloperMode();
  const showsVersion = isDeveloperMode && !HAS_DEVELOPER_STRIP;
  // The name makes room under it for the version.
  const nameClass = cn(
    "min-w-0 truncate text-[13px] font-medium",
    showsVersion && "-translate-y-[7px]",
  );
  return (
    <div
      className="relative flex h-11 shrink-0 items-center gap-1 pl-2 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]"
      ref={rowRef}
    >
      <div className="relative min-w-0 flex-1" ref={accountRef}>
        <button
          className="relative flex h-9 w-full items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-foreground/5"
          {...settings}
          {...(windowDrag.isOn
            ? {
                onClick: (event: React.MouseEvent<HTMLElement>) => {
                  if (!windowDrag.endedInDrag(event)) {
                    settings.onClick(event);
                  }
                },
                onPointerDown: windowDrag.onPointerDown,
                onPointerMove: windowDrag.onPointerMove,
              }
            : {})}
          type="button"
        >
          {/* The room the account keeps: its picture and the start of a name,
            so a long name is cut short before Feedback goes. */}
          <span
            aria-hidden
            className={cn(
              "pointer-events-none invisible absolute left-0 h-0",
              showsVersion ? "w-40" : "w-28",
            )}
            ref={accountNeedRef}
          />
          {user ? (
            <>
              <Avatar className="size-6 rounded-md">
                <AvatarImage alt="" src={user.image ?? undefined} />
                <AvatarFallback className="rounded-md text-[10px]">
                  {getInitials(user.name)}
                </AvatarFallback>
              </Avatar>
              <span className={nameClass}>{user.name}</span>
            </>
          ) : (
            !isPending && (
              <>
                <span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
                  <GearSixIcon className="size-4" />
                </span>
                <span className={nameClass}>Settings</span>
              </>
            )
          )}
        </button>
        {showsVersion && (
          <DeveloperVersion className="absolute bottom-0.5 left-8 max-w-[calc(100%-2rem)]" />
        )}
      </div>
      <UpdateStatusIndicator />
      <FeedbackButton />
      <HistoryButton />
      <HelpButton />
      <NoticeToasts />
    </div>
  );
}
