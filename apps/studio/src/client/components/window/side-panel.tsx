import { featuresAtom } from "@/client/atoms/features";
import { displayLocale } from "@/client/lib/display-locale";
import { cluster } from "radashi";
import { BookmarksIcon } from "@phosphor-icons/react/Bookmarks";
import { PageTooltip } from "@/client/components/window/page-tooltip";
import { targetOfAddress } from "@/shared/bookmark-address";
import { isLayerUp } from "@/client/lib/keyboard-place";
import { keptAtom } from "@/client/lib/kept-state";
import {
  bookmarksToOpen,
  hrefOfTarget,
  useOpenAddress,
  useOpenAllBookmarks,
} from "@/client/bookmarks/open-address";
import {
  type DropTarget,
  dropTargetAt,
  type OutlineRow,
} from "@/client/bookmarks/outline";
import {
  bookmarkedChatsAtom,
  bookmarksStateAtom,
} from "@/client/bookmarks/store";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  type RailBounds,
  StudioSidebarRail,
} from "@/client/components/studio-sidebar-rail";
import { buttonVariants } from "@/client/components/ui/button";
import { contextMenuComponents } from "@/client/components/ui/menu-components";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useWindow } from "@/client/components/window/context";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { askedOfBookmark } from "@/client/components/window/open-ask";
import { rowWidthAtom, sidePanelLayoutWidthAtom } from "@/client/atoms/window";
import { APPS_HREF, BROWSER_HREF } from "@/shared/window/window-tab";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import {
  SIDE_PANEL_WIDTH_DEFAULT,
  SIDE_PANEL_WIDTH_MAX,
  SIDE_PANEL_WIDTH_MIN,
  sidePanelWidthAtom,
} from "@/client/atoms/tab-groups";
import { PageFavicon } from "@/client/components/favicon";
import {
  noteTypedPage,
  useBrowserStartPages,
} from "@/client/hooks/use-browser-history";
import { useNow } from "@/client/hooks/use-now";
import { useRecentFiles } from "@/client/hooks/use-recent-files";
import { useWindowPlaces } from "@/client/hooks/use-open-target";
import {
  RAIL_FADE_TRANSITION,
  RAIL_SLIDE_TRANSITION,
} from "@/client/lib/rail-motion";
import { cn, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { applyDraftOpsAtom } from "@/client/drafts/store";
import {
  type BarItem,
  type BookmarkFolder,
  type Bookmarks,
  barItems,
  bookmarksDirectlyIn,
  itemsOfFolder,
  OTHER_ROOT,
  rootItems,
  siblingsIn,
} from "@/shared/bookmarks";
import { fileHref, folderHref } from "@/shared/computer-href";
import { WINDOW_CARD_GAP, windowCardTop } from "@/shared/constants";
import {
  type BrowserTargetId,
  type ChatId,
  nextRunTimes,
  type Schedule,
} from "@instrument-org/workspace/client";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { ArrowSquareInIcon } from "@phosphor-icons/react/ArrowSquareIn";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { ChatsCircleIcon } from "@phosphor-icons/react/ChatsCircle";
import { FolderIcon } from "@phosphor-icons/react/Folder";
import { GearSixIcon } from "@phosphor-icons/react/GearSix";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { atom, useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { AddressMark } from "./app-chip";
import { AccountIcon } from "./account-mark";
import { AppIcon } from "./app-icon";
import { AppContextMenu } from "./app-menu";
import { FolderEditor } from "./bookmark-editor";
import {
  ExtensionSidePanelView,
  useExtensionSidePanelOf,
  useExtensionSidePanelPages,
} from "./extension-side-panel";
import { FolderContextMenu, RenameFolderDialog } from "./bookmark-folders";
import {
  type OpenAddress,
  BookmarkContextMenu,
  bookmarkClicks,
  folderClicks,
  ManageBookmarksItem,
  NewFolderItem,
  ShowBookmarksBarItem,
  useAddressOutside,
} from "./bookmark-menu";
import { bookmarkName, hostOf } from "./bookmark-edits";
import { chatListOptions } from "./chat-list-query";
import { shortRunTime, waitingCaption } from "@/client/lib/schedule-times";
import { type RowDensity, sidePanelRowDensityAtom } from "./chat-list-view";
import { RecentChatRow } from "./chats-mark";
import {
  byLastUserMessage,
  type Chat,
  type ChatFilters,
  type ChatPlace,
  draftName,
  emptyLineFor,
  searchPlaceholderFor,
  hasWords,
  matchesFilters,
  outsideFilters,
  shortActivityLabel,
  withBookmarks,
} from "./chats";
import { ChatMarkIcon, chatStateIcon, isAtWork } from "./chat-mark";
import { useShowChatGroup } from "./chat-group";
import { useDeleteChat } from "./delete-chat";
import { holds } from "./drag/landing";
import {
  pressBookmark,
  pressFolder,
  pressPlace,
  pressShortcut,
} from "./drag/press-bookmark";
import { dragAtom, dragPoint, useDragFrame } from "./drag/session";
import { DROP_TONE } from "./drag/tone";
import { DraftRow } from "./draft-row";
import { TAGS, ViewButton } from "./filter-head";
import { GROUP_WIDTH_MIN } from "./group-sidebar";
import { SIDE_WIDTH_MIN } from "@/shared/window/side-widths";
import {
  useAllBookmarksTarget,
  useOutlineDrop,
  useOutlineTarget,
} from "./drag/use-bookmarks-drag";
import { FileMark } from "./file-mark";
import { hideFrequentSite } from "./frequent-sites";
import { PageContextMenu } from "./page-menu";
import {
  dealRows,
  iconsPerLine,
  PANEL_HEADING_HEIGHT,
  PANEL_ICON_LINE_HEIGHT,
  PANEL_ROW_HEIGHT,
} from "./side-panel-fit";
import {
  keptFoldedSectionsAtom,
  type PanelSectionId,
} from "./side-panel-order";
import { PanelSections, PressSectionContext } from "./side-panel-sections";
import { type Place } from "./files-places";
import { FolderMark } from "./folder-mark";
import { useFolderRowsTarget } from "./favorites-drops";
import { usePlaceInto } from "./place-into";
import { PlaceItems } from "./place-items";
import { PlaceMenu } from "./place-menu";
import { TabRowControl } from "./tab-location-row";
import { useOwnApps, usePickedToSetUp } from "./use-own-apps";
import {
  notePanelPickAcross,
  sidePanelChatFiltersAtom,
  sidePanelScheduledWholeAtom,
  sidePanelSearchAskedAtom,
  type SidePanelView,
  sidePanelViewAtom,
  useSidePanel,
  releaseHeldBackAtom,
} from "./side-panel-state";
import { useWindowTabs } from "./window-tabs";
import { panelPickBeside } from "@/shared/window/beside-chat";
import { useProjectShift } from "./use-project-shift";
import { NoSearchResults, SearchField } from "./search-field";
import { ListedDraftsContext, useShell } from "./shell-context";
import { useMinuteClock } from "./use-minute-clock";
import { chatHref, newChatHref } from "@/shared/window/window-href";

/** Where the group up draws its side panel: the window's column at its right edge (`SidePanelSlot`). */
const sidePanelSlotAtom = atom<HTMLElement | null>(null);

/** Dragged narrower than this, the side panel slides shut rather than stopping at its floor. */
const SIDE_PANEL_COLLAPSE_THRESHOLD = 180;

/**
 * How wide the side panel may be in a window whose group and panel share
 * `width`: the row less what the group keeps, within the panel's own floor
 * and ceiling.
 */
function sidePanelBounds(width: number): RailBounds {
  return {
    collapse: SIDE_PANEL_COLLAPSE_THRESHOLD,
    initial: SIDE_PANEL_WIDTH_DEFAULT,
    max: Math.min(
      SIDE_PANEL_WIDTH_MAX,
      Math.max(SIDE_PANEL_WIDTH_MIN, width - GROUP_WIDTH_MIN),
    ),
    min: SIDE_PANEL_WIDTH_MIN,
  };
}

/** The least a group with one side keeps beside the side panel before the panel steps away. */
const ONE_SIDE_BESIDE_PANEL = 560;
/** The least each side of a split keeps beside the side panel before the panel steps away. */
const SPLIT_SIDE_BESIDE_PANEL = 420;

/**
 * Whether a window whose group and panel share `width` has room for the
 * panel at `panelWidth` beside the group's `sides`, each at a width that
 * still reads well. The share is the same with the panel out of the way, so
 * the answer holds once the panel goes or comes back.
 */
export function sidePanelRoomOf(
  width: number,
  panelWidth: number,
  sides: number,
): boolean {
  const group =
    sides > 1 ? sides * SPLIT_SIDE_BESIDE_PANEL : ONE_SIDE_BESIDE_PANEL;
  return width >= group + panelWidth;
}

/**
 * Whether a split opening in a window whose group and panel share `width`
 * leaves each side the room a group of one side keeps beside the panel at
 * `panelWidth`. Without it the panel is put away as the split opens.
 */
export function splitOpensBesidePanel(
  width: number,
  panelWidth: number,
): boolean {
  return width >= 2 * ONE_SIDE_BESIDE_PANEL + panelWidth;
}

/**
 * Whether the group's `sides` fit at their narrowest beside the panel at
 * `panelWidth`, in a window whose group and panel share `width`. Past this
 * the sides would scroll sideways, so the panel steps away.
 */
export function sidesFitBesidePanel(
  width: number,
  panelWidth: number,
  sides: number,
): boolean {
  const group = sides * SIDE_WIDTH_MIN + (sides - 1) * WINDOW_CARD_GAP;
  return width >= group + panelWidth;
}

/**
 * The window's column for the side panel, on its own ground at the right
 * edge as the sidebar is at the left, outside the card: the sidebar's rail
 * mirrored, so it slides in and out and is resized as the sidebar is. It
 * shows the group up's panel and comes and goes at once as the group up
 * changes, and is there while the panel is open or sliding shut. The tab
 * with the keyboard in the group up draws the panel into it
 * (`SidePanelHere`), so a pick goes to that tab. Its ground moves the
 * window, as the sidebar's does, past what takes a click. It keeps the
 * pages of the extension side panels open in this window's tabs, whether
 * shown or not.
 */
export function SidePanelRail({
  group,
  isOpen,
  isSplitOpening,
  onCollapse,
}: {
  group: string | undefined;
  isOpen: boolean;
  /** Whether the group stands open for a side a drop would make, which the panel comes and goes with at once. */
  isSplitOpening: boolean;
  onCollapse: () => void;
}) {
  const setSlot = useSetAtom(sidePanelSlotAtom);
  const rowWidth = useAtomValue(rowWidthAtom);
  const layoutWidth = useAtomValue(sidePanelLayoutWidthAtom);
  // The row the group and the panel share, in CSS px, as measured together.
  const width = rowWidth + layoutWidth;
  useExtensionSidePanelPages();
  return (
    <StudioSidebarRail
      bounds={sidePanelBounds(width)}
      contentKey={`${group ?? ""} ${isSplitOpening ? "opening" : ""}`}
      isOpen={isOpen}
      label="Resize the side panel"
      onCollapse={onCollapse}
      panelClassName="border-l-0 bg-transparent"
      side="right"
      unmountsWhenClosed
      widthAtom={sidePanelWidthAtom}
    >
      <aside
        aria-label="Side Panel"
        className={cn(
          "flex min-h-0 flex-1 flex-col pr-2 pb-2 pl-1",
          WINDOW_DRAG,
        )}
        ref={setSlot}
        style={{ paddingTop: windowCardTop(isMacOS()) }}
      />
    </StudioSidebarRail>
  );
}

/**
 * The side panel floating over the group's far edge, in a window with no
 * room for it beside the group: shown by the person all the same, by its
 * chord or a chat's crumb. Escape closes it, wherever the caret is, and so
 * does a pick that changes the tab up.
 */
export function SidePanelFloat({
  group,
  onClose,
}: {
  group: string | undefined;
  onClose: () => void;
}) {
  const setSlot = useSetAtom(sidePanelSlotAtom);
  const width = useAtomValue(sidePanelWidthAtom);
  const windowTabs = useWindowTabs();
  const layout = group === undefined ? undefined : windowTabs.layoutOf(group);
  const side = layout?.sides[layout.focused];
  const up = side?.tabs.find((tab) => tab.id === side.up);
  const where = [
    up?.id ?? "",
    up === undefined ? "" : up.kind === "screen" ? up.href : up.url,
  ].join("\n");
  const close = useEffectEvent(onClose);
  const was = useRef({ group, where });
  useEffect(() => {
    const before = was.current;
    was.current = { group, where };
    // Another group coming up with its own panel floating keeps it.
    if (before.group === group && before.where !== where) {
      close();
    }
  }, [group, where]);
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // Whatever in the panel takes Escape first (the search, a menu) keeps it.
    const keyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing
      ) {
        close();
      }
    };
    // Pressed anywhere else, Escape is the panel's ahead of what it floats
    // over (a chat's Stop, the caret's own), which never hears it. A menu
    // or dialog up over both keeps the press.
    const keyDownOutside = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.isComposing ||
        (event.target instanceof Node &&
          panelRef.current?.contains(event.target) === true) ||
        isLayerUp()
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keydown", keyDownOutside, { capture: true });
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keydown", keyDownOutside, { capture: true });
    };
  }, []);
  // The slot stays this one's through its slide out, and is given up only if
  // nothing has taken it since.
  const asideRef = (node: HTMLElement | null) => {
    panelRef.current = node;
    setSlot(node);
    return () => {
      panelRef.current = null;
      setSlot((slot) => (slot === node ? null : slot));
    };
  };
  return (
    <motion.aside
      animate="in"
      aria-label="Side Panel"
      className="absolute right-3 bottom-3 z-30 flex min-h-0 flex-col rounded-xl bg-background pr-1 pb-1 pl-1 shadow-xl"
      exit="out"
      initial="out"
      ref={asideRef}
      style={{ top: windowCardTop(isMacOS()) + 4, width }}
      variants={FLOAT_SLIDE}
    />
  );
}

