import { cn, commandKeyHeld, isMacOS } from "@/client/lib/utils";
import { CloudArrowDownIcon } from "@phosphor-icons/react/CloudArrowDown";
import { StarIcon } from "@phosphor-icons/react/Star";
import * as React from "react";
import type { ListingDirection } from "./file-system-keys";
import type { SelectionMode } from "./file-system-selection";

import type {
  FileSystemEntry,
  FileSystemIndex,
  FileSystemItem,
  FileSystemListColumn,
  FileSystemProps,
  FileSystemSortKey,
  FileSystemSortState,
  MarqueeControl,
  SearchPlace,
  SelectionGesture,
} from "./file-system-types";
import type { Grouping } from "./file-system-grouping";

/**
 * The modifier a click or an arrow carries that adds to the selection rather
 * than replacing it: Shift reaches, and ⌘ (Ctrl off the Mac) picks one more.
 */
export function selectionModeOf(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): null | SelectionMode {
  if (event.shiftKey) return "extend";
  if (commandKeyHeld(event)) return "toggle";
  return null;
}
/** A Control-click, which on a Mac is the right click and selects nothing. */
export function isMacContextClick(event: { ctrlKey: boolean }) {
  return event.ctrlKey && isMacOS();
}
/**
 * The star a bookmarked file or folder wears at the front of its name, as the
 * Finder puts a tag there: the filled yellow of a starred chat.
 */
export function BookmarkedMark({ className }: { className?: string }) {
  return (
    <StarIcon
      aria-label="Bookmarked"
      className={cn("shrink-0 text-warning-500", className)}
      role="img"
      weight="fill"
    />
  );
}

/**
 * The cloud after the name of a file kept on this computer by name only, where
 * the Finder draws it, and like the Finder's a control that downloads it. It
 * sits inside the row's own button, so it takes the pointer only and stops
 * the press from reaching the row; the keyboard opens the file, which
 * downloads it too.
 */
