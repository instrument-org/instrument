import { useIsLongWait } from "@/client/components/ui/delayed";
import { shownName } from "@instrument-org/shared";
import { PAGE_SIDEBAR_CLASS } from "@/client/components/page-sidebar";
import {
  computerColumnWidthAtom,
  computerHiddenFilesAtom,
  computerListColumnsAtom,
  computerListColumnWidthsAtom,
  computerOpenFoldersAtom,
  computerViewAtom,
  type FileTab,
  finderPlacesWidthAtom,
} from "@/client/atoms/window";
import { FileSystem } from "@/client/components/extend/file-system";
import { pathParent } from "@/client/components/extend/file-system-paths";
import type {
  FileSystemHandle,
  FileSystemItem,
  FileSystemView,
} from "@/client/components/extend/file-system-types";
import {
  type RailBounds,
  StudioSidebarRail,
} from "@/client/components/studio-sidebar-rail";
import { useTheme } from "@/client/components/theme-provider";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { Spinner } from "@/client/components/ui/spinner";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { useRecentFiles } from "@/client/hooks/use-recent-files";
import { keptPathsAtom } from "@/client/bookmarks/store";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { cn, osConventions } from "@/client/lib/utils";
import { useWorkspaceFolder } from "@/client/lib/output-folder";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { COMPUTER_ROOT, RECENTS_ROOT } from "@/shared/computer-href";
import { NO_FAVORITE_CHANGES, favoritePlaces } from "@/shared/favorite-places";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import {
  keepPreviousData,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import ms from "ms";
import { noop } from "radashi";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "@/client/lib/toast";
import { drivePage } from "@/client/lib/browser-pool";
import { skipPlayerIn } from "@/client/lib/media-players";

import { FOLLOWS_SLIDE, heldThroughSlides } from "@/client/lib/page-width-hold";
import { DROP_LOOK } from "./drag/tone";
import { useTabStanding } from "./group-tab";
import { type GoFiles } from "./use-files-step";
import { ComputerOverview } from "./computer-overview";
import { cutRowsStyle, infoItemOf } from "./computer-page-rows";
import { macosAsksFirst, prefixesOf } from "./computer-folder-paths";
import { type FileInfoItem, TITLED_NAME } from "./file-info";
import { readFileTitles } from "./file-tab-titles";
import { renderFileStage } from "./file-stage";
import { type LookTarget } from "./look-at";
import {
  FilesPreviewBody,
  previewBounds,
  previewWidthAtomOf,
} from "./files-preview";
import { isInside, joinHostPath } from "@/shared/window/host-path";
import { ICloudAccessBanner } from "./icloud-access-banner";
import { FinderPlaces, placeMenuOf } from "./finder-places";
import { FolderMenu, FolderOverflowMenu, SORT_BY } from "./folder-menu";
import { NotPermitted } from "./not-permitted";
import { useListedItems } from "./use-listed-items";
import { hostPathOfItem, refusalLine, useKeptInPlace } from "./finder-actions";
import { useFinderFileActions } from "./use-finder-file-actions";
import { useFolderDrop } from "./use-folder-drop";
import { useFolderListings } from "./use-folder-listings";
import { useFolderLook } from "./use-folder-look";
import { useFolderMenus } from "./use-folder-menus";
import { useFolderPaste } from "./use-folder-paste";
import { useFolderPreview } from "./use-folder-preview";
import { useFolderSearch } from "./use-folder-search";
import { useOpenItems } from "./use-open-items";
import { useCloudDownloadRings } from "./use-cloud-download-rings";
import { isExtractingItem, useZipExtractions } from "./use-zip-extractions";
import { RowSlotsContext } from "./row-slots";
import { usePlacesSidebar } from "./use-places-sidebar";
import { useRootNotFound } from "./use-root-not-found";
import {
  type FolderOnScreen,
  useTellFolder,
  useTellInfo,
} from "./use-tell-folder";

const OPEN_FOLDERS_KEPT = 500;

/**
 * How narrow and how wide the Finder's sidebar can be dragged, in CSS px,
 * where it opens and goes back to on a double-click at its edge, and how far
 * under its minimum a drag puts it away.
 */
const PLACES_BOUNDS: RailBounds = {
  collapse: 110,
  // As wide as Settings' and History's sidebars.
  initial: 240,
  max: 360,
  min: 140,
};

/** How often the recent files and the disks are read again, and how long a listing read ahead stays fresh. */
const REFRESH_MS = ms("4 seconds");

/**
 * This Mac, browsed the way the Finder browses it: a sidebar of the places a
 * person keeps things and every volume, and the folder the browser is rooted
 * in, opened as the app's own user so every folder opens. A folder is shown
 * by showing its contents, the way the Finder's columns do, and nothing
 * beside it; a text file reads in the last column. Where the folder is, and
 * the way back up out of it, is the row above every tab rather than a bar of
 * its own under the columns: the same path twice is one of them wrong.
 *
 * The file browser holds a flat manifest and asks for a folder's children the
 * first time it is opened. Every folder on screen follows its changes
 * (`computerFolderOptions`), so what a task writes shows up as it is
 * written.
 *
 * A tab of its own is where this belongs, and a box on a page is where it also
 * fits: the page that puts it in a box holds the folder it is looking at
 * itself, so walking the folders leaves the tab where it is.
 */
export function ComputerPage({
  arrivals,
  go,
  onFolderChange,
  onOpenFile,
  onInfoSelection,
  onInfoShow,
  onQuickLook,
  onQuickLookFollow,
  path,
  query,
  quickLookOpen = false,
  refreshInterval = REFRESH_MS,
  root,
  select,
  toolsInRow = false,
  view,
}: {
  /** How many times the tab's address has moved on its own (`useFilesStep`). */
  arrivals: number;
  /** Moves the tab: every change to where it stands goes through here. */
  go: GoFiles;
  /** Told the folder on screen whenever it changes; null when nothing on screen is a folder. */
  onFolderChange?: (folder: FolderOnScreen | null) => void;
  /** A file the user opened, when a granted folder covers it. */
  onOpenFile: (file: FileTab) => void;
  /** What is selected, for the info card to follow. */
  onInfoSelection?: (items: FileInfoItem[]) => void;
  /** The info card up over what a menu was opened on. */
  onInfoShow?: (items: FileInfoItem[]) => void;
  /** The selected file, on Space. Left out, Space is not watched for at all. */
  onQuickLook?: (target: LookTarget, from?: () => Element | null) => void;
  /** The file the selection moved to while Quick Look is up, for it to show. */
  onQuickLookFollow?: (target: LookTarget, from?: () => Element | null) => void;
  path: string;
  /** What the folder is searched for: this step's search. */
  query?: string;
  /** Whether Quick Look is up: the arrows then move the selection under it. */
  quickLookOpen?: boolean;
  /**
   * How often the recent files and the disks are read again; false to read
   * them once. The folders on screen follow their changes instead.
   */
  refreshInterval?: false | number;
  root: string;
  /** What is selected in this step, as a path under the root: a file shown in its folder. */
  select?: string;
  /** Whether the folder's controls go in the tab's row, in a tab of the window's own, rather than a header of their own. */
  toolsInRow?: boolean;
  /** The layout this step of the tab's history shows the folder in. */
  view: FileSystemView;
}) {
  const { menu: rowMenu, tail: rowTail } = useContext(RowSlotsContext);
  const keptPaths = useAtomValue(keptPathsAtom);
  const [rowTools, setRowTools] = useState<HTMLElement | null>(null);
  const { resolvedTheme } = useTheme();
  const queryClient = useQueryClient();
  // Held above the browser, which is rebuilt on every opening, so the column
  // width and the dotfiles answer survive walking into the next folder. The
  // layout and order are kept per folder, below; this is the layout a folder
  // of no layout of its own opens in when arrived at directly.
  const setDefaultView = useSetAtom(computerViewAtom);
  const [openFolderPaths, setOpenFolderPaths] = useAtom(
    computerOpenFoldersAtom,
  );
  const [columnWidth, setColumnWidth] = useAtom(computerColumnWidthAtom);
  const [listColumns, setListColumns] = useAtom(computerListColumnsAtom);
  const [listColumnWidths, setListColumnWidths] = useAtom(
    computerListColumnWidthsAtom,
  );
  const [showHiddenFiles, setShowHiddenFiles] = useAtom(
    computerHiddenFilesAtom,
  );
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const workspaceFolder = useWorkspaceFolder();
  const keptInPlace = useKeptInPlace();
  // The recents stand where a root folder stands, and are listed the way a
  // folder is, so everything the browser does to a folder it does to them.
  const isRecents = root === RECENTS_ROOT;
  // The disks stand where a root folder stands too, and are no folder.
  const isComputer = root === COMPUTER_ROOT;
  const isFolderless = isRecents || isComputer;
  const recents = useRecentFiles({
    enabled: isRecents,
    refetchInterval: refreshInterval,
  });
  const homePath = window.api.homeDir;
  const preferences = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const favoriteChanges =
    preferences.data?.favoriteChanges ?? NO_FAVORITE_CHANGES;
  const sidebarChangeFailed = () => {
    toast.error("Couldn’t change the sidebar");
  };
  // The Instrument folder stands with Recents, as the app's own, and the rest
  // of the defaults under Favorites with whatever the person added.
  const instrumentPlace = places.data?.favorites.find(
    (place) => place.kind === "output",
  );
  const instrumentPath = instrumentPlace?.path;
  const favorites = favoritePlaces(
    (places.data?.favorites ?? []).filter((place) => place !== instrumentPlace),
    favoriteChanges,
    (place) => ({
      kind: "folder" as const,
      name: shownName(place),
      path: place,
    }),
  );
  // `~` names the home folder, which the workspace expands for a folder it is
  // being asked to read. Nothing else does: a path this hands to an action
  // reaches the filesystem as it is, so those pass the expanded root instead.
  // The browser's own prefixes are written with slashes whatever computer this
  // is, so the names are taken out of one and spelled the way the root is.
  const hostPathOf = (prefix: string, base = root) =>
    joinHostPath(base, prefix);
  const { listings, loaded, pendingFolders, prefixes, refusalOf, setLoaded } =
    useFolderListings({
      go,
      homePath,
      hostPathOf,
      isFolderless,
      isRecents,
      path,
      recents,
      root,
    });
  // The folder the browser lists from, as it last said, with the root it said
  // it under: the step's folder, or in the columns the first of them.
  const [listedFrom, setListedFrom] = useState({ path, root });
  const current = listedFrom.root === root ? listedFrom.path : path;
  // The path rather than the item: the items are rebuilt on every re-read,
  // and a selection held as one of them would change with each. The step
  // holds it, so back to a folder finds selected what was left selected.
  const selectedPath = select ?? null;
  const setSelectedPath = (next: null | string) => {
    go({ path: next, type: "select" });
  };
  // Everything selected, when a ⌘- or Shift-click made it several. It stands
  // while it holds `selectedPath`, the one the keyboard is on: the page moving
  // the selection itself, onto a thing just made or renamed, moves it to one.
  const [selectedPaths, setSelectedPaths] = useState<readonly string[]>([]);
  // The same paths in the order their rows are listed.
  const [selectedRows, setSelectedRows] = useState<readonly string[]>([]);
  const allSelectedPaths =
    selectedPath === null
      ? []
      : selectedPaths.includes(selectedPath)
        ? selectedPaths
        : [selectedPath];

  // The browser itself, asked to type over a name where it sits.
  const fileSystemRef = useRef<FileSystemHandle>(null);

  const recentEntries = recents.files;
  // What was moved to the Trash and has no answer yet, by host path.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const { items, recentKeys } = useListedItems({
    instrumentPath,
    isRecents,
    leaving,
    listings,
    prefixes,
    recentEntries,
    resolvedTheme,
    showHiddenFiles,
    workspaceFolder,
  });
  const {
    askFolder,
    folderSearch,
    isSearching,
    openPrivacySettings,
    searchItems,
    searchMatches,
    searchPlaces,
    setSearchKinds,
    setWalkRound,
    spotlight,
    spotlightAsked,
    walkedFrom,
  } = useFolderSearch({
    current,
    homePath,
    hostPathOf,
    isFolderless,
    places,
    query,
    resolvedTheme,
  });
  // Listed as files and opened as one, but folders inside, which the menu's
  // Show Package Contents goes into.
  const packagePaths = new Set([
    ...listings.flatMap(({ data }) =>
      (data?.entries ?? []).flatMap((entry) =>
        entry.package ? [entry.path] : [],
      ),
    ),
    ...searchMatches.flatMap((entry) => (entry.package ? [entry.path] : [])),
  ]);
  // A search's matches from beyond what is listed are found by path too, so
  // what is done to the selection reaches them.
  const itemsByPath = new Map(
    [...searchItems, ...items].map((item) => [item.path, item]),
  );
  // The folders the list shows opened in place: every one listed here that
  // was left open anywhere. The recents open nothing.
  const openFolderSet = new Set(openFolderPaths);
  const openFolders = new Set(
    items.flatMap((item) =>
      item.kind === "folder" && openFolderSet.has(hostPathOfItem(item))
        ? [item.path]
        : [],
    ),
  );
  const changeOpenFolder = (folderPath: string, open: boolean) => {
    const hostPath = hostPathOfItem(itemsByPath.get(folderPath));
    if (!hostPath) {
      return;
    }
    // Newest last, so the oldest are the ones let go of past the cap.
    setOpenFolderPaths((previous) =>
      [
        ...previous.filter((kept) => kept !== hostPath),
        ...(open ? [hostPath] : []),
      ].slice(-OPEN_FOLDERS_KEPT),
    );
  };
  const selectedItem =
    selectedPath === null ? undefined : itemsByPath.get(selectedPath);
  const selectedItems = allSelectedPaths.flatMap((selected) => {
    const item = itemsByPath.get(selected);
    return item ? [item] : [];
  });
  // What the preview and the info card say of the selection: several are
  // stacked with the first listed in front.
  const infoItems = (
    selectedItems.length > 1
      ? selectedRows.flatMap((selected) => itemsByPath.get(selected) ?? [])
      : selectedItems
  ).flatMap(infoItemOf);
  // The recent file the selection is on, which is what stands for a folder on
  // a list of files from all over: it is the only place there is to be.
  const selectedRecent =
    isRecents && selectedPath !== null
      ? recentEntries[recentKeys.indexOf(selectedPath)]
      : undefined;

  // The listings follow their folders, but a folder the user just changed
  // should not wait for its change to be heard.
  const reread = () => {
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.computer.list.key(),
    });
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.computer.describe.key(),
    });
  };

  const browserRef = useRef<HTMLDivElement>(null);
  // Where the keyboard goes when an action is over and the row it acted on is
  // being rebuilt: the browser itself, which the arrows walk the folder from.
  const focusBrowser = () => {
    browserRef.current
      ?.querySelector<HTMLElement>('[data-slot="file-system"]')
      ?.focus({ preventScroll: true });
  };
  // The keyboard crossing from the places into what the place opened, on the
  // arrow that points that way. The row the listing's single tab stop names
  // takes it and is handed the press, so the same arrow both arrives and
  // moves, the way it does inside the listing. Until the listing has been
  // read there is no row to hand it to, and the browser itself takes it: the
  // next arrow reaches the first row through it.
  const enterListing = () => {
    const row = browserRef.current?.querySelector<HTMLElement>(
      '[role="option"][tabindex="0"]',
    );
    if (!row) {
      focusBrowser();
      return;
    }
    row.focus({ preventScroll: true });
    row.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "ArrowRight",
      }),
    );
  };

  // The folder on screen: the step's own. In the columns a selected folder
  // shows its contents in the next column, so selecting one there is
  // standing in it, and the step moves with it (`nextStep`). Every other
  // layout shows the step's folder whatever is selected in it.
  const onScreen = path;

  const listingOf = (prefix: string) =>
    listings[prefixes.indexOf(prefix)]?.data;
  // Whether the listings held are the root's: a new root takes its own in
  // the render it arrives in, and nothing is read against the old ones.
  const settled = loaded.root === root;
  // The recents are rooted nowhere, so no place in the list is the one open.
  // A root under `~` is the same folder spelled out below the home folder.
  const rootHostPath = isFolderless
    ? undefined
    : root === "~"
      ? homePath
      : root.startsWith("~/")
        ? homePath && joinHostPath(homePath, root.slice(2))
        : root;
  const currentListing = listingOf(onScreen);
  // The folder standing on screen, by its path: the listing's own once it has
  // arrived, the root the sidebar resolved until then. The recents are a list
  // rather than a folder, and have none.
  const folderOnScreenPath = isFolderless
    ? undefined
    : (currentListing?.path ?? hostPathOf(onScreen, rootHostPath ?? root));
  // The room on the disk of the folder the status bar counts, which in the
  // columns is the one the selection is in. Asked with the folder's listing
  // rather than after it, so the two are said together, and read again
  // whenever that listing changes, since what changed it took or gave back
  // space.
  const countedFolder =
    view === "columns" && selectedPath !== null
      ? pathParent(selectedPath)
      : onScreen;
  const countedListing = listingOf(countedFolder);
  const freeSpace = useQuery(
    rpcClient.workspace.computer.freeSpace.queryOptions({
      input: isFolderless
        ? skipToken
        : { path: hostPathOf(countedFolder, rootHostPath ?? root) },
    }),
  );
  const { refetch: readFreeSpace } = freeSpace;
  useEffect(() => {
    if (countedListing !== undefined) {
      void readFreeSpace({ cancelRefetch: false });
    }
  }, [countedListing, readFreeSpace]);

  // The screen's own frame, which says whether a key was pressed in the folder.
  const frameRef = useRef<HTMLDivElement | null>(null);
  const {
    copyFiles,
    copyInto,
    copyPaths,
    cutFiles,
    duplicate,
    moveInto,
    newFolderIn,
    placing,
    rename,
    trash,
  } = useFinderFileActions({
    current,
    fileSystemRef,
    focusBrowser,
    frameRef,
    go,
    isRecents,
    isSearching,
    items,
    keptInPlace,
    onScreen,
    reread,
    rootHostPath,
    selectedPath,
    setLeaving,
    setSelectedPath,
    view,
  });
  const rootNotFound = useRootNotFound({
    go,
    hostPathOf,
    listings,
    root,
    rootHostPath,
    settled,
  });

  // The List leads each page with the title it gives itself, read for the
  // files listed while it is the layout, and again for a file once it is
  // written.
  const titledFiles =
    view === "list"
      ? items.filter(
          (item) =>
            item.kind === "file" && TITLED_NAME.test(hostPathOfItem(item)),
        )
      : [];
  const titles = useQuery({
    enabled: titledFiles.length > 0,
    placeholderData: keepPreviousData,
    queryFn: () => readFileTitles(titledFiles.map(hostPathOfItem)),
    queryKey: [
      "computer-titles",
      titledFiles.map(
        (item) =>
          `${hostPathOfItem(item)}\0${item.kind === "file" ? (item.updatedAt ?? "") : ""}`,
      ),
    ],
    staleTime: Number.POSITIVE_INFINITY,
  });
  const unreadTitles = new Set(
    titles.isError
      ? []
      : titledFiles.filter(
          (item) => titles.data?.[hostPathOfItem(item)] === undefined,
        ),
  );
  const isLongTitleWait = useIsLongWait(unreadTitles.size > 0);
  const titledItems = items.map((item) => {
    if (item.kind !== "file" || view !== "list") return item;
    const title = titles.data?.[hostPathOfItem(item)];
    if (title) return { ...item, title };
    return unreadTitles.has(item) && !isLongTitleWait
      ? { ...item, isTitleUnread: true }
      : item;
  });
  const ringedItems = useCloudDownloadRings(titledItems);
  const { groupBy, keepLook, shown, sortBy } = useFolderLook({
    current,
    homePath,
    isRecents,
    root,
    settled,
    view,
  });

  // A search in the columns lists its results in a table instead.
  const areColumnsDrawn = view === "columns" && !query;
  // A folder's listing and its disk's free space read before it is opened,
  // unless reading it would have macOS ask the person first.
  const readAhead = (prefix: string) => {
    if (isRecents || macosAsksFirst(hostPathOf(prefix))) {
      return;
    }
    void queryClient.prefetchQuery(
      computerFolderOptions(
        { id: WINDOW_ID, path: hostPathOf(prefix) },
        { staleMs: REFRESH_MS },
      ),
    );
    void queryClient.prefetchQuery(
      rpcClient.workspace.computer.freeSpace.queryOptions({
        input: { path: hostPathOf(prefix, rootHostPath ?? root) },
      }),
    );
  };
  const isDropOpen = !isRecents && settled;
  const dropHostPathOf = (prefix: string) =>
    hostPathOf(prefix, rootHostPath ?? root);
  const { dropHandlers, dropInto } = useFolderDrop({
    browserRef,
    copyInto,
    current,
    dropHostPathOf,
    go,
    hostPathOf,
    isDropOpen,
    itemsByPath,
    moveInto,
    path,
    readAhead,
    refusalOf,
    root,
    rootHostPath,
  });
  const {
    cutPaths,
    isAnythingCut,
    moveClipboardInto,
    pasteDestination,
    pasteTarget,
  } = useFolderPaste({ browserRef, current, dropHandlers, isDropOpen });

  // The arrows work the moment a folder is on screen: the first row takes
  // the keyboard on each opening, or the browser where there is no row, unless
  // the user is typing somewhere.
  const hasRows = items.length > 0;
  // Only the Finder in the window's tab that is up: every tab stays mounted,
  // and one behind another is not where the keyboard is. In a tab group, only
  // on the side with the keyboard.
  const isActiveTab = useIsActiveTab();
  const { hasKeyboard } = useTabStanding();
  // An opening is the address moving on its own, or a new root.
  const opening = `${root}#${arrivals}`;
  useEffect(() => {
    if (
      !isActiveTab ||
      !hasKeyboard ||
      isTypingTarget(document.activeElement)
    ) {
      return;
    }
    // A folder with no rows yet, or none at all, still takes a paste.
    if (!hasRows) {
      focusBrowser();
      return;
    }
    const row = browserRef.current?.querySelector<HTMLElement>(
      '[role="option"][tabindex="0"]',
    );
    row?.focus({ preventScroll: true });
    // Once per opening, when its rows are first there, or when its tab or
    // its side comes up.
  }, [opening, hasRows, isActiveTab, hasKeyboard]);

  useTellFolder({
    currentListing,
    homePath,
    hostPathOf,
    isRecents,
    onFolderChange,
    onScreen,
    refusalOf,
    root,
    rootHostPath,
    selectedItems,
    selectedRecent,
  });
  const zipExtractions = useZipExtractions({
    focusBrowser,
    items,
    onOpenFile,
    reread,
    selectedPath,
    setSelectedPath,
  });
  const {
    handOff,
    isApp,
    openFile,
    openInTabs,
    openInWindow,
    openSeveral,
    opensOutside,
  } = useOpenItems({
    extractZip: (file) => {
      void zipExtractions.extract(file);
    },
    onOpenFile,
    packagePaths,
  });
  const {
    folderWidth,
    hasPreviewSpace,
    preview,
    previewBody,
    previewPage,
    setBrowserBox,
    setPreviewBody,
  } = useFolderPreview({
    browserRef,
    fileSystemRef,
    infoItems,
    isRecents,
    onOpenFile,
    onQuickLook,
    onQuickLookFollow,
    quickLookOpen,
    selectedItem,
    view,
  });
  useTellInfo({ infoItems, onInfoSelection });
  const {
    isNarrow,
    isPlacesOpen,
    isPlacesShown,
    leaveRoot,
    placeActions,
    rootTo,
    setFrame,
    setPlacesOpen,
    setPlacesShown,
    sidebar,
  } = usePlacesSidebar({
    copyInto,
    dropHostPathOf,
    go,
    homePath,
    isRecents,
    moveInto,
    onScreen,
    places,
    rootHostPath,
    sidebarChangeFailed,
  });
  const {
    afterMenuClosed,
    isMenuOpen,
    menuActionsFor,
    menuItem,
    setIsMenuOpen,
    setMenuItem,
  } = useFolderMenus({
    allSelectedPaths,
    browserRef,
    copyFiles,
    copyPaths,
    current,
    cutFiles,
    dropHandlers,
    duplicate,
    favorites,
    fileSystemRef,
    focusBrowser,
    folderOnScreenPath,
    hasPreviewSpace,
    infoItems,
    isApp,
    keptInPlace,
    moveClipboardInto,
    newFolderIn,
    onInfoShow,
    onQuickLook,
    onScreen,
    openFile,
    openInTabs,
    openInWindow,
    openSeveral,
    opensOutside,
    packagePaths,
    pasteTarget,
    rootTo,
    selectedItems,
    sidebarChangeFailed,
    trash,
  });

  // Both reads, so Favorites comes with the person's changes to it applied.
  if (!places.data || preferences.isPending) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-5" />
      </div>
    );
  }

  const placeMenu = (place: string, { isFavorite = false } = {}) =>
    placeMenuOf(place, { actions: placeActions, isFavorite });
  const rootName = isRecents
    ? "Recents"
    : isComputer
      ? osConventions().computer
      : root === "~"
        ? shownName(homePath)
        : (places.data.volumes.find((volume) => volume.path === root)?.name ??
          (root === "/" ? "Root" : shownName(root)));
  // The folder on screen, which is the only row the sidebar marks: a place
  // walked down out of is no longer where the user is, so nothing is marked
  // until a folder is one of the places itself.
  const folderHostPath = isFolderless
    ? undefined
    : (currentListing?.path ?? hostPathOf(onScreen, rootHostPath ?? root));
  const onPlacesKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    enterListing();
  };
  const placeLists = (
    <FinderPlaces
      actions={placeActions}
      defaults={places.data.favorites}
      folderHostPath={folderHostPath}
      homePath={homePath}
      instrumentPlace={instrumentPlace}
      isComputer={isComputer}
      isRecents={isRecents}
      favoriteChanges={favoriteChanges}
      volumes={places.data.volumes}
    />
  );
  const frameElementRef = (element: HTMLDivElement | null) => {
    frameRef.current = element;
    setFrame(element);
  };
  const browserBoxRef = (node: HTMLDivElement | null) => {
    browserRef.current = node;
    setBrowserBox(node);
  };
  return (
    // A container, so the places give the folder their room when the tab is
    // narrow: below it they stand over the folder, behind a toggle at the
    // head of the tab's row.
    <div
      // No line under the tab's bar: Files' bar draws its own.
      className="@container/finder relative flex h-full min-h-0"
      ref={frameElementRef}
      // The places and the names beside them are read from the left, so all
      // of it stays by the edge a slide of the sidebar moves.
      {...{ [FOLLOWS_SLIDE]: "start" }}
    >
      {/* In a tab the folder's controls go at the end of the tab's row,
          after the path, its star and its ⋯. */}
      {rowTail && toolsInRow
        ? createPortal(
            <div className="flex min-w-0 items-center" ref={setRowTools} />,
            rowTail,
          )
        : null}
      {/* Beside the folder the way the window's own rail is: its edge
          drags, an over-drag puts it away, and it slides at its width. In a
          narrow tab it slides over the folder instead, and a press outside
          it puts it away. */}
      <StudioSidebarRail
        bounds={PLACES_BOUNDS}
        handleOn="border"
        isOpen={isNarrow ? isPlacesOpen : isPlacesShown}
        isOverlay={isNarrow}
        label="Resize the sidebar"
        onCollapse={() => {
          if (isNarrow) {
            setPlacesOpen(false);
          } else {
            setPlacesShown(false);
          }
        }}
        // Over the folder it needs a fill of its own, which the sidebar's
        // see-through shade is not.
        panelClassName={
          isNarrow ? "bg-background" : cn("bg-background", PAGE_SIDEBAR_CLASS)
        }
        widthAtom={finderPlacesWidthAtom}
      >
        <nav
          className="window-controls flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto scroll-fade-y px-2 py-2 text-sm"
          onKeyDown={onPlacesKeyDown}
        >
          {placeLists}
        </nav>
      </StudioSidebarRail>
      {/* The folder beside its places, held at one width through their
          slide (`heldThroughSlides`). */}
      <div className="flex min-w-0 flex-1">
        <div className="flex w-full min-w-0 shrink-0" ref={heldThroughSlides}>
          {isComputer ? (
            <ComputerOverview
              {...(rowTail
                ? {}
                : {
                    header: (
                      <div className="flex h-12 shrink-0 items-center gap-0.5 border-b bg-muted/40 px-2">
                        <span className="ml-1.5 truncate text-sm font-semibold">
                          {rootName}
                        </span>
                      </div>
                    ),
                  })}
              clouds={places.data.volumes.filter(
                (volume) => volume.kind === "cloud",
              )}
              // The system's own folders as it lists them, not the sidebar as
              // the person has added it.
              folders={places.data.favorites.filter(
                (place) => place.kind === "home" || place.kind === "folder",
              )}
              home={homePath}
              menu={(place) => placeMenu(place)}
              onOpen={(place) => {
                rootTo(place === homePath ? "~" : place);
              }}
              onOpenIn={placeActions.openPlace}
              refreshInterval={refreshInterval}
            />
          ) : (
            <div
              className="flex min-w-0 flex-1 flex-col"
              {...{ [FOLLOWS_SLIDE]: "start" }}
            >
              <ContextMenu onOpenChange={setIsMenuOpen}>
                <ContextMenuTrigger asChild>
                  <div
                    className="relative min-h-0 flex-1"
                    // Files let go here go into the folder, not into tabs
                    // (`useSidePagesTarget`).
                    {...(isDropOpen
                      ? { "data-file-drop-region": "", "data-folder-drop": "" }
                      : {})}
                    // A middle click on a row opens it in a tab of its own, waiting
                    // behind, as a browser's does: a double-click is what opens
                    // one here, since a single click selects.
                    onAuxClick={(event) => {
                      if (
                        event.button !== 1 ||
                        !(event.target instanceof Element)
                      ) {
                        return;
                      }
                      const itemPath = event.target
                        .closest("[data-file-system-item]")
                        ?.getAttribute("data-file-system-item");
                      const item = items.find(
                        (entry) => entry.path === itemPath,
                      );
                      if (item) {
                        event.preventDefault();
                        openInTabs([item], { behind: true });
                      }
                    }}
                    // The middle button's own answer is to scroll; here it opens.
                    onMouseDown={(event) => {
                      if (event.button === 1) {
                        event.preventDefault();
                      }
                    }}
                    ref={browserBoxRef}
                  >
                    {dropInto?.folder === current && !areColumnsDrawn ? (
                      <div
                        className={cn(
                          "pointer-events-none absolute inset-1 z-10 rounded-lg",
                          DROP_LOOK.open,
                        )}
                      />
                    ) : null}
                    {isAnythingCut ? (
                      // Faded where each view draws its rows, whichever that is.
                      <style>
                        {cutRowsStyle(
                          items.filter((item) =>
                            cutPaths.includes(hostPathOfItem(item)),
                          ),
                        )}
                      </style>
                    ) : null}
                    <FileSystem
                      // Not cut to its box: a slide widening the page moves
                      // the preview at its end past it.
                      className="h-full overflow-visible rounded-none border-0"
                      keyboardHome
                      columnWidth={columnWidth}
                      contextMenuPath={
                        dropInto !== null &&
                        (areColumnsDrawn
                          ? dropInto.isOnItsRow
                          : dropInto.folder !== current)
                          ? dropInto.folder
                          : isMenuOpen
                            ? (menuItem?.path ?? null)
                            : null
                      }
                      dropColumnPath={
                        dropInto !== null &&
                        areColumnsDrawn &&
                        !dropInto.isOnItsRow
                          ? dropInto.folder
                          : null
                      }
                      {...(currentListing?.truncated
                        ? {
                            partialFolder: {
                              action: {
                                label: `Open in ${osConventions().fileManager}`,
                                onPress: () => {
                                  handOff.mutate({
                                    filepath: currentListing.path,
                                  });
                                },
                              },
                              total: currentListing.total,
                            },
                          }
                        : {})}
                      // Every row here is a thing on this computer, and drags out of
                      // the window as one: to the desktop, a Finder window, another
                      // app. What lands there is the OS's copy; nothing here moves.
                      emptyState={
                        isRecents
                          ? {
                              description:
                                "Files you open in Instrument show up here, so you can get back to them quickly.",
                              title: "No recent files yet",
                            }
                          : undefined
                      }
                      {...(!isFolderless && freeSpace.isPending
                        ? { freeSpace: null }
                        : typeof freeSpace.data === "number"
                          ? { freeSpace: freeSpace.data }
                          : {})}
                      getHostPath={(item) => hostPathOfItem(item) || undefined}
                      {...(keptPaths.size === 0
                        ? {}
                        : {
                            isBookmarked: (item: FileSystemItem) =>
                              keptPaths.has(hostPathOfItem(item)),
                          })}
                      download={(item) => {
                        const hostPath = hostPathOfItem(item);
                        if (hostPath) {
                          void safe(
                            // Asked for by name, so past the size downloaded
                            // unasked too.
                            rpcClient.files.downloadFromCloud.call({
                              opened: true,
                              path: hostPath,
                            }),
                          );
                        }
                      }}
                      items={
                        zipExtractions.extractingRows.length === 0
                          ? ringedItems
                          : [...ringedItems, ...zipExtractions.extractingRows]
                      }
                      // A new root is a new browser; a step under the same root
                      // is handed to the one on screen.
                      key={root}
                      listColumns={listColumns}
                      listColumnWidths={listColumnWidths}
                      loadChildren={async ({ path: prefix }) => {
                        // The recents are one flat list of files; nothing on it opens.
                        if (isRecents) {
                          return { items: [] };
                        }
                        setLoaded((previous) =>
                          previous.root === root &&
                          previous.prefixes.includes(prefix)
                            ? previous
                            : {
                                prefixes:
                                  previous.root === root
                                    ? [...previous.prefixes, prefix]
                                    : [...prefixesOf(path), prefix],
                                root,
                              },
                        );
                        // A listing read ahead on hover, and still fresh, shows
                        // at once; the folder's own reader then follows it.
                        await queryClient.fetchQuery(
                          computerFolderOptions(
                            { id: WINDOW_ID, path: hostPathOf(prefix) },
                            { staleMs: REFRESH_MS },
                          ),
                        );
                        // The entries arrive through `items`, kept current above,
                        // so the browser is handed none of its own to hold.
                        return { items: [] };
                      }}
                      // The selection walks the folder under Quick Look, which holds
                      // the keyboard itself: a row taking it back would be taking it
                      // out of the panel the user is looking at.
                      moveFocusWithSelection={!quickLookOpen}
                      onColumnWidthChange={setColumnWidth}
                      onFileOpen={(file) => {
                        if (isExtractingItem(file)) {
                          return;
                        }
                        openFile(file);
                      }}
                      onOpenSeveral={(several) => {
                        openSeveral(several);
                      }}
                      onItemContextMenu={(item) => {
                        setMenuItem(item ?? undefined);
                      }}
                      onListColumnsChange={setListColumns}
                      onListColumnWidthsChange={setListColumnWidths}
                      path={path}
                      onPathChange={(listed) => {
                        setListedFrom((previous) =>
                          previous.path === listed && previous.root === root
                            ? previous
                            : { path: listed, root },
                        );
                      }}
                      onWalk={(to, selected) => {
                        setSelectedPaths([]);
                        go({
                          path: to,
                          select: selected ?? undefined,
                          type: "walk",
                        });
                      }}
                      onOpenFolderChange={
                        isRecents ? undefined : changeOpenFolder
                      }
                      onRenameCommit={rename}
                      canRenameItem={(item) => keptInPlace(item) === undefined}
                      search={query ?? ""}
                      {...(folderSearch.data
                        ? {
                            searchResults: {
                              items: searchItems,
                              places: searchPlaces,
                              // A folder Spotlight found something in is one the
                              // system already lets the app read.
                              asks: folderSearch.data.asks
                                .filter(
                                  (ask) =>
                                    !(spotlight.data ?? []).some((entry) =>
                                      entry.path.startsWith(`${ask.path}/`),
                                    ),
                                )
                                .map((ask) => ({
                                  hostPath: ask.path,
                                  name: ask.name,
                                  path: `${current}${ask.path
                                    .slice(
                                      walkedFrom.replace(/[\\/]+$/, "").length +
                                        1,
                                    )
                                    .replaceAll("\\", "/")}/`,
                                  ...(ask.refused ? { refused: true } : {}),
                                  ...(ask.searchIn ? { searchIn: true } : {}),
                                })),
                            },
                          }
                        : {})}
                      searchResultsPending={
                        isSearching &&
                        !isFolderless &&
                        (folderSearch.isPending ||
                          (spotlightAsked && spotlight.isFetching))
                      }
                      onSearchKindsChange={setSearchKinds}
                      onAllowFolder={async (folder) => {
                        const answer = await askFolder.mutateAsync({
                          path: folder,
                        });
                        // Let in, the folder is walked: the search starts over.
                        if (answer === "allowed") {
                          setWalkRound((round) => round + 1);
                        }
                        await Promise.all([
                          queryClient.invalidateQueries({
                            queryKey: rpcClient.files.searchFolder.key(),
                          }),
                          queryClient.invalidateQueries({
                            queryKey: rpcClient.files.spotlightMatches.key(),
                          }),
                        ]);
                      }}
                      onOpenPrivacySettings={() => {
                        openPrivacySettings.mutate({ pane: "FilesAndFolders" });
                      }}
                      onSearchInFolder={(folder) => {
                        setSelectedPaths([]);
                        go({ path: folder, query: query ?? "", type: "walk" });
                      }}
                      onSearchChange={(next) => {
                        go({ query: next, type: "search" });
                      }}
                      onSelectionChange={(item, all) => {
                        const paths = all.map((each) => each.path);
                        setSelectedPaths(paths);
                        setSelectedRows(
                          fileSystemRef.current?.inRowOrder(paths) ?? paths,
                        );
                        go({
                          path: item?.path ?? null,
                          several: all.length > 1,
                          type: "select",
                        });
                      }}
                      onGroupChange={groupBy}
                      onShowHiddenFilesChange={setShowHiddenFiles}
                      onSortChange={sortBy}
                      onLeaveRoot={isRecents ? undefined : leaveRoot}
                      {...(previewPage === undefined
                        ? hasPreviewSpace
                          ? {
                              // ← and → on the file skip the video or sound
                              // the preview plays, as the player's own do.
                              onArrowBesideFile: (
                                direction: "left" | "right",
                              ) => skipPlayerIn(previewBody, direction),
                            }
                          : {}
                        : {
                            // ← and → on the file go to its page as its own
                            // keys: a wireframe walks its frames.
                            onArrowBesideFile: (
                              direction: "left" | "right",
                            ) => {
                              drivePage(previewPage, {
                                key:
                                  direction === "left"
                                    ? "ArrowLeft"
                                    : "ArrowRight",
                                type: "key",
                              });
                              return true;
                            },
                          })}
                      {...(hasPreviewSpace
                        ? {
                            listBeside: (
                              <StudioSidebarRail
                                bounds={previewBounds(folderWidth ?? 0)}
                                handleOn="border"
                                isOpen
                                label="Resize the preview"
                                // With no collapse bound, a drag stops at the
                                // preview's minimum and nothing puts it away.
                                onCollapse={noop}
                                panelClassName="bg-background select-text"
                                side="right"
                                unmountsWhenClosed
                                widthAtom={previewWidthAtomOf(folderWidth ?? 0)}
                              >
                                <div
                                  className="flex min-h-0 flex-1 flex-col"
                                  ref={setPreviewBody}
                                >
                                  <FilesPreviewBody
                                    onOpen={onOpenFile}
                                    page={preview.page}
                                    shown={preview.shown}
                                  />
                                </div>
                              </StudioSidebarRail>
                            ),
                          }
                        : {})}
                      onNewFolder={
                        folderOnScreenPath === undefined
                          ? undefined
                          : () => {
                              void newFolderIn({
                                hostPath: folderOnScreenPath,
                                prefix: onScreen,
                              });
                            }
                      }
                      onCopy={(picked) => void copyFiles(picked)}
                      onCopyPath={(picked) => void copyPaths(picked)}
                      onCut={(picked) => void cutFiles(picked)}
                      onMoveHere={() => {
                        moveClipboardInto(
                          pasteDestination(document.activeElement),
                        );
                      }}
                      onDuplicate={(picked) => void duplicate(picked)}
                      onTrash={(picked) => void trash(picked)}
                      openFolders={isRecents ? undefined : openFolders}
                      onViewChange={(next) => {
                        setDefaultView(next);
                        keepLook({
                          group: shown.group,
                          sort: shown.sort,
                          view: next,
                        });
                        // The step on screen takes the new layout rather than a
                        // new step being made for it, the way the Finder's does.
                        go({ type: "setLayout", view: next });
                      }}
                      pendingFolders={pendingFolders}
                      followedFolders={new Set(prefixes)}
                      // Resting on a folder reads it ahead, so opening it in place
                      // is the listing already in hand.
                      prefetchChildren={readAhead}
                      ref={fileSystemRef}
                      renderFileStage={renderFileStage}
                      renderHeaderActions={(folded) => (
                        <FolderOverflowMenu
                          {...menuActionsFor(selectedItem)}
                          folded={folded}
                          item={selectedItem}
                          onClosed={afterMenuClosed}
                          openIn={
                            folderOnScreenPath === undefined
                              ? undefined
                              : { hostPath: folderOnScreenPath }
                          }
                          sidebar={sidebar}
                        />
                      )}
                      // Where the folder's contents would be: the whole browser for
                      // the folder on screen, its column's place beside the folder
                      // above it in the columns, a line under it in the list.
                      renderUnreadable={(prefix, place) => {
                        if (prefix === "" && place === "pane" && rootNotFound) {
                          return rootNotFound;
                        }
                        const refusal = refusalOf(prefix);
                        if (!refusal) {
                          return null;
                        }
                        if (place === "inline") {
                          return refusalLine(refusal.reason);
                        }
                        return (
                          <NotPermitted
                            key={refusal.path}
                            onGranted={(granted) => {
                              reread();
                              // A folder above this one, the guarded one that
                              // refused it, opens this one with it.
                              if (!isInside(refusal.path, granted)) {
                                rootTo(granted);
                              }
                            }}
                            refusal={refusal}
                          />
                        );
                      }}
                      selectedPath={selectedPath}
                      showHiddenFiles={showHiddenFiles}
                      group={shown.group}
                      sort={shown.sort}
                      title={rootName}
                      {...(toolsInRow
                        ? {
                            toolbarInto: {
                              controls: rowTools,
                              menu: rowMenu ?? null,
                              tail: rowTail ?? null,
                            },
                          }
                        : {})}
                      view={view}
                    />
                  </div>
                </ContextMenuTrigger>
                {placing.dialog}
                <FolderMenu
                  {...menuActionsFor(menuItem)}
                  isRecents={isRecents}
                  item={menuItem}
                  onClosed={afterMenuClosed}
                  onSortKey={(key) => {
                    sortBy(
                      key === shown.sort.key
                        ? {
                            direction:
                              shown.sort.direction === "asc" ? "desc" : "asc",
                            key,
                          }
                        : {
                            direction:
                              SORT_BY.find((option) => option.key === key)
                                ?.direction ?? "asc",
                            key,
                          },
                    );
                  }}
                  sort={shown.sort}
                />
              </ContextMenu>
              {currentListing?.appFoldersLocked && <ICloudAccessBanner />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
