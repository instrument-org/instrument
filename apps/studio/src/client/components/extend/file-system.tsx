import { noResultsFor } from "@/client/lib/no-results";
import { useLatest } from "@/client/hooks/use-latest";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/client/components/ui/dropdown-menu";
import { getFileType } from "@/shared/get-file-type";
import { preloadPicture } from "@/client/lib/picture-preload";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { Spinner } from "@/client/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/client/components/ui/tabs";
import { useFileDragArea } from "@/client/hooks/use-file-drag";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { useFindTarget } from "@/client/hooks/use-find-target";
import {
  FILES_CONTROLS_FOLD_PX,
  FILES_VIEW_BUTTONS_PX,
  SEARCH_FOLD_PX,
} from "@/client/components/window/tab-row-folds";
import { foldName, foldWords, matchRank, NO_MATCH } from "@/shared/name-match";
import { cn, currentOs, osConventions } from "@/client/lib/utils";
import * as React from "react";
import { createPortal, flushSync } from "react-dom";
import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import {
  GESTURE_IDLE,
  type GestureEvent,
  type GestureState,
  isModifierAlone,
  step as gestureStep,
  waitFor,
} from "./file-system-gestures";
import {
  type ListingCommand,
  endsTypeAhead,
  isBackspaceBackPress,
  isTypingAhead,
  listingCommandOf,
  NO_TYPE_AHEAD,
  typeAhead,
} from "./file-system-keys";
import {
  RENAME_IDLE,
  type RenameEvent,
  type RenameState,
  renameStep,
  renamingPathOf,
} from "./file-system-rename";
import {
  keepShown,
  marqueeSelection,
  normalizeSelection,
  NOTHING_SELECTED,
  outermostOf,
  rowAfterRemoving,
  sameSelection,
  type Selection,
  selectedPathsOf,
  selectExactly,
  type SelectionMode,
  selectOnly,
  selectWithMode,
} from "./file-system-selection";

import type {
  FileEntry,
  FileSystemEntry,
  FileSystemGroupKey,
  FileSystemItem,
  FileSystemListColumn,
  FileSystemProps,
  FileSystemSortKey,
  FileSystemSortState,
  FileSystemView,
  MarqueeControl,
  SelectionGesture,
} from "./file-system-types";
import {
  fileExtension,
  isHiddenPath,
  normalizeFolderPath,
  pathName,
  pathParent,
} from "./file-system-paths";
import {
  COMMON_KIND_EXTENSIONS,
  COMMON_KINDS,
  FILE_KIND_LABELS,
  FOLDER_KIND,
  isOfKind,
  kindOf,
} from "./file-system-kinds";
import { groupingFor } from "./file-system-grouping";
import {
  compareEntryNames,
  compareRankThenSort,
  DEFAULT_SORT,
  defaultSortDirection,
  OPENED_SORT_OPTION,
  SORT_OPTIONS,
} from "./file-system-sort";
import { buildFileSystemIndex, entryOfItem } from "./file-system-index";
import {
  FileSystemIconSpriteSheet,
  GridViewGlyph,
  type InlineRegistryIconProps,
  LayoutThreeColumnGlyph,
  ListRowsGlyph,
  TableGlyph,
} from "./file-system-icons";
import {
  type FileSystemViewProps,
  isMacContextClick,
  type ListingNav,
  type RowGestures,
  selectionModeOf,
  type TreeExpansion,
} from "./file-system-view";
import { FileSystemSearchField } from "./file-system-search-field";
import {
  FileSystemSortItems,
  FileSystemSortMenu,
  TOOLBAR_SELECT_TRIGGER_CLASSNAME,
} from "./file-system-sort-menu";
import { FileSystemStatusBar } from "./file-system-status-bar";
import {
  FileSystemEmptyState,
  NothingFoundWithAsks,
} from "./file-system-empty-state";
import {
  FileSystemNameField,
  isEditableTarget,
} from "./file-system-name-field";
import { FileSystemIconsView } from "./file-system-icons-view";
import { DEFAULT_LIST_COLUMNS } from "./file-system-list-columns";
import { FileSystemTableView } from "./file-system-table-view";
import { FileSystemListView } from "./file-system-list-view";
import { FileSystemColumnsView } from "./file-system-columns-view";