/**
 * How the floating panel comes and goes: from past the window's edge and
 * back, on the rail's own motion, as the panel beside the group slides.
 * `custom` on the presence around it is whether it leaves at once, which it
 * does when the panel opens beside the group in its place.
 */
const FLOAT_SLIDE = {
  in: {
    opacity: 1,
    transition: { opacity: RAIL_FADE_TRANSITION, x: RAIL_SLIDE_TRANSITION },
    x: 0,
  },
  out: (leavesAtOnce: boolean | undefined) => ({
    opacity: 0,
    transition:
      leavesAtOnce === true
        ? { duration: 0 }
        : { opacity: RAIL_FADE_TRANSITION, x: RAIL_SLIDE_TRANSITION },
    x: "120%",
  }),
};

/**
 * Ground that moves the window, as the sidebar's does; from a press until a
 * drag lets go it is the page's alone, so nothing carried onto it can be
 * taken for moving the window.
 */
const WINDOW_DRAG =
  "[-webkit-app-region:drag] in-data-pressing:[-webkit-app-region:no-drag] in-data-tab-held:[-webkit-app-region:no-drag]";

/** The corner's button that opens the side panel, shown only while it is closed. */
export function ShowSidePanelControl({ onClick }: { onClick: () => void }) {
  return (
    <TabRowControl
      dragsWindow
      chord="toggleSidePanel"
      disabled={false}
      icon={<SidebarSimpleIcon className="size-4 -scale-x-100" />}
      label="Show Side Panel"
      onClick={onClick}
    />
  );
}

/**
 * The side panel of the group this tab is in, drawn into the window's
 * column for it while that column is there: open, or sliding shut. `onOpen`
 * puts a site in this tab and `onVisit` a place of the app's own, as the
 * bookmarks bar does.
 */
export function SidePanelHere({
  group,
  onOpen,
  onVisit,
  targetId,
}: {
  group: string;
  onOpen: (url: string) => void;
  onVisit: (href: string) => void;
  /** The page this tab shows, whose extension side panel, when one shows beside it, shows in place of the panel's own contents. */
  targetId: BrowserTargetId | undefined;
}) {
  const slot = useAtomValue(sidePanelSlotAtom);
  const extensionPanel = useExtensionSidePanelOf(targetId);
  if (!slot) {
    return null;
  }
  return createPortal(
    extensionPanel && targetId ? (
      <ExtensionSidePanelView
        besideTab={targetId}
        key={extensionPanel.key}
        panel={extensionPanel}
      />
    ) : (
      <SidePanel group={group} onOpen={onOpen} onVisit={onVisit} />
    ),
    slot,
  );
}

/**
 * Apps, Chats, Files and Bookmarks, each opening in the tab as a bookmark
 * does (`bookmarkClicks`): a click in place, Back returning, a Cmd-click in
 * a new tab, a drag to wherever it goes. A chat that is all its group shows
 * keeps its place: anything but a chat opens on the other side of it, which
 * takes the keyboard and so the picks after it. Add an app opens the Apps
 * page in a new tab group instead. A chat open in a tab group
 * brings that group up instead, with its panel open. All chats and All
 * bookmarks show the whole list in the panel, with Back to the rest,
 * sliding in and back out as a navigation stack pushes and pops.
 */
export function SidePanel({
  group,
  onOpen,
  onVisit,
}: {
  group: string;
  onOpen: (url: string) => void;
  onVisit: (href: string) => void;
}) {
  const [view, setView] = useAtom(sidePanelViewAtom(group));
  // The list and its name slide in from the right as a whole list opens,
  // and back from the left to the rest; the close button stays put.
  const headShiftRef = useRef<HTMLDivElement>(null);
  const listShiftRef = useRef<HTMLDivElement>(null);
  const shownList = view === "home" ? undefined : view;
  useProjectShift(headShiftRef, shownList);
  useProjectShift(listShiftRef, shownList);
  const { setOpen, keepForPick } = useSidePanel(group);
  const appWindow = useWindow();
  const windowTabs = useWindowTabs();
  // A pick across from the panel's tab, where the rule for plain clicks
  // says (`panelPickBeside`); undefined for one in its own place.
  const besideOf = (href: string | undefined) => {
    const beside = panelPickBeside(windowTabs.layoutOf(group), href);
    if (beside === undefined) {
      return undefined;
    }
    notePanelPickAcross(group);
    return { from: { kind: "besideTab" as const, tab: beside } };
  };
  const openAddress = useOpenAddress({
    loadHere: (url) => {
      keepForPick();
      onOpen(url);
    },
    visitHere: (href) => {
      keepForPick();
      onVisit(href);
    },
  });
  // A bookmark is an address the person chose, so opening a site's counts
  // the way typing it would.
  const open: OpenAddress = (address, asked) => {
    const target = targetOfAddress(address);
    if (target?.kind === "page") {
      noteTypedPage(address);
    }
    const href =
      target === undefined || target.kind === "page"
        ? undefined
        : hrefOfTarget(target);
    openAddress(address, asked ?? (target && besideOf(href)));
  };
  const openScreen: OpenAddress = (href, asked) => {
    const beside = asked === undefined ? besideOf(href) : undefined;
    if (beside) {
      appWindow.openScreen(href, beside);
    } else if (asked === undefined) {
      keepForPick();
      onVisit(href);
    } else {
      appWindow.openScreen(href, askedOfBookmark(asked));
    }
  };
  // Add an app opens the Apps page as every built-in page opens
  // (`openBuiltInPage`), a tab of the group up.
  const openAppsPage: OpenAddress = (href, asked) => {
    if (asked === undefined) {
      openBuiltInPage(href);
    } else {
      openScreen(href, asked);
    }
  };
  const home = () => {
    setView("home");
  };
  const columnRef = useRef<HTMLDivElement>(null);
  const pointer = usePointerInColumn(columnRef);
  const isHeldOver = useHeldOverColumn(columnRef);
  // Files held over a folder of the Files section go into it, as they do
  // over that folder in Files' own Favorites.
  const placing = usePlaceInto();
  useFolderRowsTarget({
    onInto: (files, folder, { copies }) => {
      void placing.placeInto(copies ? "copy" : "move", [...files], {
        hostPath: folder,
      });
    },
    within: () => columnRef.current,
  });
  // Gray and a little faint until the pointer or the keyboard is on it,
  // something is held over it, or a menu of its own is open, so its icons
  // draw no eye away from the page. Between its head and the room under its
  // last row none of it moves the window, so the pointer coming onto it, a
  // gap between rows included, is seen; the head's ground and that room
  // drag, as the tab strip and the sidebar's empty space do.
  return (
    <div
      className="@container flex min-h-0 flex-1 flex-col opacity-85 grayscale [-webkit-app-region:no-drag] has-focus-visible:opacity-100 has-focus-visible:grayscale-0 has-data-[state=open]:opacity-100 has-data-[state=open]:grayscale-0 data-pointer-in:opacity-100 data-pointer-in:grayscale-0"
      data-pointer-in={pointer.isIn || isHeldOver || undefined}
      data-side-panel=""
      onPointerEnter={pointer.onPointerEnter}
      ref={columnRef}
    >
      <PanelHead
        onClose={() => {
          setOpen(false);
        }}
        shiftRef={headShiftRef}
        {...(view !== "home" && { onBack: home, title: VIEW_TITLES[view] })}
      />
      {placing.dialog}
      <div className="flex min-h-0 flex-1 flex-col" ref={listShiftRef}>
        {view === "home" && (
          <PanelHome
            group={group}
            onAll={setView}
            open={open}
            openAppsPage={openAppsPage}
            openScreen={openScreen}
          />
        )}
        {view === "apps" && (
          <AllApps
            open={open}
            openAppsPage={openAppsPage}
            openScreen={openScreen}
          />
        )}
        {view === "chats" && <AllChats group={group} open={openScreen} />}
        {view === "bookmarks" && (
          <PanelScroll>
            <BookmarkTree isBarOpenAtFirst open={open} />
          </PanelScroll>
        )}
      </div>
    </div>
  );
}