export function NotDownloadedMark({
  className,
  download,
}: {
  className?: string;
  download?: () => void;
}) {
  const icon = (
    <CloudArrowDownIcon
      aria-label="Not downloaded"
      className={cn("shrink-0 text-muted-foreground", className)}
      role="img"
    />
  );
  if (download === undefined) {
    return icon;
  }
  return (
    <span
      aria-label="Download"
      className="inline-flex shrink-0 self-center hover:[&>svg]:text-foreground"
      onClick={(event) => {
        event.stopPropagation();
        download();
      }}
      onDoubleClick={(event) => {
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      role="button"
      tabIndex={-1}
      title="Download"
    >
      {icon}
    </span>
  );
}

/** Whether an entry is a file kept on this computer by name only. */
export function isNotDownloaded(entry: { inCloud?: boolean; kind: string }) {
  return entry.kind === "file" && entry.inCloud === true;
}

/** The folders open in the list, by the folder on screen they were open in. */
export type TreeExpansion = {
  get: (path: string) => readonly string[] | undefined;
  set: (path: string, open: readonly string[]) => void;
};

export type FileSystemViewProps = {
  /** The places a search's Folder column names; see `searchResults.places`. */
  searchPlaces?: readonly SearchPlace[];
  columnWidth?: number;
  currentPath: string;
  /** The folder the browser stands in: in the columns, where the trail goes when nothing selected takes it further. */
  path: string;
  /**
   * Whether a row drags out of the window. The gesture is on the browser
   * itself; a row only has to say it is a thing that drags, and name itself
   * by its path so the gesture can find what was picked up.
   */
  draggable: boolean;
  enabledListColumns: FileSystemListColumn[];
  entries: FileSystemEntry[];
  /** Each row's group, where the rows are grouped: headings go between groups. */
  grouping: Grouping | null;
  index: FileSystemIndex;
  /** Whether an entry wears the bookmark star before its name (`BookmarkedMark`). */
  isBookmarked?: (entry: FileSystemEntry) => boolean;
  /** Asks for the download of a file kept by name only, from the cloud after its name (`NotDownloadedMark`). */
  download?: (entry: FileSystemEntry) => void;
  listColumnWidths: Partial<Record<FileSystemListColumn, number>>;
  loadingFolders: Set<string>;
  /** The row a context menu is open on, outlined rather than selected. */
  menuTargetPath: null | string;
  /** The column a drop is aimed at, in the columns (`dropColumnPath`). */
  dropColumnPath: null | string;
  moveFocusWithSelection: boolean;
  onColumnWidthChange?: (columnWidth: number) => void;
  /** A folder opened in place in the list, whose contents are needed now. */
  onExpandFolder: (folderPath: string) => void;
  /** A folder the pointer rests on, whose contents may be wanted next. */
  onFolderHover?: (folderPath: string) => void;
  onItemContextMenu?: (item: FileSystemItem, event: React.MouseEvent) => void;
  onListColumnsChange: (columns: FileSystemListColumn[]) => void;
  onListColumnWidthsChange: (
    widths: Partial<Record<FileSystemListColumn, number>>,
  ) => void;
  /** Where the view says how its rows are walked, for the keys the browser reads. */
  listingNavRef: React.RefObject<ListingNav | null>;
  onOpen: (entry: FileSystemEntry) => void;
  /** Selects the entry alone, or adds to the selection with a gesture. */
  onSelect: (entry: FileSystemEntry | null, gesture?: SelectionGesture) => void;
  /** Selects exactly these, keeping the keyboard on the one it is on when it is among them. */
  onSelectEntries: (entries: readonly FileSystemEntry[]) => void;
  /** Where a box dragged across the rows says what it touches. */
  marquee: MarqueeControl;
  /** How many items the list draws, those in folders opened in place included. */
  onListedCount: (count: number) => void;
  onSortColumnClick: (key: FileSystemSortKey) => void;
  /** The row whose name is being typed over, which draws `renderNameField` in place of its name. */
  renamingPath: null | string;
  renderFileStage?: FileSystemProps["renderFileStage"];
  /** The name field for the row being renamed, with the view's own spacing. */
  renderNameField: RenderNameField;
  renderUnreadable?: FileSystemProps["renderUnreadable"];
  /** What every row's press, click and double-click go through. */
  rowGestures: RowGestures;
  /** Whether a search (words or a kind) is on, which lists its matches flat. */
  isSearching: boolean;
  /** The one of the selection the keyboard is on, the last picked. */
  selectedEntry: FileSystemEntry | null;
  selectedPath: null | string;
  /** Everything selected, the keyboard's one among it. */
  selection: ReadonlySet<string>;
  sort: FileSystemSortState;
  /** The list's open folders per folder on screen, surviving view switches. */
  treeExpansion: TreeExpansion;
  /** The caller's open folders, which take the place of `treeExpansion`'s. */
  openFolders?: ReadonlySet<string>;
  onOpenFolderChange?: (path: string, open: boolean) => void;
};
/** How a view's rows are walked by the keys the browser reads (`listingCommandOf`). */
export type ListingNav = {
  /**
   * Where an arrow goes: a row, with the order a Shift-arrow reaches along
   * (null where it does not reach, as across columns); true for a step the
   * view took itself (a folder opened or closed in place); false for none.
   */
  move: (
    direction: ListingDirection,
  ) =>
    | boolean
    | { entry: FileSystemEntry; order: null | readonly FileSystemEntry[] };
  /** The words type-ahead matches a row by, where they are not its name. */
  nameOf?: (entry: FileSystemEntry) => string;
  /** The keyboard onto the row the selection landed on, once it is drawn. */
  reveal: (entry: FileSystemEntry) => void;
  /** The rows the keys walk, in order: ⌘A takes them, letters search them. */
  rows: readonly FileSystemEntry[];
};
export type RenderNameField = (
  entry: FileSystemEntry,
  className?: string,
) => React.ReactNode;
/** A row's pointer, handed to the browser's one gesture machine with the order the view draws its rows in. */
export type RowGestures = {
  click: (
    entry: FileSystemEntry,
    event: React.MouseEvent,
    order: () => readonly FileSystemEntry[],
  ) => void;
  doubleClick: () => void;
  press: (
    entry: FileSystemEntry,
    event: React.PointerEvent,
    order: () => readonly FileSystemEntry[],
  ) => void;
};
// The selection: the app's accent, solid, with the row's text in white over
// it, the way the Finder fills one with the system's. A key folder's mark is
// the accent too, so it turns white with the text. In a window without the
// keyboard it is gray with the row's own text, as the Finder's is.
export const SELECTED_ROW_CLASSNAME =
  "bg-brand-500 text-white in-data-window-inactive:bg-foreground/12 in-data-window-inactive:text-foreground [&_[data-key-mark]]:brightness-0 [&_[data-key-mark]]:invert in-data-window-inactive:[&_[data-key-mark]]:filter-none";
// What reads as secondary on a row (dates, sizes, the chevron), over the
// selection or off it.
export const SELECTED_ROW_SECONDARY_CLASSNAME =
  "text-white/80 in-data-window-inactive:text-muted-foreground";
// What a context menu is open on: outlined, not selected.
export const MENU_TARGET_CLASSNAME = "ring-2 ring-brand-500 ring-inset";