// The toolbar search's query as every view matches it: trimmed, backslashes
// to slashes, lowercased, substring match on the path.
function normalizeSearchQuery(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.replaceAll("\\", "/").toLowerCase();
}
const VIEW_OPTIONS: Array<{
  icon: React.ComponentType<InlineRegistryIconProps>;
  label: string;
  value: FileSystemView;
}> = [
  { icon: GridViewGlyph, label: "Grid", value: "icons" },
  { icon: TableGlyph, label: "Table", value: "table" },
  { icon: LayoutThreeColumnGlyph, label: "Columns", value: "columns" },
  { icon: ListRowsGlyph, label: "List", value: "list" },
];
export function FileSystem({
  canRenameItem,
  className,
  columnWidth: columnWidthProp,
  contextMenuPath = null,
  dropColumnPath = null,
  keyboardHome = false,
  defaultPath = "",
  defaultSearch = "",
  defaultSelectedPath,
  defaultView = "icons",
  emptyState,
  freeSpace,
  getHostPath,
  isBookmarked,
  download,
  partialFolder,
  group: groupProp,
  items,
  pendingFolders,
  followedFolders,
  listColumns: listColumnsProp,
  listColumnWidths: listColumnWidthsProp,
  loadChildren: loadChildrenGiven,
  moveFocusWithSelection = true,
  onColumnWidthChange: onColumnWidthChangeGiven,
  onCopy: onCopyGiven,
  onCopyPath: onCopyPathGiven,
  onCut: onCutGiven,
  onMoveHere: onMoveHereGiven,
  onDuplicate: onDuplicateGiven,
  onFileOpen: onFileOpenGiven,
  onItemContextMenu: onItemContextMenuGiven,
  onListColumnsChange: onListColumnsChangeGiven,
  onListColumnWidthsChange: onListColumnWidthsChangeGiven,
  onLeaveRoot: onLeaveRootGiven,
  onArrowBesideFile: onArrowBesideFileGiven,
  onNewFolder: onNewFolderGiven,
  onOpenSeveral: onOpenSeveralGiven,
  onPathChange: onPathChangeGiven,
  onWalk: onWalkGiven,
  onOpenFolderChange: onOpenFolderChangeGiven,
  onRenameCommit: onRenameCommitGiven,
  onSearchChange: onSearchChangeGiven,
  onGroupChange: onGroupChangeGiven,
  onSelectionChange: onSelectionChangeGiven,
  onShowHiddenFilesChange: onShowHiddenFilesChangeGiven,
  onSortChange: onSortChangeGiven,
  onTrash: onTrashGiven,
  onViewChange: onViewChangeGiven,
  listBeside,
  openFolders,
  path: pathProp,
  prefetchChildren: prefetchChildrenGiven,
  ref,
  renderFileStage,
  renderHeaderActions,
  renderHeaderPrimary,
  renderUnreadable,
  search: searchProp,
  searchResults,
  searchResultsPending,
  onSearchKindsChange,
  onAllowFolder,
  onOpenPrivacySettings,
  onSearchInFolder,
  selectedPath: selectedPathProp,
  showHiddenFiles: showHiddenFilesProp,
  sort: sortProp,
  title = "Files",
  toolbarInto,
  view: viewProp,
}: FileSystemProps) {
  // Steady, so the handlers built from them, and the rows they reach, stay
  // the same while the caller renders new closures.
  const {
    loadChildren,
    onColumnWidthChange,
    onCopy,
    onCopyPath,
    onCut,
    onMoveHere,
    onDuplicate,
    onFileOpen,
    onItemContextMenu,
    onListColumnsChange,
    onListColumnWidthsChange,
    onLeaveRoot,
    onArrowBesideFile,
    onNewFolder,
    onOpenSeveral,
    onPathChange,
    onWalk,
    onOpenFolderChange,
    onRenameCommit,
    onSearchChange,
    onGroupChange,
    onSelectionChange,
    onShowHiddenFilesChange,
    onSortChange,
    onTrash,
    onViewChange,
    prefetchChildren,
  } = useSteadyCallbacks({
    loadChildren: loadChildrenGiven,
    onColumnWidthChange: onColumnWidthChangeGiven,
    onCopy: onCopyGiven,
    onCopyPath: onCopyPathGiven,
    onCut: onCutGiven,
    onMoveHere: onMoveHereGiven,
    onDuplicate: onDuplicateGiven,
    onFileOpen: onFileOpenGiven,
    onItemContextMenu: onItemContextMenuGiven,
    onListColumnsChange: onListColumnsChangeGiven,
    onListColumnWidthsChange: onListColumnWidthsChangeGiven,
    onLeaveRoot: onLeaveRootGiven,
    onArrowBesideFile: onArrowBesideFileGiven,
    onNewFolder: onNewFolderGiven,
    onOpenSeveral: onOpenSeveralGiven,
    onPathChange: onPathChangeGiven,
    onWalk: onWalkGiven,
    onOpenFolderChange: onOpenFolderChangeGiven,
    onRenameCommit: onRenameCommitGiven,
    onSearchChange: onSearchChangeGiven,
    onGroupChange: onGroupChangeGiven,
    onSelectionChange: onSelectionChangeGiven,
    onShowHiddenFilesChange: onShowHiddenFilesChangeGiven,
    onSortChange: onSortChangeGiven,
    onTrash: onTrashGiven,
    onViewChange: onViewChangeGiven,
    prefetchChildren: prefetchChildrenGiven,
  });
  const [internalView, setInternalView] = React.useState(defaultView);
  const view = viewProp ?? internalView;
  const [loadedItems, setLoadedItems] = React.useState<FileSystemItem[]>([]);
  const allItems = React.useMemo(
    () => (loadedItems.length > 0 ? [...items, ...loadedItems] : items),
    [items, loadedItems],
  );
  const [internalShowHiddenFiles, setInternalShowHiddenFiles] =
    React.useState(false);
  const showHiddenFiles = showHiddenFilesProp ?? internalShowHiddenFiles;
  const setShowHiddenFiles = React.useCallback(
    (next: boolean) => {
      setInternalShowHiddenFiles(next);
      onShowHiddenFilesChange?.(next);
    },
    [onShowHiddenFilesChange],
  );
  // The folder the browser stands in: the caller's, or its own when the
  // caller does not hold it.
  const [ownPath, setOwnPath] = React.useState(() =>
    normalizeFolderPath(defaultPath),
  );
  const isPathHeld = pathProp !== undefined;
  const standingIn = isPathHeld ? normalizeFolderPath(pathProp) : ownPath;
  // Where the columns start: the folder the browser last walked to, as long
  // as the folder it stands in is under it, so back and forward through the
  // folders picked in the columns keep the columns to their left. A folder
  // standing selected in its own step shows in the column of the folder
  // above it.
  const lowestColumn =
    isPathHeld && standingIn !== "" && selectedPathProp === standingIn
      ? pathParent(standingIn)
      : standingIn;
  const [ownColumnsFrom, setColumnsFrom] = React.useState(lowestColumn);
  const columnsFrom = lowestColumn.startsWith(ownColumnsFrom)
    ? ownColumnsFrom
    : lowestColumn;
  if (columnsFrom !== ownColumnsFrom) {
    setColumnsFrom(columnsFrom);
  }
  // Hidden files leave before the index rather than at the point of drawing a
  // row, so one answer covers all four views, search, the selection and the
  // arrow keys. A file the browser is not showing is one it does not know,
  // except the folder it stands in, the folders on the way down to it, and
  // what is inside it and inside the first column: a hidden folder walked or
  // typed into lists what it has.
  const shownItems = React.useMemo(
    () =>
      showHiddenFiles
        ? allItems
        : allItems.filter(
            (item) =>
              (item.path.endsWith("/") && standingIn.startsWith(item.path)) ||
              !isHiddenPath(item.path, columnsFrom) ||
              !isHiddenPath(item.path, standingIn),
          ),
    [allItems, columnsFrom, showHiddenFiles, standingIn],
  );
  const listedIndex = React.useMemo(
    () => buildFileSystemIndex(shownItems),
    [shownItems],
  );
  // The folder the browser lists from: the one it stands in, or in the
  // columns the first of them.
  const currentPath = view === "columns" ? columnsFrom : standingIn;
  // Told before paint, so a caller that lays each folder out its own way
  // draws the new folder in its layout from the first frame.
  React.useLayoutEffect(() => {
    onPathChange?.(currentPath);
  }, [currentPath, onPathChange]);
  // The selection, as one value: the one the keyboard is on and, after a ⌘-
  // or Shift-click, the several held beside it. A caller holding `selectedPath`
  // holds the first half; the several stand only while they include it, so a
  // caller moving the selection onto a thing just made or renamed moves it to
  // that one thing.
  const [ownSelection, setOwnSelection] = React.useState(() =>
    selectOnly(defaultSelectedPath ?? null),
  );
  const selectionState = React.useMemo(
    () =>
      normalizeSelection(
        selectedPathProp === undefined
          ? ownSelection
          : { lead: selectedPathProp, several: ownSelection.several },
      ),
    [ownSelection, selectedPathProp],
  );
  const selectedPath = selectionState.lead;
  const [ownSearch, setOwnSearch] = React.useState(defaultSearch);
  const searchInput = searchProp ?? ownSearch;
  // What the field last said itself, so a search emptied from outside (back
  // to a step with none) puts the field away too.
  const [searchSaid, setSearchSaid] = React.useState(searchInput);
  const changeSearch = React.useCallback(
    (next: string) => {
      setOwnSearch(next);
      setSearchSaid(next);
      onSearchChange?.(next);
    },
    [onSearchChange],
  );
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const [isSearchExpanded, setIsSearchExpanded] = React.useState(false);
  // The kinds search narrows to, by their names in the Kind column; none is
  // every kind.
  const [searchKinds, setSearchKinds] = React.useState<readonly string[]>([]);
  // Another folder to list from puts the search's kinds and field away, as
  // walking does, however the browser came to it.
  const [searchedIn, setSearchedIn] = React.useState(currentPath);
  if (
    searchedIn !== currentPath ||
    (searchInput !== searchSaid && searchInput === "")
  ) {
    setSearchedIn(currentPath);
    setSearchSaid(searchInput);
    setSearchKinds([]);
    setIsSearchExpanded(false);
  } else if (searchInput !== searchSaid) {
    setSearchSaid(searchInput);
  }
  const searchQuery = normalizeSearchQuery(searchInput);
  const isSearching = searchQuery.length > 0 || searchKinds.length > 0;
  // A search lists every match under the folder as one flat list, matched
  // by name word by word as the command menu matches and by the kinds asked
  // for: from everything under the folder where the caller read it,
  // otherwise from what is listed. Each name is folded once per list, not
  // per keystroke.
  // The kinds as extensions: those the Kind column names that way, and those
  // of the entries on screen of the kind, which covers a kind named by the
  // system or by a file's type. Every match is checked by kind again here.
  React.useEffect(() => {
    if (searchKinds.length === 0) {
      onSearchKindsChange?.(null);
      return;
    }
    const extensions = new Set([
      ...Object.entries(FILE_KIND_LABELS).flatMap(([extension, label]) =>
        searchKinds.includes(label) ? [extension] : [],
      ),
      ...searchKinds.flatMap((kind) => [
        ...(COMMON_KIND_EXTENSIONS.get(kind) ?? []),
      ]),
    ]);
    for (const entry of listedIndex.children.get(currentPath) ?? []) {
      if (
        entry.kind === "file" &&
        searchKinds.some((kind) => isOfKind(entry, kind))
      ) {
        extensions.add(fileExtension(entry.name));
      }
    }
    onSearchKindsChange?.({
      extensions: [...extensions].toSorted(),
      folders: searchKinds.includes(FOLDER_KIND),
    });
  }, [currentPath, listedIndex, onSearchKindsChange, searchKinds]);
  const searchEntries = React.useMemo(() => {
    if (!isSearching) return null;
    const entries = searchResults
      ? searchResults.items.map(
          (item) =>
            listedIndex.files.get(item.path) ??
            listedIndex.folders.get(item.path) ??
            entryOfItem(item),
        )
      : [...listedIndex.files.values(), ...listedIndex.folders.values()].filter(
          (entry) =>
            entry.path !== currentPath && entry.path.startsWith(currentPath),
        );
    return entries.toSorted(compareEntryNames).map((entry) => ({
      entry,
      name: foldName(entry.name),
      // A file's own title matches too, where the List has read one.
      titleName:
        entry.kind === "file" && entry.title ? foldName(entry.title) : null,
    }));
  }, [currentPath, isSearching, listedIndex, searchResults]);
  const searchMatches = React.useMemo(() => {
    if (!searchEntries) return null;
    const words = foldWords(searchInput);
    return searchEntries.flatMap(({ entry, name, titleName }) =>
      (words.words.length === 0 ||
        matchRank(name, words) !== NO_MATCH ||
        (titleName !== null && matchRank(titleName, words) !== NO_MATCH)) &&
      (searchKinds.length === 0 ||
        searchKinds.some((kind) => isOfKind(entry, kind)))
        ? [entry]
        : [],
    );
  }, [searchEntries, searchInput, searchKinds]);
  // What is listed, and what a search read from beyond it, by path.
  const index = React.useMemo(() => {
    if (!searchResults || !searchEntries) return listedIndex;
    const files = new Map(listedIndex.files);
    const folders = new Map(listedIndex.folders);
    for (const { entry } of searchEntries) {
      if (entry.kind === "folder") {
        folders.set(entry.path, entry);
      } else {
        files.set(entry.path, entry);
      }
    }
    return { ...listedIndex, files, folders };
  }, [listedIndex, searchEntries, searchResults]);
  const selectedEntry = React.useMemo(() => {
    if (selectedPath === null) return null;
    return (
      index.files.get(selectedPath) ?? index.folders.get(selectedPath) ?? null
    );
  }, [index, selectedPath]);
  const clearSearch = React.useCallback(() => {
    changeSearch("");
    setSearchKinds([]);
  }, [changeSearch]);
  const [internalSort, setInternalSort] = React.useState(DEFAULT_SORT);
  const sort = sortProp ?? internalSort;
  const setSort = (next: FileSystemSortState) => {
    setInternalSort(next);
    onSortChange?.(next);
  };
  const [internalGroup, setInternalGroup] =
    React.useState<FileSystemGroupKey | null>(null);
  const group = groupProp === undefined ? internalGroup : groupProp;
  const setGroup = (next: FileSystemGroupKey | null) => {
    setInternalGroup(next);
    onGroupChange?.(next);
  };
  // Dates are grouped against the day the grouping is chosen on.
  const grouping = React.useMemo(
    () => (group === null ? null : groupingFor(group)),
    [group],
  );
  const [internalListColumns, setInternalListColumns] =
    React.useState(DEFAULT_LIST_COLUMNS);
  const listColumns = listColumnsProp ?? internalListColumns;
  const setListColumns = (next: FileSystemListColumn[]) => {
    setInternalListColumns(next);
    onListColumnsChange?.(next);
  };
  const [internalListColumnWidths, setInternalListColumnWidths] =
    React.useState<Partial<Record<FileSystemListColumn, number>>>({});
  const listColumnWidths = listColumnWidthsProp ?? internalListColumnWidths;
  const setListColumnWidths = (
    next: Partial<Record<FileSystemListColumn, number>>,
  ) => {
    setInternalListColumnWidths(next);
    onListColumnWidthsChange?.(next);
  };
  // Paths that stay visible while searching: the matches of a search by
  // name, or else every entry of the kinds asked for, plus the ancestor
  // folders leading to it.
  const visiblePaths = React.useMemo(
    () =>
      searchMatches ? new Set(searchMatches.map((entry) => entry.path)) : null,
    [searchMatches],
  );
  // The kinds search offers: those the folder on screen has, folders first,
  // then the most common, and after them the common kinds it has none of.
  const offeredKinds = (() => {
    const counts = new Map<
      string,
      { count: number; sample: FileSystemEntry }
    >();
    for (const entry of index.children.get(currentPath) ?? []) {
      const kind = kindOf(entry);
      const seen = counts.get(kind);
      counts.set(kind, {
        count: (seen?.count ?? 0) + 1,
        sample: seen?.sample ?? entry,
      });
    }
    return [...counts]
      .sort(
        ([leftKind, left], [rightKind, right]) =>
          Number(rightKind === FOLDER_KIND) -
            Number(leftKind === FOLDER_KIND) ||
          right.count - left.count ||
          leftKind.localeCompare(rightKind),
      )
      .map(([kind, { sample }]) => ({ kind, sample }))
      .concat(
        [
          {
            kind: FOLDER_KIND,
            sample: entryOfItem({ kind: "folder", path: "a/" }),
          },
          ...COMMON_KINDS.map(({ kind, sample }) => ({
            kind,
            sample: entryOfItem({ kind: "file", path: sample }),
          })),
        ].filter(({ kind }) => !counts.has(kind)),
      );
  })();
  const visibleIndex = React.useMemo(() => {
    if (searchMatches) {
      return { ...index, children: new Map([[currentPath, searchMatches]]) };
    }
    if (!visiblePaths) return index;
    const children = new Map<string, FileSystemEntry[]>();
    for (const [parentPath, parentChildren] of index.children) {
      const visibleChildren = parentChildren.filter((entry) =>
        visiblePaths.has(entry.path),
      );
      if (visibleChildren.length > 0) children.set(parentPath, visibleChildren);
    }
    return { ...index, children };
  }, [currentPath, index, searchMatches, visiblePaths]);
  // Children re-sorted per the active sort, within their groups where the
  // rows are grouped, the groups in their own fixed order whatever the
  // sort's direction; the default (name ascending, ungrouped) reuses the
  // index's pre-sorted arrays untouched.
  const sortedIndex = React.useMemo(() => {
    if (
      grouping === null &&
      sort.key === DEFAULT_SORT.key &&
      sort.direction === DEFAULT_SORT.direction
    ) {
      return visibleIndex;
    }
    const children = new Map<string, FileSystemEntry[]>();
    for (const [parentPath, parentChildren] of visibleIndex.children) {
      const ranks = new Map(
        grouping
          ? parentChildren.map((entry) => [entry.path, grouping(entry).rank])
          : [],
      );
      children.set(
        parentPath,
        [...parentChildren].sort((left, right) =>
          compareRankThenSort(ranks, sort, left, right),
        ),
      );
    }
    return { ...visibleIndex, children };
  }, [grouping, sort, visibleIndex]);
  // Which right-click a row has already answered for. The component's own
  // handler runs after it, and reports the empty space only for a press no
  // row claimed.
  const claimedContextMenu = React.useRef<Event | null>(null);
  const claimContextMenu = React.useCallback(
    (item: FileSystemItem, event: React.MouseEvent) => {
      claimedContextMenu.current = event.nativeEvent;
      onItemContextMenu?.(item, event);
    },
    [onItemContextMenu],
  );
  // The row a press or a hover landed on, whichever view drew it: every row
  // names itself by its whole path.
  const entryFromEventPath = (event: React.SyntheticEvent) => {
    for (const target of event.nativeEvent.composedPath()) {
      if (!(target instanceof HTMLElement)) continue;
      const path = target.dataset.fileSystemItem;
      if (path !== undefined) {
        return index.files.get(path) ?? index.folders.get(path) ?? null;
      }
    }
    return null;
  };
  const entryOf = React.useCallback(
    (path: null | string) =>
      path === null
        ? null
        : (index.files.get(path) ?? index.folders.get(path) ?? null),
    [index],
  );
  // What callbacks read the selection from, so the memoized columns are not
  // drawn again for every change to it. It is moved at once by a change made
  // here, and follows one the caller makes once that has drawn.
  const selectionRef = React.useRef(selectionState);
  React.useEffect(() => {
    selectionRef.current = selectionState;
  }, [selectionState]);
  // What is selected and still shown: a search, a filter or a re-read can
  // take some of it out from under the views.
  const selectedPaths = React.useMemo(
    () =>
      selectedPathsOf(selectionState).filter(
        (path) =>
          path === selectedPath ||
          ((index.files.has(path) || index.folders.has(path)) &&
            (!visiblePaths || visiblePaths.has(path))),
      ),
    [index, selectedPath, selectionState, visiblePaths],
  );
  const selection = React.useMemo(
    () => new Set(selectedPaths),
    [selectedPaths],
  );
  const commitSelection = React.useCallback(
    (next: Selection) => {
      const normal = normalizeSelection(next);
      if (sameSelection(selectionRef.current, normal)) return;
      selectionRef.current = normal;
      setOwnSelection(normal);
      onSelectionChange?.(
        entryOf(normal.lead),
        selectedPathsOf(normal).flatMap((path) => {
          const entry = entryOf(path);
          return entry ? [entry] : [];
        }),
      );
    },
    [entryOf, onSelectionChange],
  );
  const selectEntry = React.useCallback(
    (entry: FileSystemEntry | null) => {
      commitSelection(selectOnly(entry?.path ?? null));
    },
    [commitSelection],
  );
  // Exactly these, the way ⌘A takes a folder: the one the keyboard is on
  // stays on it when it is among them.
  const selectEntries = React.useCallback(
    (entries: readonly FileSystemEntry[], leadOn?: FileSystemEntry) => {
      commitSelection(
        selectExactly(
          selectionRef.current,
          entries.map((entry) => entry.path),
          leadOn?.path,
        ),
      );
    },
    [commitSelection],
  );
  // A ⌘-click picks one more or lets one go; a Shift-click reaches from the
  // last thing clicked to this one in the order the view draws them. Both
  // add to a selection among the rows they reach along: one made elsewhere
  // (another of the columns) is started over from this one, the way the
  // Finder's columns pick several in one column.
  const selectWithGesture = React.useCallback(
    (entry: FileSystemEntry, { mode, order }: SelectionGesture) => {
      const current = selectionRef.current;
      const paths = order.map((candidate) => candidate.path);
      // A reach with nothing to reach from starts at the top on a Mac.
      const from =
        current.lead === null &&
        mode === "extend" &&
        osConventions().files.macSelection
          ? selectOnly(paths[0] ?? null)
          : current;
      commitSelection(
        current.lead !== null && !paths.includes(current.lead)
          ? selectOnly(entry.path)
          : selectWithMode(from, entry.path, mode, paths),
      );
    },
    [commitSelection],
  );
  // How many items the list draws, which is what it counts, as the Finder's
  // list counts what is open in place under a folder.
  const [listedCount, setListedCount] = React.useState<null | number>(null);
  // What a box dragged across the rows starts from, and how it adds to it.
  const marqueeStartRef = React.useRef<{
    base: Selection;
    mode: null | SelectionMode;
  } | null>(null);
  const marquee = React.useMemo<MarqueeControl>(
    () => ({
      begin: (mode, order) => {
        const current = selectionRef.current;
        marqueeStartRef.current = {
          base:
            mode !== null &&
            order !== null &&
            current.lead !== null &&
            !order.includes(current.lead)
              ? NOTHING_SELECTED
              : current,
          mode,
        };
      },
      touch: (paths) => {
        const started = marqueeStartRef.current;
        if (!started) return;
        commitSelection(marqueeSelection(started.base, paths, started.mode));
      },
    }),
    [commitSelection],
  );
  // A query or filter change can hide some of the selection out from under
  // the views. What is left is what is shown, so an action on the selection
  // never reaches a row the search has taken off the screen.
  React.useEffect(() => {
    if (!visiblePaths || selectionState.lead === null) return;
    const kept = keepShown(
      selectionState,
      (path) =>
        (index.files.has(path) || index.folders.has(path)) &&
        visiblePaths.has(path),
    );
    if (kept !== selectionState) commitSelection(kept);
  }, [commitSelection, index, selectionState, visiblePaths]);
  // Dragging a row out of the window, to the desktop or another app. One
  // gesture for every view, on the browser itself; the rows say they drag.
  // A row of several selected carries the rest of them with it, less what is
  // inside a selected folder, which goes with the folder (`outermostOf`).
  const dragArea = useFileDragArea(
    getHostPath
      ? (event) => {
          const entry = entryFromEventPath(event);
          const hostPath = entry ? getHostPath(entry) : undefined;
          if (!entry || !hostPath) return undefined;
          if (selection.size < 2 || !selection.has(entry.path)) {
            return { hostPath };
          }
          const carried = outermostOf(
            selectedPaths.map((path) => ({ path })),
          ).map(({ path }) => path);
          // A row inside a selected folder is carried as that folder.
          const lead =
            carried.find(
              (path) => path === entry.path || entry.path.startsWith(path),
            ) ?? entry.path;
          const leadEntry = index.files.get(lead) ?? index.folders.get(lead);
          const leadHostPath = leadEntry ? getHostPath(leadEntry) : undefined;
          if (!leadHostPath) return undefined;
          return {
            hostPath: leadHostPath,
            others: carried.flatMap((path) => {
              const other =
                path === lead
                  ? undefined
                  : (index.files.get(path) ?? index.folders.get(path));
              const otherHostPath = other ? getHostPath(other) : undefined;
              return otherHostPath ? [otherHostPath] : [];
            }),
          };
        }
      : undefined,
  );
  // A column header or the sort menu's item for the order already in force
  // reverses it, like Finder's column headers.
  const chooseSortKey = (key: FileSystemSortKey) => {
    setSort(
      sort.key === key
        ? { direction: sort.direction === "asc" ? "desc" : "asc", key }
        : { direction: defaultSortDirection(key), key },
    );
  };
  // The toolbar folds as the room it is drawn in narrows, as the Finder's
  // does: from 720px the four views, below it their menu, below 480px the
  // views and sort fold into More, and below 320px the search field into a
  // button (and the folder's name in a header of its own is dropped). That
  // room is the folder's own width. In a tab's row it is the whole row's:
  // the four views from `FILES_VIEW_BUTTONS_PX`, below it their menu, the
  // search folds to its button below `SEARCH_FOLD_PX`, and the view and sort
  // into More below `FILES_CONTROLS_FOLD_PX`,
  // as the row's own controls fold into the same menu.
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const [headerLayout, setHeaderLayout] = React.useState<ToolbarLayout>("full");
  const [isRowCramped, setIsRowCramped] = React.useState(false);
  const toolbarRoom = toolbarInto?.controls;
  const isInRow = toolbarInto !== undefined;
  React.useLayoutEffect(() => {
    const root = toolbarRoom
      ? (toolbarRoom.closest("[data-tab-location]") ?? toolbarRoom)
      : rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const applyWidth = (width: number | undefined) => {
      if (width === undefined) return;
      setIsRowCramped(
        toolbarRoom !== undefined && width < FILES_CONTROLS_FOLD_PX,
      );
      setHeaderLayout(
        toolbarRoom
          ? width < SEARCH_FOLD_PX
            ? "minimal"
            : width < FILES_VIEW_BUTTONS_PX
              ? "compact"
              : "full"
          : width < 320
            ? "minimal"
            : width < 480
              ? "narrow"
              : width < 720
                ? "compact"
                : "full",
      );
    };
    // Rendered in the frame the row resizes in, so it is never drawn at its
    // new width still folded for the old one.
    const observer = new ResizeObserver((observerEntries) => {
      flushSync(() => {
        applyWidth(observerEntries[0]?.contentRect.width);
      });
    });
    // Measure synchronously so the first painted layout is already correct;
    // the observer then tracks resizes.
    applyWidth(root.clientWidth);
    observer.observe(root);
    return () => observer.disconnect();
  }, [toolbarRoom]);
  // The folders whose load is under way, which another ask for waits out.
  const loadingRef = React.useRef(new Set<string>());
  // Read when a folder is wanted, so the caller letting go of a folder that
  // went away asks for nothing until the folder is wanted again.
  const followedFoldersRef = useLatest(followedFolders);
  const [fetchingFolders, setFetchingFolders] = React.useState<Set<string>>(
    () => new Set(),
  );
  const loadingFolders = React.useMemo(
    () =>
      pendingFolders?.size
        ? new Set([...fetchingFolders, ...pendingFolders])
        : fetchingFolders,
    [fetchingFolders, pendingFolders],
  );
  const ensureChildren = React.useCallback(
    (folderPath: string) => {
      if (!loadChildren) return;
      const folder = index.folders.get(folderPath);
      if (!folder?.hasChildren) return;
      if (index.children.get(folderPath)?.length) return;
      if (followedFoldersRef.current?.has(folderPath)) return;
      if (loadingRef.current.has(folderPath)) return;
      loadingRef.current.add(folderPath);
      setFetchingFolders((previous) => new Set(previous).add(folderPath));
      void loadAllPages(loadChildren, folderPath, (pageItems) => {
        setLoadedItems((previous) => [...previous, ...pageItems]);
      })
        .catch(() => {
          // A failed load is asked for again when the folder is next wanted.
        })
        .then(() => {
          loadingRef.current.delete(folderPath);
          setFetchingFolders((previous) => {
            const next = new Set(previous);
            next.delete(folderPath);
            return next;
          });
        });
    },
    [followedFoldersRef, index, loadChildren],
  );
  // Walking to a folder, with `select` selected in it. Navigation exits
  // search, like Finder. A caller holding the folder is told of the walk
  // alone, which takes the search and the selection with it. Going into a
  // folder in the columns keeps the columns that lead there.
  const navigateTo = React.useCallback(
    (folderPath: string, select: null | string = null) => {
      const next = normalizeFolderPath(folderPath);
      setColumnsFrom(next);
      setIsSearchExpanded(false);
      setSearchKinds([]);
      if (searchProp === undefined) {
        changeSearch("");
      }
      if (isPathHeld) {
        selectionRef.current = selectOnly(select);
        setOwnSelection(selectionRef.current);
      } else {
        setOwnPath(next);
        commitSelection(selectOnly(select));
      }
      onWalk?.(next, select);
      ensureChildren(next);
    },
    [
      changeSearch,
      commitSelection,
      ensureChildren,
      isPathHeld,
      onWalk,
      searchProp,
    ],
  );
  React.useEffect(() => {
    ensureChildren(currentPath);
  }, [currentPath, ensureChildren]);
  // Navigation unmounts the focused row, dropping focus to <body> and killing
  // the ⌘ shortcuts; reclaim focus onto the component root when that happens.
  // In the columns the folder stood in moves while the first column stays.
  const walkedTo = `${currentPath}\n${standingIn}`;
  const previousPathRef = React.useRef(walkedTo);
  React.useEffect(() => {
    if (previousPathRef.current === walkedTo) {
      return;
    }
    previousPathRef.current = walkedTo;
    const root = rootRef.current;
    if (root && document.activeElement === document.body) {
      root.focus({ preventScroll: true });
    }
  }, [walkedTo]);
  /** The keyboard back on the listing's row, once the view it switched to has drawn it. */
  const focusListing = () => {
    requestAnimationFrame(() => {
      const root = rootRef.current;
      (
        root?.querySelector<HTMLElement>('[role="option"][tabindex="0"]') ??
        root
      )?.focus({ preventScroll: true });
    });
  };
  // Leaving the columns leaves the window in the folder the last column
  // shows, the way the Finder does: the selected folder, or the folder the
  // selected file is in, which stays selected there.
  //
  // Coming back to the columns from a folder below the one the browser opened
  // on starts them a folder up, with that folder selected, so the columns
  // show where it sits rather than starting inside it: columns, list,
  // columns again is the columns as they were, and a folder walked into in
  // the list is never a place the columns strand the reader in. A step the
  // leaving took is stepped back over rather than added to.
  const setView = (nextView: FileSystemView) => {
    setInternalView(nextView);
    onViewChange?.(nextView);
    if (nextView === "columns" && view !== "columns") {
      if (standingIn === "") {
        return;
      }
      setColumnsFrom(pathParent(standingIn));
      // What was selected inside the folder stays selected; with nothing
      // selected there, the folder itself is.
      if (!selectedPath?.startsWith(standingIn)) {
        commitSelection(selectOnly(standingIn));
      }
      return;
    }
    // A caller holding the folder has it standing where the columns did
    // already: selecting there moved it.
    if (
      isPathHeld ||
      view !== "columns" ||
      nextView === "columns" ||
      !selectedEntry
    ) {
      return;
    }
    // Several selected stay selected in the folder that lists them.
    if (selectedEntry.kind === "folder" && selectedPaths.length === 1) {
      navigateTo(selectedEntry.path);
      return;
    }
    setOwnPath(selectedEntry.parentPath);
  };
  const openFile = React.useCallback(
    (file: FileEntry) => {
      onFileOpen?.(file, file.url ?? null);
    },
    [onFileOpen],
  );
  // A double-click or ⌘O on one of several selected opens all of them, the
  // way the Finder does.
  const openEntry = React.useCallback(
    (entry: FileSystemEntry) => {
      const entries = selectedPathsOf(selectionRef.current).flatMap((path) => {
        const each = entryOf(path);
        return each ? [each] : [];
      });
      if (
        entries.length > 1 &&
        entries.some((each) => each.path === entry.path)
      ) {
        if (onOpenSeveral) {
          onOpenSeveral(entries);
        } else {
          for (const each of entries) {
            if (each.kind === "file") openFile(each);
          }
        }
        return;
      }
      if (entry.kind === "folder") {
        navigateTo(entry.path);
      } else {
        openFile(entry);
      }
    },
    [entryOf, navigateTo, onOpenSeveral, openFile],
  );
  // Selecting a lazy folder (columns view, keyboard nav) prefetches children.
  const selectAndPrefetchEntry = React.useCallback(
    (entry: FileSystemEntry | null, gesture?: SelectionGesture) => {
      if (entry && gesture) {
        selectWithGesture(entry, gesture);
        return;
      }
      selectEntry(entry);
      if (entry?.kind === "folder") ensureChildren(entry.path);
    },
    [ensureChildren, selectEntry, selectWithGesture],
  );
  // Renaming in place: one rename at a time, run by `renameStep`. The field
  // is drawn by whichever view shows the row; everything else about the
  // rename (when it opens, what ends it, the save, the keyboard after it)
  // is here, the same for every view.
  const canRename = onRenameCommit !== undefined;
  // What a row is called, while it is listed and on screen; a rename waits
  // for that, and ends when it stops being so.
  const listedNameOf = React.useCallback(
    (path: string) => {
      const entry = entryOf(path);
      return entry && (!visiblePaths || visiblePaths.has(path))
        ? entry.name
        : null;
    },
    [entryOf, visiblePaths],
  );
  const [renameState, setRenameState] =
    React.useState<RenameState>(RENAME_IDLE);
  const renameRef = React.useRef(renameState);
  const nameInputRef = React.useRef<HTMLInputElement | null>(null);
  const refocusAfterRenameRef = React.useRef<"browser" | "row" | null>(null);
  // The latest of what the machines' effects call, so the senders below stay
  // one function for the component's life and the memoized columns that are
  // handed them are not drawn again.
  const effectsRef = React.useRef({
    entryOf,
    navigateTo,
    onRenameCommit,
    selectAndPrefetchEntry,
  });
  React.useLayoutEffect(() => {
    effectsRef.current = {
      entryOf,
      navigateTo,
      onRenameCommit,
      selectAndPrefetchEntry,
    };
  });
  // What an answer the rename waited on sends back in, once it comes.
  const sendRenameLater = React.useRef<(event: RenameEvent) => void>(() => {});
  const sendRename = React.useCallback((event: RenameEvent) => {
    const { effects, state } = renameStep(renameRef.current, event);
    if (state === renameRef.current) return;
    renameRef.current = state;
    setRenameState(state);
    for (const effect of effects) {
      if (effect.type === "ended") {
        // A rename called off (Escape, or the name left as it was) leaves
        // the row where it was; one written or gone rebuilds it.
        refocusAfterRenameRef.current =
          event.type === "cancel" || event.type === "accept"
            ? "row"
            : "browser";
        continue;
      }
      const { entryOf: lookUp, onRenameCommit: save } = effectsRef.current;
      const entry = lookUp(effect.path);
      // The caller hears about the name and writes it; a write it reports as
      // failed opens the field again with what was typed.
      void (async () => {
        if (!entry || !save) throw new Error("Nothing to rename");
        await save(entry, effect.name);
      })().then(
        () => sendRenameLater.current({ type: "saved" }),
        () => sendRenameLater.current({ type: "save-failed" }),
      );
    }
  }, []);
  React.useLayoutEffect(() => {
    sendRenameLater.current = sendRename;
  }, [sendRename]);
  const startRename = React.useCallback(
    (path: string) => {
      if (!canRename) return;
      const entry = entryOf(path);
      if (entry && canRenameItem && !canRenameItem(entry)) return;
      sendRename({ name: listedNameOf(path), path, type: "start" });
    },
    [canRename, canRenameItem, entryOf, listedNameOf, sendRename],
  );
  // The keys, read once for every view (`listingCommandOf`) and answered by
  // the view on screen, which says how its rows are walked.
  const listingNavRef = React.useRef<ListingNav | null>(null);
  // A picture picked loads the pictures beside it in the order the keys walk,
  // so an arrow to either one shows it without a wait. After the picked
  // file's own load has started, which comes first.
  React.useEffect(() => {
    if (selectedEntry?.kind !== "file") return;
    const timeout = window.setTimeout(() => {
      const rows = listingNavRef.current?.rows ?? [];
      const at = rows.findIndex((row) => row.path === selectedEntry.path);
      if (at === -1) return;
      for (const beside of [rows[at + 1], rows[at - 1]]) {
        if (
          beside?.kind === "file" &&
          beside.url &&
          getFileType({
            filename: beside.name,
            ...(beside.contentType ? { mimeType: beside.contentType } : {}),
          }) === "image"
        ) {
          preloadPicture(beside.url);
        }
      }
    }, PRELOAD_AFTER_MS);
    return () => window.clearTimeout(timeout);
  }, [selectedEntry]);
  const typeAheadRef = React.useRef(NO_TYPE_AHEAD);
  const runListingCommandRef = React.useRef<
    (command: ListingCommand) => boolean
  >(() => false);
  React.useImperativeHandle(
    ref,
    () => ({
      rowAfter: (paths) =>
        rowAfterRemoving(
          listingNavRef.current?.rows.map((entry) => entry.path) ?? [],
          paths,
        ),
      inRowOrder: (paths) => {
        const unlisted = new Set(paths);
        const listed = (listingNavRef.current?.rows ?? []).flatMap((row) =>
          unlisted.delete(row.path) ? [row.path] : [],
        );
        return [...listed, ...unlisted];
      },
      rowsBeside: (path) => {
        const rows = listingNavRef.current?.rows ?? [];
        const at = rows.findIndex((row) => row.path === path);
        return at === -1
          ? []
          : [rows[at + 1], rows[at - 1]].filter((row) => row !== undefined);
      },
      select: (paths) => {
        commitSelection(selectExactly(selectOnly(null), paths));
      },
      startRename,
      focusSelection: () => {
        const nav = listingNavRef.current;
        const lead = effectsRef.current.entryOf(selectionRef.current.lead);
        if (nav && lead) nav.reveal(lead);
      },
      step: (direction) => {
        const before = selectionRef.current.lead;
        runListingCommandRef.current({
          direction,
          extend: false,
          type: "move",
        });
        return selectionRef.current.lead !== before;
      },
      isTypingAhead: () =>
        isTypingAhead(typeAheadRef.current, performance.now()),
    }),
    [commitSelection, startRename],
  );
  React.useEffect(() => {
    sendRename({ nameOf: listedNameOf, type: "listed" });
  }, [listedNameOf, sendRename]);
  // A rename asked for before its row is listed is called off by anything
  // the person does first; one being typed is accepted by a press anywhere
  // but the field, the way the Finder takes a click away as Return.
  const renamePhase = renameState.phase;
  React.useEffect(() => {
    if (renamePhase !== "waiting" && renamePhase !== "editing") return;
    const onPointerDown = (event: PointerEvent) => {
      if (renamePhase === "waiting") {
        sendRename({ type: "interrupt" });
        return;
      }
      const input = nameInputRef.current;
      if (
        input &&
        event.target instanceof Node &&
        input.contains(event.target)
      ) {
        return;
      }
      sendRename({ text: input?.value ?? "", type: "accept" });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (renamePhase === "waiting" && !isModifierAlone(event)) {
        sendRename({ type: "interrupt" });
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [renamePhase, sendRename]);
  // Going to another folder leaves the field behind: what was typed is kept,
  // and a rename still waiting for its row is called off.
  const renamedFromPathRef = React.useRef(currentPath);
  React.useEffect(() => {
    if (renamedFromPathRef.current === currentPath) return;
    renamedFromPathRef.current = currentPath;
    sendRename({ type: "interrupt" });
    sendRename({ text: nameInputRef.current?.value ?? "", type: "accept" });
  }, [currentPath, sendRename]);
  // A field put away leaves the keyboard on nothing. A rename called off
  // gives it back to its row, as the Finder does. One written leaves the row
  // being rebuilt under its new name, so the browser itself takes it, which
  // is where an arrow walks the folder from and Return renames again. A
  // press that put the field away has already given it to what was pressed.
  React.useLayoutEffect(() => {
    const refocus = refocusAfterRenameRef.current;
    if (refocus === null || renamingPathOf(renameState)) return;
    refocusAfterRenameRef.current = null;
    const active = document.activeElement;
    if (!active || active === document.body) {
      const root = rootRef.current;
      (
        (refocus === "row"
          ? root?.querySelector<HTMLElement>('[role="option"][tabindex="0"]')
          : null) ?? root
      )?.focus({ preventScroll: true });
    }
  }, [renameState]);
  const renamingPath = renamingPathOf(renameState);
  const renderNameField = React.useCallback(
    (entry: FileSystemEntry, fieldClassName?: string) => {
      if (
        (renameState.phase !== "editing" && renameState.phase !== "saving") ||
        renameState.path !== entry.path
      ) {
        return null;
      }
      return (
        <FileSystemNameField
          className={fieldClassName}
          draft={renameState.draft}
          inputRef={nameInputRef}
          key={renameState.attempt}
          onAccept={(text) => {
            sendRename({ text, type: "accept" });
          }}
          onCancel={() => {
            sendRename({ type: "cancel" });
          }}
          readOnly={renameState.phase === "saving"}
        />
      );
    },
    [renameState, sendRename],
  );
  // Rows pressed and clicked, run by `gestureStep`: one machine for every
  // view and every column, so a press in one column lands a narrowing a
  // click in another left waiting.
  const startRenameRef = React.useRef(startRename);
  React.useLayoutEffect(() => {
    startRenameRef.current = startRename;
  });
  const canRenameRef = React.useRef(canRename);
  React.useLayoutEffect(() => {
    canRenameRef.current = canRename;
  });
  const gestureRef = React.useRef<GestureState>(GESTURE_IDLE);
  const gestureTimerRef = React.useRef<number | undefined>(undefined);
  const gestureInterruptRef = React.useRef<((event: Event) => void) | null>(
    null,
  );
  // What a timer the gesture set sends back in, once it fires.
  const sendGestureLater = React.useRef<(event: GestureEvent) => void>(
    () => {},
  );
  const sendGesture = React.useCallback(
    (event: GestureEvent, order?: () => readonly FileSystemEntry[]) => {
      const previous = gestureRef.current;
      const { effects, state } = gestureStep(previous, event);
      gestureRef.current = state;
      if (state !== previous) {
        window.clearTimeout(gestureTimerRef.current);
        const ms = waitFor(state);
        if (ms !== null) {
          gestureTimerRef.current = window.setTimeout(() => {
            const current = selectionRef.current;
            sendGestureLater.current({
              lead: current.lead,
              selectionSize: selectedPathsOf(current).length,
              type: "timeout",
            });
          }, ms);
        }
        // A key or a scroll calls off a rename the pointer is waiting on,
        // wherever in the window it lands.
        const listens = state.phase !== "idle" && state.after === "rename";
        const interrupt = gestureInterruptRef.current;
        if (!listens && interrupt) {
          window.removeEventListener("keydown", interrupt, true);
          window.removeEventListener("wheel", interrupt, true);
          gestureInterruptRef.current = null;
        } else if (listens && !interrupt) {
          const next = (each: Event) => {
            if (each instanceof KeyboardEvent && isModifierAlone(each)) return;
            sendGestureLater.current({ type: "interrupt" });
          };
          window.addEventListener("keydown", next, true);
          window.addEventListener("wheel", next, true);
          gestureInterruptRef.current = next;
        }
      }
      const { entryOf: lookUp, selectAndPrefetchEntry: select } =
        effectsRef.current;
      for (const effect of effects) {
        const entry = lookUp(effect.path);
        if (!entry) continue;
        if (effect.type === "rename") {
          startRenameRef.current(effect.path);
        } else if (effect.type === "select" && effect.mode) {
          select(entry, { mode: effect.mode, order: order?.() ?? [] });
        } else {
          select(entry);
        }
      }
    },
    [],
  );
  React.useLayoutEffect(() => {
    sendGestureLater.current = sendGesture;
  }, [sendGesture]);
  React.useEffect(
    () => () => {
      window.clearTimeout(gestureTimerRef.current);
      const interrupt = gestureInterruptRef.current;
      if (interrupt) {
        window.removeEventListener("keydown", interrupt, true);
        window.removeEventListener("wheel", interrupt, true);
      }
    },
    [],
  );
  React.useEffect(() => {
    sendGesture({ lead: selectionState.lead, type: "selection" });
  }, [selectionState, sendGesture]);
  // In the icons on a Mac, Shift picks one tile, as ⌘ does, and never a range.
  const shiftPicksOne = view === "icons" && osConventions().files.macSelection;
  const rowPressModeOf = React.useCallback(
    (event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      const mode = selectionModeOf(event);
      return shiftPicksOne && mode === "extend" ? "toggle" : mode;
    },
    [shiftPicksOne],
  );
  const rowGestures = React.useMemo<RowGestures>(
    () => ({
      click: (entry, event, order) => {
        sendGesture(
          {
            detail: event.detail,
            isContextClick: isMacContextClick(event),
            mode: rowPressModeOf(event),
            path: entry.path,
            type: "click",
          },
          order,
        );
      },
      doubleClick: () => {
        sendGesture({ type: "double-click" });
      },
      press: (entry, event, order) => {
        const held = selectedPathsOf(selectionRef.current);
        sendGesture(
          {
            button: event.button,
            isContextClick: isMacContextClick(event),
            isOnName:
              event.target instanceof Element &&
              event.target.closest("[data-file-system-name]") !== null,
            mode: rowPressModeOf(event),
            path: entry.path,
            pointerType: event.pointerType,
            renames: canRenameRef.current,
            selection: { has: held.includes(entry.path), size: held.length },
            type: "press",
          },
          order,
        );
      },
    }),
    [rowPressModeOf, sendGesture],
  );
  // What was typed at one folder says nothing about the next. The columns stay
  // on one `currentPath` while the selection moves through their folders.
  React.useLayoutEffect(() => {
    typeAheadRef.current = NO_TYPE_AHEAD;
  }, [currentPath]);
  const runListingCommand = (command: ListingCommand) => {
    // What is about the folder rather than its rows, so an empty one answers.
    if (command.type === "move-here") {
      if (!onMoveHere) return false;
      onMoveHere();
      return true;
    }
    if (command.type === "new-folder") {
      if (!onNewFolder) return false;
      onNewFolder();
      return true;
    }
    if (command.type === "parent") {
      if (currentPath === "") {
        if (!onLeaveRoot) return false;
        onLeaveRoot();
        return true;
      }
      // The folder left behind is what is selected above it, the way the
      // Finder and File Explorer both go up.
      navigateTo(pathParent(currentPath), currentPath);
      return true;
    }
    if (command.type === "toggle-hidden") {
      setShowHiddenFiles(!showHiddenFiles);
      return true;
    }
    const nav = listingNavRef.current;
    if (!nav) return false;
    const lead = entryOf(selectionRef.current.lead);
    const picked = () =>
      selectedPathsOf(selectionRef.current).flatMap((path) => {
        const each = entryOf(path);
        return each ? [each] : [];
      });
    switch (command.type) {
      case "copy":
      case "copy-path":
      case "cut":
      case "duplicate": {
        const handler = {
          copy: onCopy,
          "copy-path": onCopyPath,
          cut: onCut,
          duplicate: onDuplicate,
        }[command.type];
        const chosen = picked();
        if (!handler || chosen.length === 0) return false;
        handler(chosen);
        return true;
      }
      case "move": {
        const moved = nav.move(command.direction);
        // At the end of the rows with several selected, an arrow leaves the
        // one it is on, on a Mac.
        if (
          moved === true &&
          lead &&
          !command.extend &&
          (command.direction === "up" || command.direction === "down") &&
          osConventions().files.macSelection &&
          selectedPathsOf(selectionRef.current).length > 1
        ) {
          selectAndPrefetchEntry(lead);
          nav.reveal(lead);
          return true;
        }
        if (typeof moved === "boolean") {
          const isOneFile =
            lead?.kind === "file" &&
            selectedPathsOf(selectionRef.current).length === 1;
          const { direction } = command;
          if (
            (direction === "left" || direction === "right") &&
            !command.extend &&
            isOneFile &&
            onArrowBesideFile?.(direction)
          ) {
            return true;
          }
          return moved;
        }
        selectAndPrefetchEntry(
          moved.entry,
          command.extend && moved.order
            ? { mode: shiftPicksOne ? "add" : "extend", order: moved.order }
            : undefined,
        );
        nav.reveal(moved.entry);
        return true;
      }
      case "open":
        if (!lead) return false;
        openEntry(lead);
        return true;
      case "rename":
      case "return":
        if (!lead) return false;
        // Several selected are renamed one at a time or not at all.
        if (selectedPathsOf(selectionRef.current).length > 1) return true;
        if (canRename) {
          startRename(lead.path);
        } else if (command.type === "return") {
          openEntry(lead);
        }
        return true;
      case "select-all":
        selectEntries(
          nav.rows,
          osConventions().files.macSelection
            ? nav.rows.at(view === "icons" ? 0 : -1)
            : undefined,
        );
        return true;
      case "space":
        return true;
      case "trash": {
        const chosen = picked();
        if (!onTrash || chosen.length === 0) return false;
        onTrash(chosen);
        return true;
      }
      case "type-ahead": {
        const { nameOf } = nav;
        const { match, state } = typeAhead({
          char: command.char,
          entries: nav.rows.map((entry) => ({
            entry,
            name: nameOf ? nameOf(entry) : entry.name,
          })),
          now: performance.now(),
          state: typeAheadRef.current,
        });
        typeAheadRef.current = state;
        if (match) {
          selectAndPrefetchEntry(match.entry);
          nav.reveal(match.entry);
        }
        return true;
      }
    }
  };
  React.useLayoutEffect(() => {
    runListingCommandRef.current = runListingCommand;
  });
  const currentEntries = sortedIndex.children.get(currentPath) ?? [];
  const currentFolderName =
    currentPath === "" ? title : pathName(currentPath) || title;
  // Blank while the folder is read, or while a search waits on what is
  // under it with nothing to show yet.
  const isLoadingCurrentFolder =
    (loadingFolders.has(currentPath) ||
      (isSearching && searchResultsPending === true)) &&
    currentEntries.length === 0;
  // A search's matches come from all over, which the columns cannot lay out:
  // they are listed in the table meanwhile, as the Finder lists them.
  const shownView = isSearching && view === "columns" ? "table" : view;
  const currentUnreadable = renderUnreadable?.(currentPath, "pane") ?? null;
  // The table keeps its open folders here, per folder on screen, so
  // returning to the table — or to a previously visited folder — finds
  // them open again.
  const [treeExpansion] = React.useState((): TreeExpansion => {
    const kept = new Map<string, readonly string[]>();
    return {
      get: (path) => kept.get(path),
      set: (path, open) => {
        kept.set(path, open);
      },
    };
  });
  const viewProps: FileSystemViewProps = {
    ...(searchResults?.places ? { searchPlaces: searchResults.places } : {}),
    columnWidth: columnWidthProp,
    currentPath,
    path: standingIn,
    draggable: dragArea.draggable,
    enabledListColumns: listColumns,
    entries: currentEntries,
    grouping,
    index: sortedIndex,
    ...(isBookmarked === undefined ? {} : { isBookmarked }),
    ...(download === undefined ? {} : { download }),
    listColumnWidths,
    loadingFolders,
    menuTargetPath: contextMenuPath,
    dropColumnPath,
    moveFocusWithSelection,
    onColumnWidthChange,
    onExpandFolder: ensureChildren,
    onFolderHover: prefetchChildren,
    onItemContextMenu: onItemContextMenu ? claimContextMenu : undefined,
    onListColumnsChange: setListColumns,
    onListColumnWidthsChange: setListColumnWidths,
    listingNavRef,
    onOpen: openEntry,
    onSelect: selectAndPrefetchEntry,
    onSelectEntries: selectEntries,
    marquee,
    onListedCount: setListedCount,
    onSortColumnClick: chooseSortKey,
    renamingPath,
    renderFileStage,
    renderNameField,
    renderUnreadable,
    rowGestures,
    isSearching,
    selectedEntry,
    selectedPath,
    selection,
    sort,
    treeExpansion,
    ...(openFolders === undefined ? {} : { openFolders, onOpenFolderChange }),
  };
  // ⌘F focuses the toolbar search. The field may be portalled into the host's
  // row, outside the component, so a press with the caret already in it is
  // ours too.
  useFindTarget({
    anchor: rootRef,
    holdsKeyboard: () => document.activeElement === searchInputRef.current,
    openFind: () => {
      setIsSearchExpanded(true);
      searchInputRef.current?.focus();
    },
  });
  const activeViewOption = VIEW_OPTIONS.find((option) => option.value === view);
  // The toolbar's controls, drawn in its own header or, for a host that
  // holds them in a row of its own, portalled there.
  const viewSelect = (
    <Select
      onValueChange={(value) => setView(value as FileSystemView)}
      value={view}
    >
      <SelectTrigger
        aria-label="View"
        className={TOOLBAR_SELECT_TRIGGER_CLASSNAME}
        size="sm"
      >
        <SelectValue>
          {activeViewOption ? (
            <activeViewOption.icon
              className={cn("size-4", VIEW_GLYPH_DIM_CLASSNAME)}
            />
          ) : null}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusListing();
        }}
        position="popper"
      >
        {VIEW_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="flex items-center gap-2">
              <option.icon className="size-4" />
              {option.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const viewTabs = (tabsClassName: string) => (
    <Tabs
      // Arrows on a focused view only move between the views, and Return
      // or Space picks one: switching on every arrow fought the listing
      // for the same keys.
      activationMode="manual"
      className={tabsClassName}
      onValueChange={(value) => setView(value as FileSystemView)}
      value={view}
    >
      {/* A track a shade darker than the muted one, so it reads as a
          well the choices sit in against the toolbar's own tint. */}
      <TabsList className="h-7 rounded-lg bg-foreground/8 p-0.5 before:shadow-xs">
        {VIEW_OPTIONS.map((option) => (
          <ToolbarTooltip key={option.value} label={option.label}>
            <TabsTrigger
              aria-label={`${option.label} view`}
              className={VIEW_TAB_CLASSNAME}
              // Picked, a view hands the keyboard back to the listing,
              // the way the Finder's toolbar never keeps it: the next arrow
              // walks the folder rather than the views.
              onClick={focusListing}
              value={option.value}
            >
              <option.icon className="size-4" />
            </TabsTrigger>
          </ToolbarTooltip>
        ))}
      </TabsList>
    </Tabs>
  );
  const sortMenuProps = {
    group,
    onGroupChange: setGroup,
    onKeyChange: chooseSortKey,
    onShowHiddenFilesChange: setShowHiddenFiles,
    // `some`, not every, so a recent that has gone since is no reason to
    // take the order away.
    options: items.some(
      (item) => item.kind === "file" && item.openedAt !== undefined,
    )
      ? [OPENED_SORT_OPTION, ...SORT_OPTIONS]
      : SORT_OPTIONS,
    showHiddenFiles,
    sort,
  };
  const sortMenu = (
    <FileSystemSortMenu {...sortMenuProps} onClosed={focusListing} />
  );
  // Below 480px, or in a cramped row, the views and sort fold into the
  // host's More menu, which takes them at its head; a host with no More
  // keeps them in the toolbar.
  const isFoldedIntoMore =
    renderHeaderActions !== undefined &&
    (isInRow
      ? isRowCramped
      : headerLayout === "narrow" || headerLayout === "minimal");
  const foldedIntoMore = (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        View
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup
        onValueChange={(value) => setView(value as FileSystemView)}
        value={view}
      >
        {VIEW_OPTIONS.map((option) => (
          <DropdownMenuRadioItem key={option.value} value={option.value}>
            <option.icon className="size-4" />
            {option.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {group === null ? "Sort By" : "Group By"}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-44">
          <FileSystemSortItems {...sortMenuProps} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSeparator />
    </>
  );
  // The field stays open wherever it fits, and below 320px is a button until
  // asked for. Narrow, while it is in use, it takes the room beside it.
  const isSearchFieldOpen = headerLayout !== "minimal" || isSearchExpanded;
  const searchNeedsRoom =
    isSearchFieldOpen &&
    (headerLayout === "minimal" ||
      (headerLayout === "narrow" && (isSearchExpanded || isSearching)));
  const searchField = (
    <FileSystemSearchField
      className={
        isInRow
          ? "w-40 min-w-24"
          : searchNeedsRoom
            ? "min-w-32 flex-1"
            : headerLayout === "full"
              ? "w-56 min-w-32"
              : headerLayout === "compact"
                ? "w-42 min-w-28"
                : "w-40 min-w-24"
      }
      inputRef={searchInputRef}
      isAlwaysOpen={headerLayout !== "minimal"}
      isExpanded={isSearchExpanded}
      kinds={searchKinds}
      offeredKinds={offeredKinds}
      onExpandedChange={setIsSearchExpanded}
      onFocusListing={focusListing}
      onKindsChange={setSearchKinds}
      onLeave={focusListing}
      onValueChange={changeSearch}
      placeholder={
        !isInRow && (headerLayout === "full" || headerLayout === "compact")
          ? `Search ${currentFolderName}`
          : "Search"
      }
      value={searchInput}
    />
  );
  const hostActions = renderHeaderActions
    ? renderHeaderActions(isFoldedIntoMore ? foldedIntoMore : undefined)
    : null;
  // The host's actions go where it put a place for them, which may not be
  // up yet.
  const hostActionsInMenu = toolbarInto?.menu !== undefined;
  // The folder's controls, at the toolbar's right edge as the Finder has
  // them, the search last. In a row, the search opened from its button
  // takes the place of the view and sort beside it while it has the
  // keyboard.
  const isSearchOverControls = isInRow && searchNeedsRoom;
  const toolbarControls = (
    <>
      {isFoldedIntoMore || isSearchOverControls
        ? null
        : headerLayout === "full"
          ? viewTabs("gap-0")
          : viewSelect}
      {isFoldedIntoMore || isSearchOverControls ? null : sortMenu}
      {hostActionsInMenu ? null : hostActions}
      {searchField}
    </>
  );
  // Whether one of the views is drawn, rather than what stands for the
  // folder when it has nothing to show.
  const isViewShown =
    currentUnreadable === null &&
    !isLoadingCurrentFolder &&
    !(currentEntries.length === 0 && emptyState && !isSearching) &&
    !(currentEntries.length === 0 && (view !== "columns" || isSearching));
  return (
    <div
      className={cn(
        // Pressed and double-clicked all over, which as text would select
        // whatever words a quick second click landed on. Fields still take a
        // selection of their own.
        "flex h-[480px] min-h-0 flex-col overflow-hidden rounded-xl border bg-background text-foreground outline-none select-none",
        className,
      )}
      data-find-surface
      data-keyboard-home={keyboardHome ? "1" : undefined}
      data-slot="file-system"
      onClickCapture={dragArea.onClickCapture}
      onContextMenu={(event) => {
        // A row answered it, or a part of the browser with a menu of its own
        // (the list's header) or none (the toolbar).
        if (
          claimedContextMenu.current === event.nativeEvent ||
          event.defaultPrevented
        ) {
          return;
        }
        onItemContextMenu?.(null, event);
      }}
      onDragStart={dragArea.onDragStart}
      onKeyDown={(event) => {
        if (endsTypeAhead(event)) typeAheadRef.current = NO_TYPE_AHEAD;
        // A name being typed is not left for the window's Backspace.
        if (
          isBackspaceBackPress(event, currentOs()) &&
          isTypingAhead(typeAheadRef.current, performance.now())
        ) {
          event.preventDefault();
        }
        // The rows' keys, read here for every view. A press already answered
        // (a menu's own arrows), one from something portalled out of the
        // browser (its menus and dialogs), and one typed into a field are
        // someone else's; so are the view switcher's arrows.
        const target = event.target;
        if (
          event.defaultPrevented ||
          !(target instanceof HTMLElement) ||
          !rootRef.current?.contains(target) ||
          isEditableTarget(target) ||
          target.closest('[role="tablist"], [role="combobox"]')
        ) {
          return;
        }
        const command = listingCommandOf(event, currentOs());
        if (!command) return;
        // On the rows, or on the browser itself (empty space clicked, a name
        // field just put away), every key is the listing's. On the toolbar
        // only the arrows and ⌘A walk the folder, as the Finder's do: Return
        // and Space there press the button, and letters are nobody's.
        const isOnListing =
          target === event.currentTarget ||
          target.closest("[data-file-system-listing]") !== null;
        if (
          !isOnListing &&
          command.type !== "move" &&
          command.type !== "select-all"
        ) {
          return;
        }
        // A space in a name being typed is part of the name, and what the
        // window does with Space (Quick Look, a player) does not hear it.
        const isSpaceInName =
          command.type === "space" &&
          isTypingAhead(typeAheadRef.current, performance.now());
        if (isSpaceInName) event.stopPropagation();
        if (
          runListingCommand(
            isSpaceInName ? { char: " ", type: "type-ahead" } : command,
          )
        ) {
          event.preventDefault();
        }
      }}
      onPointerDown={dragArea.onPointerDown}
      onPointerOver={dragArea.onPointerOver}
      ref={rootRef}
      tabIndex={-1}
    >
      <FileSystemIconSpriteSheet />
      {toolbarInto ? (
        <>
          {toolbarInto.controls &&
            createPortal(
              <div
                className="flex min-w-0 items-center gap-1.5"
                onContextMenu={(event) => {
                  event.preventDefault();
                }}
              >
                {toolbarControls}
              </div>,
              toolbarInto.controls,
            )}
          {toolbarInto.menu && createPortal(hostActions, toolbarInto.menu)}
          {toolbarInto.tail &&
            createPortal(
              <div
                className="flex items-center gap-1"
                onContextMenu={(event) => {
                  event.preventDefault();
                }}
              >
                {renderHeaderPrimary ? renderHeaderPrimary() : null}
              </div>,
              toolbarInto.tail,
            )}
        </>
      ) : (
        <div
          className="relative flex h-12 shrink-0 items-center gap-1.5 border-b bg-muted/40 px-2"
          // The toolbar is not the folder, and nothing is made or acted on here.
          onContextMenu={(event) => {
            event.preventDefault();
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            {headerLayout === "minimal" ? null : (
              <span className="ml-1.5 truncate text-sm font-semibold">
                {currentFolderName}
              </span>
            )}
          </div>
          {renderHeaderPrimary ? renderHeaderPrimary() : null}
          <div className="flex min-w-0 items-center justify-end gap-1.5">
            {toolbarControls}
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          {currentUnreadable !== null ? (
            currentUnreadable
          ) : isLoadingCurrentFolder ? (
            // Blank while the folder is read or a search walks it, and a ring
            // only once that is slow.
            <div
              className="flex size-full items-center justify-center"
              role="status"
            >
              <Spinner
                className="size-5 text-muted-foreground"
                {...(isSearching ? {} : { delay: 1000 })}
              />
            </div>
          ) : currentEntries.length === 0 && emptyState && !isSearching ? (
            <div
              className="flex size-full flex-col items-center justify-center gap-1 px-6 text-center"
              {...{ [FOLLOWS_SLIDE]: 320 }}
            >
              <p className="text-sm font-medium text-foreground">
                {emptyState.title}
              </p>
              <p className="max-w-72 text-sm text-muted-foreground">
                {emptyState.description}
              </p>
            </div>
          ) : currentEntries.length === 0 &&
            isSearching &&
            (searchResults?.asks.length ?? 0) > 0 ? (
            <NothingFoundWithAsks
              asks={searchResults?.asks ?? []}
              onClearSearch={() => {
                clearSearch();
                setIsSearchExpanded(false);
              }}
              label={
                searchInput.trim()
                  ? noResultsFor(searchInput)
                  : "Nothing here is that kind."
              }
              {...(onAllowFolder ? { onAllowFolder } : {})}
              {...(onOpenPrivacySettings ? { onOpenPrivacySettings } : {})}
              {...(onSearchInFolder
                ? {
                    // The search goes on from the folder picked, in the
                    // columns too, whose first column moves there as a walk
                    // moves it.
                    onSearchInFolder: (folder: string) => {
                      setColumnsFrom(normalizeFolderPath(folder));
                      onSearchInFolder(folder);
                    },
                  }
                : {})}
            />
          ) : currentEntries.length === 0 &&
            (view !== "columns" || isSearching) ? (
            <FileSystemEmptyState
              action={
                isSearching
                  ? {
                      label: "Clear search",
                      onPress: () => {
                        clearSearch();
                        setIsSearchExpanded(false);
                      },
                    }
                  : undefined
              }
              label={
                !isSearching
                  ? "This folder is empty"
                  : searchInput.trim()
                    ? noResultsFor(searchInput)
                    : "Nothing here is that kind."
              }
            />
          ) : shownView === "icons" ? (
            <FileSystemIconsView {...viewProps} />
          ) : shownView === "table" ? (
            // Keyed by folder: the folders left open are the folder's own.
            <FileSystemTableView key={currentPath} {...viewProps} />
          ) : shownView === "list" ? (
            // Keyed by folder: a folder walked into starts at its top.
            <FileSystemListView key={currentPath} {...viewProps} />
          ) : (
            <FileSystemColumnsView {...viewProps} />
          )}
        </div>
        {shownView === "list" && listBeside ? (
          <div className="flex shrink-0" {...{ [FOLLOWS_SLIDE]: "end" }}>
            {listBeside}
          </div>
        ) : null}
      </div>
      {currentUnreadable === null ? (
        <FileSystemStatusBar
          count={
            shownView === "table" && isViewShown && listedCount !== null
              ? listedCount
              : (
                  sortedIndex.children.get(
                    shownView === "columns" && selectedPath !== null
                      ? pathParent(selectedPath)
                      : currentPath,
                  ) ?? []
                ).length
          }
          // Search results are from every folder under this one, and so
          // from any disk mounted there.
          freeSpace={isSearching ? undefined : freeSpace}
          isPending={
            isLoadingCurrentFolder ||
            (isSearching && searchResultsPending === true)
          }
          partialFolder={partialFolder}
          selected={selectedPaths.length}
        />
      ) : null}
    </div>
  );
}
// Dark mode's muted foreground is a translucent white, and each of a view
// glyph's frame and dividers composites on its own, so the crossings paint
// twice and read brighter than the strokes. An opaque white faded as one layer
// paints every pixel once at the same strength.
const VIEW_GLYPH_DIM_CLASSNAME = "dark:text-foreground dark:opacity-60";
// The selected layout in the view switcher stands raised on the 28px track in
// the card's fill, with the tab trigger's own dark border cleared. The
// unselected glyphs dim as one layer, as above.
const VIEW_TAB_CLASSNAME =
  "h-6 grow-0 rounded-md px-2.5 text-muted-foreground data-[state=active]:text-foreground sm:h-6 dark:data-[state=active]:border-transparent dark:not-data-[state=active]:[&_svg]:text-foreground dark:not-data-[state=active]:[&_svg]:opacity-60";
// How much of the toolbar the folder's width has room for, widest first.
type ToolbarLayout = "full" | "compact" | "narrow" | "minimal";

/** Every page of a folder's listing, each handed on as it arrives. */
async function loadAllPages(
  loadChildren: NonNullable<FileSystemProps["loadChildren"]>,
  path: string,
  onItems: (items: FileSystemItem[]) => void,
) {
  let cursor: null | string = null;
  do {
    const result = await loadChildren({ cursor, path });
    if (result.items.length > 0) {
      onItems(result.items);
    }
    cursor = result.nextCursor ?? null;
  } while (cursor);
}
// How long after a picture is picked the pictures beside it start loading:
// long enough for the picked one's own load to go first, and short of the
// next press of a repeating arrow.
const PRELOAD_AFTER_MS = 50;