/**
 * The panel's top row: the close button at its end, and in a whole list,
 * Back and the list's name ahead of it.
 */
function PanelHead({
  onBack,
  onClose,
  shiftRef,
  title,
}: {
  onBack?: () => void;
  onClose: () => void;
  /** What slides as a whole list opens or closes: Back and the list's name. */
  shiftRef: RefObject<HTMLDivElement | null>;
  title?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-10 shrink-0 items-center gap-0.5 pl-0.5 [&_button]:[-webkit-app-region:no-drag]",
        WINDOW_DRAG,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-0.5" ref={shiftRef}>
        {onBack && (
          <TabRowControl
            disabled={false}
            icon={<CaretLeftIcon className="size-3.5" />}
            label="Back"
            onClick={onBack}
          />
        )}
        {title !== undefined && (
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
            {title}
          </h2>
        )}
      </div>
      <TabRowControl
        dragsWindow
        chord="toggleSidePanel"
        disabled={false}
        icon={<XIcon className="size-4" />}
        label="Close Side Panel"
        onClick={onClose}
      />
    </div>
  );
}

/**
 * What scrolls in the panel, fading out at an end with more past it. It
 * reaches over the panel's side padding, which leaves a section lifted out
 * of it room for its tilt and shadow (`PanelSections`). The room under its last row moves the window, as the sidebar's does.
 */
function PanelScroll({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      className="-mr-2 -ml-1 flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y pr-2 pb-2 pl-1 [-webkit-app-region:no-drag]"
      ref={ref}
    >
      {children}
      <div className={cn("min-h-2 flex-1", WINDOW_DRAG)} />
    </div>
  );
}

/** What folds a section to its first row and opens it again; none for one with nothing past that row. */
type SectionFold = { isFolded: boolean; onToggle: () => void } | undefined;

/**
 * A section's name over its rows. Given `fold`, the name is a button with a
 * caret that folds the section. Given `all`, the way to the section's whole
 * list stands at the heading's end. In the panel's sections the heading is
 * what the section is dragged by.
 */
function Heading({
  all,
  children,
  fold,
}: {
  all?: { label: string; onClick: () => void } | undefined;
  children: ReactNode;
  fold?: SectionFold;
}) {
  const onPointerDown = useContext(PressSectionContext);
  return (
    <h3
      className="flex h-6 items-center text-xs font-medium text-muted-foreground not-first:mt-2"
      onPointerDown={(event) => {
        // A press on a button is the button's, so one that slips still clicks it.
        if (
          event.target instanceof Element &&
          event.target.closest("button") === null
        ) {
          onPointerDown?.(event);
        }
      }}
    >
      {fold ? (
        <button
          aria-expanded={!fold.isFolded}
          className="group/heading flex h-6 cursor-default items-center gap-0.5 rounded-md px-2 hover:bg-foreground/6 hover:text-foreground"
          onClick={fold.onToggle}
          onPointerDown={onPointerDown}
          type="button"
        >
          {children}
          <CaretRightIcon
            className={cn(
              "size-3 opacity-60 transition-transform duration-150 group-hover/heading:opacity-100 motion-reduce:transition-none",
              !fold.isFolded && "rotate-90",
            )}
          />
        </button>
      ) : (
        <span className="px-2">{children}</span>
      )}
      {all && (
        <button
          aria-label={all.label}
          className="ml-auto flex h-6 cursor-default items-center rounded-md px-2 text-[11px] font-normal hover:bg-foreground/6 hover:text-foreground"
          onClick={all.onClick}
          type="button"
        >
          See all
        </button>
      )}
    </h3>
  );
}

const ROW =
  "flex h-7 w-full shrink-0 cursor-default items-center gap-2 rounded-lg px-2 text-left text-[13px] text-foreground/85 hover:bg-foreground/6 hover:text-foreground data-[state=open]:bg-foreground/6";

/** A section with nothing in it yet: one gray row with an icon, inset like the rows it stands in for. */
const EMPTY_SLOT =
  "flex min-h-7 w-full shrink-0 cursor-default items-center gap-2 rounded-lg px-2 py-1 text-left text-[13px] text-muted-foreground";

/** An element's height in layout px, kept current as it changes. */
function useLayoutHeight(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ height: 0, isResizing: false });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    let settle: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      const height = element.offsetHeight;
      setSize((was) =>
        was.height === height
          ? was
          : // The first height, or one after being hidden, is no resize.
            { height, isResizing: was.height > 0 },
      );
      clearTimeout(settle);
      settle = setTimeout(() => {
        setSize((was) =>
          was.isResizing ? { ...was, isResizing: false } : was,
        );
      }, FIT_ROW_SETTLE_MS);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      clearTimeout(settle);
      observer.disconnect();
    };
  }, [ref]);
  return size;
}

/** How many of the Apps section's icons fit on a line of `ref`, kept current as it changes width. */
function useIconsPerLine(ref: RefObject<HTMLElement | null>) {
  const [count, setCount] = useState(1);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const measure = () => {
      setCount(iconsPerLine(element.offsetWidth));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [ref]);
  return count;
}

/** How a row the fit deals in or takes back grows open or folds away. */
const FIT_ROW_TRANSITION = { duration: 0.16, ease: "easeOut" } as const;

/** How long after the panel's last change of height it counts as resizing (`useLayoutHeight`). */
const FIT_ROW_SETTLE_MS = 200;

/** Whether the panel is being resized or a section folded or opened, the times `FitRows` animate. */
const RowsMoveContext = createContext(false);

/**
 * Rows the fit deals out (`PanelHome`), each growing open as a resize or a
 * fold makes room for it and folding away as one takes the room back. Rows that
 * come and go otherwise (the panel opening, a new tab, data arriving), and
 * those in `still`, which animate on their own, just appear.
 */
function FitRows({
  children,
  still,
}: {
  children: ReactElement[];
  still?: ReadonlySet<string>;
}) {
  const isReduced = useReducedMotion() ?? false;
  const areMoving = useContext(RowsMoveContext);
  return (
    <AnimatePresence initial={false}>
      {children.map((child) => {
        const key = String(child.key);
        const moves = areMoving && !isReduced && !still?.has(key);
        return (
          <motion.div
            animate={{
              height: "auto",
              opacity: 1,
              // Grown in, the row stops clipping, so a drop's line shows past it.
              transitionEnd: { overflow: "visible" },
            }}
            className="flex shrink-0 flex-col"
            exit={
              moves
                ? { height: 0, opacity: 0, overflow: "hidden" }
                : { opacity: 0 }
            }
            initial={
              moves ? { height: 0, opacity: 0, overflow: "hidden" } : false
            }
            key={key}
            transition={moves ? FIT_ROW_TRANSITION : { duration: 0 }}
          >
            {child}
          </motion.div>
        );
      })}
    </AnimatePresence>
  );
}

/** The most lines of icons Apps shows, the most used apps; See all has the rest. */
const APPS_LINES = 2;

/** How much taller Apps' first line of icons (`size-8`) is than a row, in layout px. */
const APPS_LINE_EXTRA = 4;

/** What the scroll keeps under the last row: its bottom padding and the room that moves the window (`PanelScroll`). */
const PANEL_SCROLL_FOOT = 16;

/**
 * The panel's sections, fit to its height. Every section always shows its
 * heading and its first row, its way in or a line saying it is empty, and
 * the room left is dealt out a row at a time to Chats, Files, Web, Bookmarks
 * and Apps (a line of icons) in turn, whatever order they stand in
 * (`dealRows`), so a short window takes evenly from each, none is ever pushed
 * out of sight, and moving one changes no section's size. A section folded
 * by its heading keeps its first row and leaves its share to the others.
 */
function PanelHome({
  group,
  onAll,
  open,
  openAppsPage,
  openScreen,
}: {
  group: string;
  onAll: (view: SidePanelView) => void;
  open: OpenAddress;
  openAppsPage: OpenAddress;
  openScreen: OpenAddress;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const appsRef = useRef<HTMLDivElement>(null);
  const scheduledRef = useRef<HTMLDivElement>(null);
  const { height, isResizing } = useLayoutHeight(scrollRef);
  const perLine = useIconsPerLine(appsRef);
  const { height: scheduledHeight } = useLayoutHeight(scheduledRef);
  const apps = useOwnApps();
  const picked = usePickedToSetUp();
  const chats = useListedChats();
  const scheduled = useScheduledRows(group);
  const inScheduled = new Set(scheduled.shown.map(({ chat }) => chat.id));
  const unscheduled = chats.filter((chat) => !inScheduled.has(chat.id));
  const files = useFilesRows();
  const frequent = useFrequentSites();
  const bookmarks = useAtomValue(bookmarksStateAtom);
  const bookmarkRows =
    (barItems(bookmarks).length > 0 ? 1 : 0) +
    rootItems(bookmarks, OTHER_ROOT).length;
  const [folded, setFolded] = useAtom(keptFoldedSectionsAtom);
  const [isWhole, setWhole] = useAtom(sidePanelScheduledWholeAtom(group));
  // Asked for whole, Scheduled opens however it was left.
  const isFolded = (section: PanelSectionId) =>
    folded.includes(section) && !(section === "scheduled" && isWhole);
  const [isFolding, setFolding] = useState(false);
  const foldSettle = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(foldSettle.current);
    },
    [],
  );
  const foldOf = (section: PanelSectionId, hasMore: boolean): SectionFold =>
    hasMore
      ? {
          isFolded: isFolded(section),
          onToggle: () => {
            // A row leaves the way it was last drawn, so the rows are drawn
            // as moving before any goes.
            flushSync(() => {
              setFolding(true);
            });
            clearTimeout(foldSettle.current);
            foldSettle.current = setTimeout(() => {
              setFolding(false);
            }, FIT_ROW_SETTLE_MS);
            const others = folded.filter((each) => each !== section);
            setFolded(isFolded(section) ? others : [...others, section]);
            if (section === "scheduled") {
              setWhole(false);
            }
          },
        }
      : undefined;
  const sections = 5;
  // Past Apps' first line: its icons stand taller than a row, and the row of
  // apps to set up is always there, in place of the icons while there are none.
  const appsExtra =
    picked.length > 0
      ? PANEL_ICON_LINE_HEIGHT +
        (apps.length > 0 ? APPS_LINE_EXTRA : -PANEL_ROW_HEIGHT)
      : apps.length > 0
        ? APPS_LINE_EXTRA
        : 0;
  const room =
    height -
    PANEL_SCROLL_FOOT -
    appsExtra -
    scheduledHeight -
    sections * (PANEL_HEADING_HEIGHT + PANEL_ROW_HEIGHT);
  // Past the first row: Files' and Web's first is their Browse row.
  const wants = {
    apps: Math.min(
      APPS_LINES - 1,
      Math.max(0, Math.ceil(apps.length / perLine) - 1),
    ),
    bookmarks: Math.max(0, bookmarkRows - 1),
    chats: Math.max(0, unscheduled.length - 1),
    files: files.count,
    web: frequent.length,
  };
  const wantOf = (section: keyof typeof wants) =>
    isFolded(section) ? 0 : wants[section];
  const [
    chatsMore = 0,
    filesMore = 0,
    webMore = 0,
    bookmarksMore = 0,
    appsMore = 0,
  ] = dealRows(
    room,
    [
      wantOf("chats"),
      wantOf("files"),
      wantOf("web"),
      wantOf("bookmarks"),
      wantOf("apps"),
    ],
    [undefined, undefined, undefined, undefined, PANEL_ICON_LINE_HEIGHT],
  );
  return (
    <RowsMoveContext value={isResizing || isFolding}>
      <PanelScroll ref={scrollRef}>
        <PanelSections
          contents={{
            apps: (
              <div className="flex shrink-0 flex-col" ref={appsRef}>
                <AppsSection
                  apps={apps}
                  fold={foldOf("apps", wants.apps > 0)}
                  lines={1 + appsMore}
                  onAll={() => {
                    onAll("apps");
                  }}
                  open={open}
                  openAppsPage={openAppsPage}
                  openScreen={openScreen}
                  perLine={perLine}
                  picked={picked}
                />
              </div>
            ),
            bookmarks: (
              <BookmarksSection
                fold={foldOf("bookmarks", wants.bookmarks > 0)}
                onAll={() => {
                  onAll("bookmarks");
                }}
                open={open}
                shown={1 + bookmarksMore}
              />
            ),
            chats: (
              <ChatsSection
                chats={unscheduled}
                fold={foldOf("chats", wants.chats > 0)}
                group={group}
                onAll={() => {
                  onAll("chats");
                }}
                open={openScreen}
                shown={1 + chatsMore}
                total={chats.length}
              />
            ),
            files: (
              <FilesSection
                fold={foldOf("files", wants.files > 0)}
                held={files.rows ? 0 : filesMore}
                open={openScreen}
                rows={files.rows?.slice(0, filesMore) ?? []}
              />
            ),
            // Sized by its own rows, so the others fit what is left.
            scheduled: (
              <div
                className="flex shrink-0 flex-col empty:hidden"
                ref={scheduledRef}
              >
                <ScheduledSection
                  fold={foldOf("scheduled", scheduled.scheduled.length > 1)}
                  group={group}
                  open={openScreen}
                  {...scheduled}
                />
              </div>
            ),
            web: (
              <WebSection
                fold={foldOf("web", wants.web > 0)}
                open={open}
                openScreen={openScreen}
                sites={frequent.slice(0, webMore)}
              />
            ),
          }}
          group={group}
        />
      </PanelScroll>
    </RowsMoveContext>
  );
}

/** The person's own apps as `lines` lines of icons, `perLine` on each; a pick goes to its site where it has one, else its page in Instrument. */
function AppsSection({
  apps,
  fold,
  lines,
  onAll,
  open,
  openAppsPage,
  openScreen,
  perLine,
  picked,
}: {
  apps: OwnApp[];
  fold: SectionFold;
  lines: number;
  onAll: () => void;
  open: OpenAddress;
  /** Opens the Apps page, where an app is added. */
  openAppsPage: OpenAddress;
  openScreen: OpenAddress;
  perLine: number;
  picked: ReturnType<typeof usePickedToSetUp>;
}) {
  if (apps.length === 0 && picked.length === 0) {
    return (
      <>
        <Heading>Apps</Heading>
        <button
          className={cn(
            EMPTY_SLOT,
            "hover:bg-foreground/6 hover:text-foreground",
          )}
          {...bookmarkClicks(APPS_HREF, openAppsPage)}
          type="button"
        >
          <PlusIcon className="size-4 shrink-0" />
          Add an app
        </button>
      </>
    );
  }
  const shown = lines * perLine;
  return (
    <>
      <Heading
        all={
          apps.length > 0
            ? { label: "See all apps", onClick: onAll }
            : undefined
        }
        fold={fold}
      >
        Apps
      </Heading>
      <FitRows>
        {cluster(apps.slice(0, shown), perLine).map((line, at) => (
          <div
            className={cn("flex gap-0.5 px-0.5", at > 0 && "pt-0.5")}
            key={at}
          >
            {line.map((app) => (
              // Below the icon, clear of the window's top edge the row sits by.
              <Tooltip key={app.slug}>
                <AppMenu app={app} open={open} openScreen={openScreen}>
                  <TooltipTrigger asChild>
                    <button
                      aria-label={app.name}
                      className="grid size-8 cursor-default place-items-center rounded-lg hover:bg-foreground/6 data-[state=open]:bg-foreground/6"
                      {...appClicks(app, open, openScreen)}
                      type="button"
                    >
                      <AccountIcon face={app.face} size={14}>
                        <AppIcon
                          className="size-5"
                          icon={app.icon}
                          name={app.name}
                          site={app.site}
                          size="sm"
                        />
                      </AccountIcon>
                    </button>
                  </TooltipTrigger>
                </AppMenu>
                <TooltipContent side="bottom">{app.name}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        ))}
      </FitRows>
      {picked.length > 0 && (
        <ToSetUpRow openAppsPage={openAppsPage} picked={picked} />
      )}
    </>
  );
}

/**
 * The services picked in setup and not set up yet, as one row: how many
 * there are, its words in line with the Apps heading over it, then a few
 * of their icons at its end, drawn as a secondary
 * button. It opens the Apps page's Ready to set up, where they come first,
 * in a new tab group.
 */
function ToSetUpRow({
  openAppsPage,
  picked,
}: {
  openAppsPage: OpenAddress;
  picked: ReturnType<typeof usePickedToSetUp>;
}) {
  const label = `${picked.length} ${picked.length === 1 ? "app" : "apps"} to set up`;
  return (
    <button
      aria-label={label}
      className={buttonVariants({
        className:
          "mt-0.5 h-8 w-full cursor-default justify-start gap-2 px-2 text-left text-[13px] font-normal",
        size: "sm",
        variant: "secondary",
      })}
      // A plain click opens Ready to set up in a tab group of its own, so it
      // never lands among the tabs of the group up (Getting started on a
      // first launch); a Cmd- or Shift-click still opens a tab here.
      {...bookmarkClicks(`${APPS_HREF}?show=ready`, (href, asked) => {
        openAppsPage(href, asked ?? { gesture: "newGroup" });
      })}
      type="button"
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className="ml-auto flex shrink-0 gap-1">
        {picked.slice(0, 3).map((entry) => (
          <AppIcon
            className="size-4"
            icon={entry.icon}
            key={entry.slug}
            name={entry.name}
            plate
            site={`https://${entry.domain}`}
            size="sm"
          />
        ))}
      </span>
    </button>
  );
}

export type OwnApp = ReturnType<typeof useOwnApps>[number];

/** What a press on an app does: its site where it has one, else its page in Instrument, and a drag takes it as a shortcut. */
export function appClicks(
  app: OwnApp,
  open: OpenAddress,
  openScreen: OpenAddress,
) {
  const page = `/apps/${app.slug}`;
  return {
    ...(app.opensAt === undefined
      ? bookmarkClicks(page, openScreen)
      : bookmarkClicks(app.opensAt, open)),
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      pressShortcut(
        event,
        app.opensAt === undefined
          ? { href: page, title: app.name }
          : { title: app.name, url: app.opensAt },
      );
    },
  };
}

/**
 * The menu over one of the panel's apps: opening it here or in a place of
 * the window's own, as over a bookmark, then Manage, its page in Instrument,
 * where a press goes to its site instead, then the app's own menu
 * (`AppContextMenu`), the one its tile on the Apps page has.
 */
export function AppMenu({
  app,
  children,
  open,
  openScreen,
}: {
  app: OwnApp;
  children: ReactElement;
  open: OpenAddress;
  openScreen: OpenAddress;
}) {
  const placesOf = useWindowPlaces();
  const page = `/apps/${app.slug}`;
  const { opensAt } = app;
  const go = (options?: Parameters<OpenAddress>[1]) => {
    if (opensAt === undefined) {
      openScreen(page, options);
    } else {
      open(opensAt, options);
    }
  };
  const manage =
    opensAt === undefined
      ? undefined
      : () => {
          openScreen(page);
        };
  if (app.record) {
    return (
      <AppContextMenu
        app={app.record}
        name={app.name}
        onManage={manage}
        opens={[
          {
            id: "open",
            label: "Open",
            run: () => {
              go();
            },
          },
          ...placesOf(go),
        ]}
      >
        {children}
      </AppContextMenu>
    );
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        <ContextMenuItem
          onClick={() => {
            go();
          }}
        >
          <ArrowSquareInIcon className="size-4" />
          <span>Open</span>
        </ContextMenuItem>
        <PlaceItems
          components={contextMenuComponents}
          destinations={placesOf(go)}
        />
        {opensAt !== undefined && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => {
                openScreen(page);
              }}
            >
              <GearSixIcon className="size-4" />
              <span>Manage</span>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Every app of the person's, the most used first, then the way to the Apps page, where another is added. */
function AllApps({
  open,
  openAppsPage,
  openScreen,
}: {
  open: OpenAddress;
  /** Opens the Apps page, where an app is added. */
  openAppsPage: OpenAddress;
  openScreen: OpenAddress;
}) {
  const apps = useOwnApps();
  return (
    <PanelScroll>
      {apps.map((app) => (
        <AppMenu app={app} key={app.slug} open={open} openScreen={openScreen}>
          <button
            className={ROW}
            {...appClicks(app, open, openScreen)}
            type="button"
          >
            <AccountIcon face={app.face}>
              <AppIcon
                className="size-4 shrink-0"
                icon={app.icon}
                name={app.name}
                site={app.site}
                size="sm"
              />
            </AccountIcon>
            <span className="min-w-0 truncate">{app.name}</span>
          </button>
        </AppMenu>
      ))}
      <AddAppRow openAppsPage={openAppsPage} />
    </PanelScroll>
  );
}

/** Opens the Apps page (`openAppsPage`), where a new app is found and connected. */
function AddAppRow({ openAppsPage }: { openAppsPage: OpenAddress }) {
  return (
    <button
      className={cn(ROW, "text-muted-foreground")}
      {...bookmarkClicks(APPS_HREF, openAppsPage)}
      type="button"
    >
      <PlusIcon className="size-4 shrink-0" />
      Add an app
    </button>
  );
}

/**
 * A chat picked from the panel: the group it is open in comes up, with its
 * panel open even where the person had closed it, so the list stays in view
 * from one chat to the next; else it opens in this tab.
 */
function useOpenChat(group: string, open: OpenAddress) {
  const windowTabs = useWindowTabs();
  const showChatGroup = useShowChatGroup();
  const releaseHeldBack = useSetAtom(releaseHeldBackAtom);
  return (chat: ChatId) => {
    const there = windowTabs.chatTab(chat)?.group;
    if (!showChatGroup(chat, { from: group })) {
      open(chatHref(chat));
      return;
    }
    if (there !== undefined && there !== group) {
      windowTabs.setGroupOwn(there, { sidePanel: true });
      releaseHeldBack(there);
    }
  };
}

/** Draws a chat's row in the panel, opening and deleting it from there. */
function useChatRow(group: string, open: OpenAddress, density?: RowDensity) {
  const deleteChat = useDeleteChat();
  const openChat = useOpenChat(group, open);
  return (chat: Chat) => (
    <RecentChatRow
      chat={chat}
      {...(density && { density })}
      key={chat.id}
      onDelete={() => {
        deleteChat(chat);
      }}
      onOpen={() => {
        openChat(chat.id);
      }}
      onPress={(event) => {
        pressShortcut(event, {
          href: chatHref(chat.id),
          title: chat.title,
        });
      }}
      shortTime={shortActivityLabel}
    />
  );
}

function ChatRows({
  chats,
  density,
  group,
  open,
}: {
  chats: Chat[];
  density?: RowDensity;
  group: string;
  open: OpenAddress;
}) {
  const row = useChatRow(group, open, density);
  return <>{chats.map(row)}</>;
}

/** A line of All chats: a chat's row, or the rule or heading among them. */
type ChatLine =
  | { chat: Chat; kind: "chat" }
  | { id: string; kind: "other"; node: ReactNode };

/** A row's height in layout px at each density, until it is measured. */
const ROW_HEIGHT_GUESS = {
  one: 28,
  three: 64,
  two: 46,
} satisfies Record<RowDensity, number>;

/**
 * The lines of a list in `scroller` to draw now, where each goes, and the
 * list's whole height. The virtualizer answers from one object that changes
 * under the same identity, which the React Compiler would memoize as never
 * changing, so it stays in this hook, which the compiler leaves alone, and
 * what it hands out are plain values a memoized caller compares.
 */
function useVirtualLines({
  count,
  estimateSize,
  getItemKey,
  scroller,
}: {
  count: number;
  estimateSize: (index: number) => number;
  getItemKey: (index: number) => number | string;
  scroller: HTMLDivElement | null;
}) {
  "use no memo";
  // oxlint-disable-next-line react/incompatible-library -- kept to this "use no memo" hook, which hands out plain values
  const virtualizer = useVirtualizer({
    count,
    estimateSize,
    getItemKey,
    getScrollElement: () => scroller,
    measureElement: (element) =>
      element instanceof HTMLElement ? element.offsetHeight : 0,
    observeElementRect: (instance, callback) => {
      const element = instance.scrollElement;
      if (!element) {
        return;
      }
      const measure = () => {
        callback({ height: element.offsetHeight, width: element.offsetWidth });
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(element);
      return () => {
        observer.disconnect();
      };
    },
    overscan: 8,
    paddingEnd: 16,
  });
  return {
    items: virtualizer.getVirtualItems(),
    measureElement: virtualizer.measureElement,
    totalSize: virtualizer.getTotalSize(),
  };
}

/**
 * All chats' lines in the panel's scroller, drawing only the rows on screen
 * and a few past it. A workspace has hundreds of chats, and each row is a
 * context menu, tooltips and a drag of its own: drawing them all takes
 * seconds, on opening the list, on changing its density and each time its
 * group comes up, since the panel is drawn only for the group up.
 */
function ChatLines({
  density,
  group,
  lines,
  open,
}: {
  density: RowDensity;
  group: string;
  lines: ChatLine[];
  open: OpenAddress;
}) {
  const row = useChatRow(group, open, density);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const { items, measureElement, totalSize } = useVirtualLines({
    count: lines.length,
    estimateSize: (index) =>
      lines[index]?.kind === "chat" ? ROW_HEIGHT_GUESS[density] : 32,
    getItemKey: (index) => {
      const line = lines[index];
      return line === undefined
        ? index
        : line.kind === "chat"
          ? line.chat.id
          : line.id;
    },
    scroller,
  });
  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-y-auto scroll-fade-y [-webkit-app-region:no-drag]"
      ref={setScroller}
    >
      <div className="relative shrink-0" style={{ height: totalSize }}>
        {items.map((virtual) => {
          const line = lines[virtual.index];
          if (!line) {
            return null;
          }
          return (
            <div
              className="absolute inset-x-0 top-0 flex flex-col"
              data-index={virtual.index}
              key={virtual.key}
              ref={measureElement}
              style={{ transform: `translateY(${virtual.start}px)` }}
            >
              {line.kind === "chat" ? row(line.chat) : line.node}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function useListedChats() {
  const { data } = useQuery(chatListOptions());
  return byLastUserMessage((data ?? []).filter((chat) => !chat.archived));
}

/** How many scheduled chats the panel lists until all are asked for. */
const SCHEDULED_SHOWN = 4;

/** How often the scheduled rows read the clock again, so "Tomorrow" moves on. */
const SCHEDULED_CLOCK_MS = 60_000;

/**
 * The chats whose schedule has a run left, soonest first, and the ones the
 * panel's Scheduled section shows, which its Chats section leaves out.
 */
function useScheduledRows(group: string) {
  const { data } = useQuery(chatListOptions());
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  const isAll = useAtomValue(sidePanelScheduledWholeAtom(group));
  const isFolded = useAtomValue(keptFoldedSectionsAtom).includes("scheduled");
  const now = useNow(SCHEDULED_CLOCK_MS);
  const scheduled = (isOn ? (data ?? []) : [])
    .flatMap((chat) => {
      const { schedule } = chat;
      if (!schedule || chat.archived) {
        return [];
      }
      const runs = nextRunTimes(schedule.rule, now, 2);
      const [next] = runs;
      return next === undefined
        ? []
        : [{ chat, isLast: runs.length === 1, next, schedule }];
    })
    .sort(
      (a, b) =>
        (a.schedule.paused ? Infinity : a.next) -
        (b.schedule.paused ? Infinity : b.next),
    );
  return {
    now,
    scheduled,
    shown: isAll
      ? scheduled
      : scheduled.slice(0, isFolded ? 1 : SCHEDULED_SHOWN),
  };
}

/**
 * The scheduled chats, soonest first, above Chats: each row with the chat's
 * mark, a clock until the chat is at work, asking or stopped, and its next run
 * in the date column, its schedule in a tooltip, and Run Now, Pause and Stop
 * Scheduling on a right-click. Cut off after {@link SCHEDULED_SHOWN}; See
 * all lists every one, as the menu bar's All Scheduled Chats does.
 */
function ScheduledSection({
  fold,
  group,
  now,
  open,
  scheduled,
  shown,
}: ReturnType<typeof useScheduledRows> & {
  fold: SectionFold;
  group: string;
  open: OpenAddress;
}) {
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  const appWindow = useWindow();
  const openChat = useOpenChat(group, open);
  const setAll = useSetAtom(sidePanelScheduledWholeAtom(group));
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const runNow = useMutation(rpcClient.schedules.runNow.mutationOptions());
  const devices = [
    ...new Set(scheduled.map(({ schedule }) => schedule.runsOn)),
  ];
  const computers = useQueries({
    queries: devices.map((device) =>
      rpcClient.workspace.chats.computer.queryOptions({
        input: { device },
      }),
    ),
  });
  /** The computer the schedule runs on, when it is another one. */
  const elsewhere = (schedule: Schedule) => {
    const computer = computers[devices.indexOf(schedule.runsOn)]?.data;
    return computer?.here === false ? computer.name : undefined;
  };
  if (!isOn) {
    return null;
  }
  if (scheduled.length === 0) {
    return (
      <div className="flex shrink-0 flex-col">
        <Heading>Scheduled</Heading>
        <button
          className={cn(
            EMPTY_SLOT,
            "hover:bg-foreground/6 hover:text-foreground",
          )}
          onClick={() => {
            appWindow.ask(NEW_SCHEDULED_CHAT_WORDS);
          }}
          type="button"
        >
          <PlusIcon className="size-4 shrink-0" />
          Schedule a chat
        </button>
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-col">
      <Heading
        all={
          scheduled.length > Math.max(shown.length, SCHEDULED_SHOWN)
            ? {
                label: "See all scheduled chats",
                onClick: () => {
                  setAll(true);
                },
              }
            : undefined
        }
        fold={fold}
      >
        Scheduled
      </Heading>
      {shown.map(({ chat, isLast, next, schedule }) => (
        <ContextMenu key={chat.id}>
          <Tooltip>
            <ContextMenuTrigger asChild>
              <TooltipTrigger asChild>
                <button
                  className={ROW}
                  onClick={() => {
                    openChat(chat.id);
                  }}
                  type="button"
                >
                  <ChatMarkIcon
                    icon={
                      <span className="grid size-4 shrink-0 place-items-center text-foreground/65">
                        {chatStateIcon(chat, "size-4") ?? (
                          <ClockIcon
                            className={cn(
                              "size-4",
                              schedule.paused && "text-foreground/30",
                            )}
                          />
                        )}
                      </span>
                    }
                    isUnread={chat.unread}
                    isWorking={isAtWork(chat)}
                  />
                  <span className="min-w-0 flex-1 truncate">{chat.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {schedule.paused ? "Paused" : shortRunTime(next, now)}
                  </span>
                </button>
              </TooltipTrigger>
            </ContextMenuTrigger>
            <TooltipContent className="flex flex-col items-start" side="right">
              <span>{schedule.name}</span>
              <span className="text-muted-foreground">
                {waitingCaption({
                  ...(elsewhere(schedule) !== undefined && {
                    computer: elsewhere(schedule),
                  }),
                  isLast,
                  next,
                  now,
                  paused: schedule.paused,
                })}
              </span>
            </TooltipContent>
          </Tooltip>
          <ContextMenuContent>
            {elsewhere(schedule) === undefined && (
              <ContextMenuItem
                onSelect={() => {
                  runNow.mutate({ id: chat.id });
                }}
              >
                Run Now
              </ContextMenuItem>
            )}
            <ContextMenuItem
              onSelect={() => {
                change.mutate({
                  change: { kind: schedule.paused ? "resume" : "pause" },
                  id: chat.id,
                });
              }}
            >
              {schedule.paused ? "Resume" : "Pause"}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => {
                change.mutate({ change: { kind: "stop" }, id: chat.id });
              }}
              variant="destructive"
            >
              Stop Scheduling
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
    </div>
  );
}

/**
 * The newest `shown` of `chats`, those not in the Scheduled section above, or
 * a line saying there are none yet. `total` counts the scheduled ones too.
 */
function ChatsSection({
  chats,
  fold,
  group,
  onAll,
  open,
  shown,
  total,
}: {
  chats: Chat[];
  fold: SectionFold;
  group: string;
  onAll: () => void;
  open: OpenAddress;
  shown: number;
  total: number;
}) {
  const row = useChatRow(group, open);
  // One box, which the upgrade introduction's coach mark rings.
  return (
    <div className="flex shrink-0 flex-col" data-side-panel-chats="">
      <Heading all={{ label: "See all chats", onClick: onAll }} fold={fold}>
        Chats
      </Heading>
      {total === 0 ? (
        <div className={EMPTY_SLOT}>
          <ChatsCircleIcon className="size-4 shrink-0" />
          No chats yet
        </div>
      ) : (
        <FitRows>{chats.slice(0, shown).map(row)}</FitRows>
      )}
    </div>
  );
}

/**
 * Whether the pointer is over the panel's column. The margin around the
 * panel moves the window, and over it the page gets no pointer events, so
 * `:hover` would end there. The pointer counts as in from the moment it
 * enters until it moves somewhere outside the column, or out of the window.
 */
function usePointerInColumn(ref: RefObject<HTMLElement | null>) {
  const [isIn, setIn] = useState(false);
  useEffect(() => {
    if (!isIn) {
      return;
    }
    const moved = (event: PointerEvent) => {
      const column = ref.current?.closest("aside")?.getBoundingClientRect();
      if (
        !column ||
        event.clientX < column.left ||
        event.clientX > column.right ||
        event.clientY < column.top ||
        event.clientY > column.bottom
      ) {
        setIn(false);
      }
    };
    const left = () => {
      setIn(false);
    };
    document.addEventListener("pointermove", moved);
    document.documentElement.addEventListener("pointerleave", left);
    return () => {
      document.removeEventListener("pointermove", moved);
      document.documentElement.removeEventListener("pointerleave", left);
    };
  }, [isIn, ref]);
  return {
    isIn,
    onPointerEnter: () => {
      setIn(true);
    },
  };
}

/**
 * Whether something held is over the panel's column: a tab, a bookmark or
 * a link the pointer holds, or files the system's drag does, which sends the
 * page none of the pointer events `usePointerInColumn` goes by.
 */
function useHeldOverColumn(ref: RefObject<HTMLElement | null>) {
  const isHeld = useAtomValue(dragAtom) !== undefined;
  const [isOver, setOver] = useState(false);
  useDragFrame(() => {
    const column = ref.current?.closest("aside")?.getBoundingClientRect();
    setOver(column !== undefined && holds(column, dragPoint));
  });
  return isHeld && isOver;
}

/** What each list the panel opens over the rest is called in its head. */
const VIEW_TITLES = {
  apps: "Apps",
  bookmarks: "Bookmarks",
  chats: "Chats",
} satisfies Record<Exclude<SidePanelView, "home">, string>;

/**
 * The chats, newest first, narrowed by the search and its marks, and by
 * Drafts or Archived. Nothing picked is every chat not archived. A search that finds chats the
 * filters keep out counts them on a rule under the list, which shows them
 * under it when pressed.
 */
export function AllChats({
  group,
  open,
}: {
  group: string;
  open: OpenAddress;
}) {
  const [filters, setFilters] = useAtom(sidePanelChatFiltersAtom(group));
  const density = useAtomValue(sidePanelRowDensityAtom);
  const sidePanel = useSidePanel(group);
  const shell = useShell();
  const listedDrafts = useContext(ListedDraftsContext);
  const keepDraft = useSetAtom(applyDraftOpsAtom);
  const now = useMinuteClock();
  const { data } = useQuery(chatListOptions());
  const chats = withBookmarks(data ?? [], useAtomValue(bookmarkedChatsAtom));
  const projects =
    useQuery(rpcClient.workspace.projects.list.queryOptions()).data ?? [];
  const projectNames = new Map(
    projects.map((project) => [project.id, project.name]),
  );
  // Search Chats puts the caret in the search once it is drawn; opening the
  // chats any other way leaves the keyboard where it was.
  const [isSearchAsked, setSearchAsked] = useAtom(
    sidePanelSearchAskedAtom(group),
  );
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isSearchAsked && searchRef.current) {
      searchRef.current.focus();
      setSearchAsked(false);
    }
  }, [isSearchAsked, setSearchAsked]);
  const matched = byLastUserMessage(
    chats.filter((chat) => matchesFilters(chat, filters, projectNames)),
  );
  const outside = outsideFilters(chats, filters, projectNames);
  // The matches outside the filters, once asked for, show under the list
  // while the same view is searched.
  const viewKey = JSON.stringify({ ...filters, search: "" });
  const [widenedIn, setWidenedIn] = useState<string>();
  if (
    widenedIn !== undefined &&
    (filters.search.trim() === "" || widenedIn !== viewKey)
  ) {
    setWidenedIn(undefined);
  }
  const shownOutside = widenedIn === viewKey ? byLastUserMessage(outside) : [];
  const isDrafts = filters.place === "drafts";
  const drafts = isDrafts
    ? listedDrafts.filter((draft) =>
        hasWords(filters.search, [
          draftName(draft) ?? "New chat",
          draft.words,
          projectNames.get(draft.projectId ?? "") ?? "",
        ]),
      )
    : [];
  // A mark is offered while the view, before any mark narrows it, has a chat
  // carrying it; a draft carries neither.
  const unmarked = { ...filters, search: "", tags: [] };
  const offered = isDrafts
    ? []
    : TAGS.filter((tag) =>
        chats.some(
          (chat) =>
            chat[tag.id] && matchesFilters(chat, unmarked, projectNames),
        ),
      );
  const isEmpty = isDrafts
    ? drafts.length === 0
    : matched.length === 0 && shownOutside.length === 0;
  // Counts the search's matches the filters keep out, and shows them when pressed.
  const widenRule = outside.length > 0 && shownOutside.length === 0 && (
    <div className="my-1 flex shrink-0 items-center gap-2 px-2">
      <span className="h-px flex-1 bg-foreground/10" />
      <button
        className="flex h-6 cursor-default items-center rounded-full bg-foreground/5 px-2.5 text-xs text-foreground/70 hover:bg-foreground/8 hover:text-foreground"
        onClick={() => {
          setWidenedIn(viewKey);
        }}
        type="button"
      >
        {outside.length.toLocaleString(displayLocale)} more outside this filter
      </button>
      <span className="h-px flex-1 bg-foreground/10" />
    </div>
  );
  return (
    <>
      <div className="mb-1 flex shrink-0 items-center gap-1 pl-1 [&_button]:[-webkit-app-region:no-drag]">
        <SearchField
          className="h-8 pl-7 text-[13px] [-webkit-app-region:no-drag] [&>svg]:left-2.5"
          inputRef={searchRef}
          offered={offered}
          onChange={(search) => {
            setFilters((current) => ({ ...current, search }));
          }}
          onTokensChange={(tags) => {
            setFilters((current) => ({ ...current, tags }));
          }}
          // Floating, the panel goes away on the Escape that would only
          // have let go of the field.
          {...(sidePanel.isFloating && {
            onEscapeEmpty: () => {
              sidePanel.setOpen(false);
            },
          })}
          placeholder={searchPlaceholderFor(filters)}
          tokens={TAGS.filter((tag) => filters.tags.includes(tag.id))}
          value={filters.search}
        />
        <ViewButton
          className="size-8"
          densityAtom={sidePanelRowDensityAtom}
          hasDayHeadings={false}
        />
      </div>
      <div
        aria-label="Filters"
        className="mb-1.5 flex shrink-0 items-center gap-1 pl-1 [-webkit-app-region:no-drag]"
        role="group"
      >
        {PLACES.map((place) => {
          const isOn = filters.place === place.id;
          return (
            <button
              aria-pressed={isOn}
              className={cn(
                "flex h-7 shrink-0 cursor-default items-center rounded-md px-2 text-[13px]",
                isOn
                  ? "bg-foreground/10 font-medium text-foreground"
                  : "bg-foreground/4 text-foreground/65 hover:bg-foreground/7 hover:text-foreground",
              )}
              key={place.id}
              onClick={() => {
                setFilters(withPlace(filters, isOn ? undefined : place.id));
              }}
              type="button"
            >
              {place.label}
            </button>
          );
        })}
      </div>
      {isEmpty || isDrafts ? (
        <PanelScroll>
          {isEmpty && filters.search.trim() !== "" ? (
            <NoSearchResults
              className="items-start px-2 py-1.5 text-left text-[13px]"
              onClear={() => {
                setFilters({ ...filters, search: "", tags: [] });
              }}
              words={filters.search}
            />
          ) : isEmpty ? (
            <p className="px-2 py-1.5 text-[13px] text-muted-foreground">
              {emptyLineFor(filters, chats.length)}
            </p>
          ) : (
            drafts.map((draft) => (
              <DraftRow
                draft={draft}
                key={draft.id}
                now={now}
                onDelete={() => {
                  shell.discardDraft(draft.id);
                }}
                onOpen={() => {
                  void keepDraft([{ id: draft.id, type: "keep" }]);
                  shell.showDraft(draft.id, () => {
                    open(newChatHref(draft.id));
                  });
                }}
                projects={projects}
              />
            ))
          )}
          {widenRule}
          {shownOutside.length > 0 && (
            <>
              <Heading>Outside this filter</Heading>
              <ChatRows
                chats={shownOutside}
                density={density}
                group={group}
                open={open}
              />
            </>
          )}
        </PanelScroll>
      ) : (
        <ChatLines
          density={density}
          group={group}
          lines={[
            ...matched.map((chat) => ({ chat, kind: "chat" as const })),
            ...(widenRule
              ? [{ id: "widen", kind: "other" as const, node: widenRule }]
              : []),
            ...(shownOutside.length > 0
              ? [
                  {
                    id: "outside",
                    kind: "other" as const,
                    node: <Heading>Outside this filter</Heading>,
                  },
                  ...shownOutside.map((chat) => ({
                    chat,
                    kind: "chat" as const,
                  })),
                ]
              : []),
          ]}
          open={open}
        />
      )}
    </>
  );
}

/** Drafts and Archived, the places a chat can be apart from the rest, as the panel's filter row names them. */
const PLACES: { id: ChatPlace; label: string }[] = [
  { id: "drafts", label: "Drafts" },
  { id: "archived", label: "Archived" },
];

/**
 * The filters standing in `place`, or in none: the search stays, and the
 * marks too, except in Drafts, where a draft carries neither.
 */
function withPlace(
  filters: ChatFilters,
  place: ChatPlace | undefined,
): ChatFilters {
  const { place: _place, ...rest } = filters;
  return {
    ...rest,
    ...(place === undefined ? {} : { place }),
    tags: place === "drafts" ? [] : filters.tags,
  };
}

/** The folders that fill the Files section's rows while fewer files have been opened. */
const FOLDERS_FIRST = ["Downloads", "Documents", "Desktop"];

/** A row of the Files section under Browse files: a file the person opened, or a folder filling in for files not opened yet. */
type FilesRow =
  | {
      file: ReturnType<typeof useRecentFiles>["files"][number];
      kind: "file";
    }
  | { kind: "folder"; place: Place };

/** How many rows the Files section had when it was last read, so it holds that room while a launch reads them again. */
const filesCountAtom = keptAtom("view", "side-panel-files-count.v1", 0);

/**
 * The files the person opened, newest first, then the folders people reach
 * for, which fill the rows the files leave. The folders are where the
 * system keeps them and only those that exist, as Files lists them. Both
 * wait until both are read, so none shows and then gives way: `rows` is
 * undefined until then, and `count` how many there were last time. Only the
 * folders' names are listed, which macOS asks nothing for.
 */
function useFilesRows(): { count: number; rows: FilesRow[] | undefined } {
  const { files, isPending } = useRecentFiles();
  const computer = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const known = computer.data?.favorites ?? [];
  const folders = FOLDERS_FIRST.flatMap(
    (name) =>
      known.find((place) => place.kind === "folder" && place.name === name) ??
      [],
  ).map(
    (place): FilesRow => ({
      kind: "folder",
      place: {
        icon: <FolderMark path={place.path} size="large" />,
        name: place.name,
        path: place.path,
      },
    }),
  );
  const isRead = !isPending && !computer.isPending;
  const [keptCount, setKeptCount] = useAtom(filesCountAtom);
  const count = files.length + folders.length;
  useEffect(() => {
    if (isRead) {
      setKeptCount(count);
    }
  }, [count, isRead, setKeptCount]);
  return isRead
    ? {
        count,
        rows: [
          ...files.map((file): FilesRow => ({ file, kind: "file" })),
          ...folders,
        ],
      }
    : { count: keptCount, rows: undefined };
}

/**
 * Browse files, which opens the home folder and drags
 * as a link to it, then `rows`, or while they are read, the room of `held`
 * of them. The room is no row of `FitRows`, which would keep it a frame
 * beside the rows that take its place.
 */
function FilesSection({
  fold,
  held,
  open,
  rows,
}: {
  fold: SectionFold;
  held: number;
  open: OpenAddress;
  rows: FilesRow[];
}) {
  const now = useMinuteClock();
  const browseHref = folderHref("~");
  const browse = bookmarkClicks(browseHref, open);
  return (
    <>
      <Heading fold={fold}>Files</Heading>
      <button
        className={cn(ROW, "font-medium")}
        {...browse}
        onPointerDown={(event) => {
          pressShortcut(event, { href: browseHref, title: "Files" });
        }}
        type="button"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <FolderOpenIcon className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1 truncate">Browse files</span>
        <CaretRightIcon className="size-3 shrink-0 text-muted-foreground" />
      </button>
      {held > 0 && (
        <div className="shrink-0" style={{ height: held * PANEL_ROW_HEIGHT }} />
      )}
      <FitRows>
        {rows.map((row) =>
          row.kind === "file" ? (
            <RecentFileRow
              day={shortActivityLabel(new Date(row.file.openedAt), now)}
              file={row.file}
              key={row.file.path}
              open={open}
            />
          ) : (
            <PlaceRow
              key={row.place.path}
              open={open}
              place={row.place}
              takesFiles
            />
          ),
        )}
      </FitRows>
    </>
  );
}

/** The sites the person visits most, as the browser's start page lists them, leaving out bookmarked pages and their own apps' sites. */
function useFrequentSites() {
  const bookmarks = useAtomValue(bookmarksStateAtom).bookmarks;
  const apps = useOwnApps();
  return useBrowserStartPages(
    bookmarks.map((bookmark) => bookmark.url),
    apps.flatMap((app) => app.opensAt ?? []),
  ).frequent;
}

/**
 * Browse the web, which opens the browser's start page, then `sites`: each its name, with its host muted after it. Each opens and drags as a bookmark of it does, and its
 * menu takes the site off Frequently visited.
 */
function WebSection({
  fold,
  open,
  openScreen,
  sites,
}: {
  open: OpenAddress;
  openScreen: OpenAddress;
  fold: SectionFold;
  sites: ReturnType<typeof useFrequentSites>;
}) {
  const browse = bookmarkClicks(BROWSER_HREF, openScreen);
  return (
    <>
      <Heading fold={fold}>Web</Heading>
      <button
        className={cn(ROW, "font-medium")}
        {...browse}
        onPointerDown={(event) => {
          pressShortcut(event, { href: BROWSER_HREF, title: "Browser" });
        }}
        type="button"
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          <GlobeIcon className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1 truncate">Browse the web</span>
        <CaretRightIcon className="size-3 shrink-0 text-muted-foreground" />
      </button>
      <FitRows>
        {sites.map((site) => (
          <PageContextMenu
            key={site.url}
            onOpen={(url) => {
              open(url);
            }}
            onRemove={() => {
              hideFrequentSite(site.url);
            }}
            removeLabel="Remove from Frequently visited"
            url={site.url}
          >
            <button
              className={ROW}
              {...bookmarkClicks(site.url, open)}
              onPointerDown={(event) => {
                pressShortcut(event, { title: site.name, url: site.url });
              }}
              title={`${site.name}\n${site.url}`}
              type="button"
            >
              <PageFavicon
                className="size-4"
                favicon={site.favicon}
                hasTooltip={false}
                url={site.url}
              />
              <span className="min-w-0 shrink-0 truncate">{site.name}</span>
              <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                {hostOf(site.url)}
              </span>
            </button>
          </PageContextMenu>
        ))}
      </FitRows>
    </>
  );
}

/** A file the person opened: it opens and drags as a bookmark of it does, and its menu is the one every place has (`PlaceMenu`). */
function RecentFileRow({
  day,
  file,
  open,
}: {
  day: string;
  file: { name: string; path: string };
  open: OpenAddress;
}) {
  const href = fileHref(file.path);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          className={ROW}
          {...bookmarkClicks(href, open)}
          onPointerDown={(event) => {
            pressShortcut(event, { href, title: file.name });
          }}
          type="button"
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            <FileMark
              className="size-4"
              hostPath={file.path}
              name={file.name}
            />
          </span>
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
            {day}
          </span>
        </button>
      </ContextMenuTrigger>
      <PlaceMenu
        hostPath={file.path}
        kind="file"
        onOpen={(options) => {
          open(href, options);
        }}
      />
    </ContextMenu>
  );
}

/** A folder of Files' sidebar: it opens and drags as a bookmark does, and its menu is the one every place has (`PlaceMenu`). With `takesFiles`, files held over it go into its folder (`useFolderRowsTarget`). */
function PlaceRow({
  open,
  place,
  takesFiles = false,
}: {
  open: OpenAddress;
  place: Place;
  takesFiles?: boolean;
}) {
  const href = folderHref(place.path);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          className={ROW}
          {...(takesFiles && {
            "data-folder-row": place.path,
            "data-folder-row-name": place.name,
          })}
          {...bookmarkClicks(href, open)}
          onPointerDown={(event) => {
            pressPlace(event, { ...place, shortcut: true });
          }}
          type="button"
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            {place.icon}
          </span>
          <span className="min-w-0 truncate">{place.name}</span>
        </button>
      </ContextMenuTrigger>
      <PlaceMenu
        hostPath={place.path}
        onOpen={(options) => {
          open(href, options);
        }}
      />
    </ContextMenu>
  );
}

/**
 * The bookmarks bar as a folder, then the first of the bookmarks kept off
 * the bar, `shown` rows in all, or a line saying there are none yet. What
 * is held over the heading is filed at the end of All Bookmarks.
 */
function BookmarksSection({
  fold,
  onAll,
  open,
  shown,
}: {
  fold: SectionFold;
  onAll: () => void;
  open: OpenAddress;
  shown: number;
}) {
  const state = useAtomValue(bookmarksStateAtom);
  const others = rootItems(state, OTHER_ROOT).length;
  const hasBar = barItems(state).length > 0;
  const othersShown = shown - (hasBar ? 1 : 0);
  return (
    <>
      <AllBookmarksDrop>
        {(className) => (
          <div className={cn("rounded-lg", className)}>
            <Heading
              all={
                hasBar || others > 0
                  ? { label: "See all bookmarks", onClick: onAll }
                  : undefined
              }
              fold={fold}
            >
              Bookmarks
            </Heading>
          </div>
        )}
      </AllBookmarksDrop>
      {hasBar || others > 0 ? (
        <BookmarkTree
          animatesRows
          isFolded={fold?.isFolded}
          open={open}
          othersShown={othersShown}
        />
      ) : (
        <div className={EMPTY_SLOT}>
          <BookmarksIcon className="size-4 shrink-0" />
          {/* copy: neil */}
          No bookmarks yet
        </div>
      )}
    </>
  );
}

/** All Bookmarks as a place to drop on, ringed while what is held would go there. */
const ALL_BOOKMARKS_ROW = ":all";

/**
 * What files what is held at the end of All Bookmarks (`useAllBookmarksTarget`):
 * the All bookmarks row or the section's heading.
 * `children` draws it, given the ring while a drop would land there.
 */
function AllBookmarksDrop({
  children,
  className,
}: {
  children: (className: string | undefined) => ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useAllBookmarksTarget({ area: () => ref.current, id: ALL_BOOKMARKS_ROW });
  const drop = useOutlineDrop();
  return (
    <div className={className} ref={ref}>
      {children(drop.row?.id === ALL_BOOKMARKS_ROW ? DROP_TONE : undefined)}
    </div>
  );
}

/** The bookmarks bar's row in the panel, which opens in place over the bar's items. */
const BAR_ROW = ":bar";

/** A row of the panel's bookmarks: the bar's, or a folder or bookmark as the Bookmarks page has them. */
type PanelRow =
  | { count: number; id: typeof BAR_ROW; isOpen: boolean; kind: "bar" }
  | Extract<OutlineRow, { kind: "bookmark" | "folder" }>;

/**
 * The rows the panel lists: the bar as a folder, with its items under it
 * while it is open, then the first `othersShown` of those kept off it, each
 * folder over what is in it while it is open.
 */
function panelRows(
  state: Bookmarks,
  isOpen: ReadonlySet<string>,
  othersShown: number,
): PanelRow[] {
  const rowsIn = (items: readonly BarItem[], depth: number): PanelRow[] =>
    items.flatMap((item): PanelRow[] => {
      if (item.kind === "bookmark") {
        return [
          {
            bookmark: item.bookmark,
            depth,
            id: item.bookmark.id,
            kind: "bookmark",
          },
        ];
      }
      const { folder, items: within } = item;
      const isFolderOpen = isOpen.has(folder.id);
      return [
        {
          count: within.length,
          depth,
          folder,
          id: folder.id,
          isOpen: isFolderOpen,
          kind: "folder",
        },
        ...(isFolderOpen ? rowsIn(within, depth + 1) : []),
      ];
    });
  const bar = barItems(state);
  const isBarOpen = isOpen.has(BAR_ROW);
  const barRow: PanelRow = {
    count: bar.length,
    id: BAR_ROW,
    isOpen: isBarOpen,
    kind: "bar",
  };
  return [
    ...(bar.length > 0 ? [barRow, ...(isBarOpen ? rowsIn(bar, 1) : [])] : []),
    ...rowsIn(rootItems(state, OTHER_ROOT).slice(0, othersShown), 0),
  ];
}

/** The rows inside the folder or bar `id`, at any depth, as they stand under it. */
function rowsUnder(rows: PanelRow[], id: string | undefined): Set<string> {
  const under = new Set<string>();
  const at = rows.findIndex((row) => row.id === id);
  const head = rows[at];
  if (!head) {
    return under;
  }
  const depthOf = (row: PanelRow) => (row.kind === "bar" ? 0 : row.depth);
  for (const row of rows.slice(at + 1)) {
    if (depthOf(row) <= depthOf(head)) {
      break;
    }
    under.add(row.id);
  }
  return under;
}

/**
 * Where something held over a row of the panel's bookmarks lands: the
 * bar's row takes it at the bar's end, or first in the bar from its lower
 * half while it is open; a folder or a bookmark as on the Bookmarks page
 * (`dropTargetAt`).
 */
function panelTargetAt(
  state: Bookmarks,
  row: PanelRow | undefined,
  fraction: number,
  held: ReadonlySet<string>,
): DropTarget | undefined {
  if (row?.kind !== "bar") {
    return row && dropTargetAt(state, [row], 0, fraction, held);
  }
  if (row.isOpen && fraction > 0.5) {
    return {
      kind: "between",
      line: { after: BAR_ROW },
      place: {
        before: siblingsIn(state, undefined).find((each) => !held.has(each.id))
          ?.id,
      },
    };
  }
  return { id: BAR_ROW, kind: "into", place: {} };
}

/**
 * The panel's bookmarks as an outline, each row as it is on the bar: a
 * bookmark opens and drags as one there, and a folder opens in place,
 * drags as one, and opens all on a Cmd-click; each has the bar's menu on a
 * right click. What is held lands among the rows (`useOutlineTarget`).
 */
function BookmarkTree({
  animatesRows = false,
  isBarOpenAtFirst = false,
  isFolded = false,
  open,
  othersShown = Infinity,
}: {
  /** Whether rows grow open and fold away as the fit deals them (`FitRows`). */
  animatesRows?: boolean;
  isBarOpenAtFirst?: boolean;
  /** Whether the section is folded to its first row, which closes the folders open in it. */
  isFolded?: boolean | undefined;
  open: OpenAddress;
  othersShown?: number;
}) {
  const state = useAtomValue(bookmarksStateAtom);
  const store = useStore();
  const openAll = useOpenAllBookmarks();
  const addressOutside = useAddressOutside();
  const [isOpen, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(isBarOpenAtFirst ? [BAR_ROW] : []),
  );
  const [wasFolded, setWasFolded] = useState(isFolded);
  if (isFolded !== wasFolded) {
    setWasFolded(isFolded);
    if (isFolded) {
      setOpen(new Set());
    }
  }
  // A folder being named in a dialog: a new one, placed after the item
  // whose menu asked for it, or one under a new name.
  const [naming, setNaming] = useState<
    | { after?: string; kind: "folder" }
    | { folder: BookmarkFolder; kind: "rename" }
  >();
  // The folder just opened, whose rows grow in.
  const [opened, setOpened] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const rows = panelRows(state, isOpen, othersShown);
  const growing = rowsUnder(rows, opened);
  useOutlineTarget({
    isOff: false,
    list: () => list.current,
    targetAt: (now, index, ...at) =>
      panelTargetAt(now, panelRows(now, isOpen, othersShown)[index], ...at),
  });
  const drop = useOutlineDrop();
  const fit = (drawn: ReactElement[]) =>
    animatesRows ? <FitRows still={growing}>{drawn}</FitRows> : drawn;
  const toggle = (id: string) => {
    const next = new Set(isOpen);
    if (!next.delete(id)) {
      next.add(id);
      setOpened(id);
    }
    setOpen(next);
  };
  return (
    <>
      <div
        className="flex flex-col"
        // Grown in, the rows stop clipping, so a drop's line shows past them.
        onAnimationEnd={(event) => {
          if (event.animationName === "row-open") {
            setOpened(undefined);
          }
        }}
        ref={list}
      >
        {fit(
          rows.map((row) => {
            const at = drop.row?.id === row.id ? drop.row.at : undefined;
            const marks = {
              className: cn(
                ROW,
                "relative",
                growing.has(row.id) &&
                  "animate-[row-open_160ms_ease-out_backwards] overflow-hidden motion-reduce:animate-none",
                at === "into" && DROP_TONE,
                drop.held.has(row.id) && "opacity-40",
              ),
              "data-outline-row": row.id,
            };
            const line = at === "before" || at === "after" ? at : undefined;
            if (row.kind === "bar") {
              return (
                <ContextMenu key={row.id}>
                  <ContextMenuTrigger asChild>
                    <button
                      {...marks}
                      aria-expanded={row.isOpen}
                      onClick={() => {
                        toggle(row.id);
                      }}
                      type="button"
                    >
                      <DropLine at={line} />
                      <BookmarksIcon className="size-4 shrink-0 text-foreground/70" />
                      <span className="min-w-0 flex-1 truncate">
                        Bookmarks bar
                      </span>
                      <Count count={row.count} />
                    </button>
                  </ContextMenuTrigger>
                  <ContextMenuContent className="min-w-52">
                    <NewFolderItem
                      onSelect={() => {
                        setNaming({ kind: "folder" });
                      }}
                    />
                    <ManageBookmarksItem />
                    <ContextMenuSeparator />
                    <ShowBookmarksBarItem />
                  </ContextMenuContent>
                </ContextMenu>
              );
            }
            if (row.kind === "folder") {
              const { folder } = row;
              const clicks = folderClicks(() => {
                openAll(
                  bookmarksToOpen(store.get(bookmarksStateAtom), folder.id),
                  "group",
                );
              });
              return (
                <FolderContextMenu
                  folder={folder}
                  key={row.id}
                  onNewFolder={() => {
                    setNaming({ after: folder.id, kind: "folder" });
                  }}
                  onRename={() => {
                    setNaming({ folder, kind: "rename" });
                  }}
                >
                  <button
                    {...marks}
                    {...clicks}
                    aria-expanded={row.isOpen}
                    data-bookmark-folder={folder.id}
                    onClick={(event) => {
                      clicks.onClick(event);
                      if (!event.defaultPrevented) {
                        toggle(row.id);
                      }
                    }}
                    onPointerDown={(event) => {
                      pressFolder(
                        event,
                        folder,
                        bookmarksDirectlyIn(itemsOfFolder(state, folder.id)),
                      );
                    }}
                    style={indent(row.depth)}
                    type="button"
                  >
                    <DropLine at={line} />
                    <BookmarkFolderIcon isOpen={row.isOpen} />
                    <span className="min-w-0 flex-1 truncate">
                      {folder.title}
                    </span>
                    <Count count={row.count} />
                  </button>
                </FolderContextMenu>
              );
            }
            const { bookmark } = row;
            const outside = addressOutside(bookmark.url);
            return (
              <BookmarkContextMenu
                bookmark={bookmark}
                key={row.id}
                onNewFolder={() => {
                  setNaming({ after: bookmark.id, kind: "folder" });
                }}
                open={open}
              >
                <PageTooltip
                  outsideApp={outside?.app}
                  title={bookmark.title || undefined}
                  url={bookmark.url}
                >
                  <button
                    {...marks}
                    {...bookmarkClicks(bookmark.url, open, outside)}
                    data-bookmark-id={bookmark.id}
                    onPointerDown={(event) => {
                      pressBookmark(event, bookmark);
                    }}
                    style={indent(row.depth)}
                    type="button"
                  >
                    <DropLine at={line} />
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      <AddressMark address={bookmark.url} />
                    </span>
                    <span className="min-w-0 truncate">
                      {bookmarkName(bookmark)}
                    </span>
                  </button>
                </PageTooltip>
              </BookmarkContextMenu>
            );
          }),
        )}
      </div>
      {naming?.kind === "folder" && (
        <FolderEditor
          after={naming.after}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
      {naming?.kind === "rename" && (
        <RenameFolderDialog
          folder={naming.folder}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
    </>
  );
}

/** Indents a row under the folder it is in. */
const indent = (depth: number) => ({ paddingLeft: 8 + depth * 16 });

/** A folder's mark, open while its items show under it. */
function BookmarkFolderIcon({ isOpen }: { isOpen: boolean }) {
  const Icon = isOpen ? FolderOpenIcon : FolderIcon;
  return <Icon className="size-4 shrink-0 text-foreground/70" />;
}

function Count({ count }: { count: number }) {
  return (
    <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
  );
}

/** Where something held would land beside a row: above it or below it. */
function DropLine({ at }: { at: "after" | "before" | undefined }) {
  if (at === undefined) {
    return null;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary",
        at === "before" ? "-top-px" : "-bottom-px",
      )}
      data-slot="bookmark-drop-line"
    />
  );
}
