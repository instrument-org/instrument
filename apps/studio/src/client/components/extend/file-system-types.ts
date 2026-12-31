import * as React from "react";
import type { SelectionMode } from "./file-system-selection";

export type FileSystemFileItem = {
  contentType?: string;
  createdAt?: string;
  /**
   * The name shown, where it differs from the one in the path: an app without
   * its `.app`. Renaming still starts from the whole name.
   */
  displayName?: string;
  etag?: string;
  /**
   * Kept on this computer by name only, its contents in the cloud until it is
   * opened: drawn with a cloud and no picture, which would download it.
   */
  inCloud?: boolean;
  /** Original object key (S3/R2). Defaults to `path`. */
  key?: string;
  kind: "file";
  metadata?: Record<string, string>;
  name?: string;
  parentPath?: string;
  /** Display/canonical path, e.g. `"invoices/2026/jan.pdf"`. */
  path: string;
  /**
   * Thumbnail aspect ratio (width / height). Left out, a preview image is
   * drawn in its own shape once it has loaded, and a portrait page until then
   * or when there is no image.
   */
  previewAspectRatio?: number;
  /** Externally generated thumbnail. The component never renders documents itself. */
  previewImageUrl?: null | string;
  /**
   * Whether the preview is an icon (an app's) rather than a picture of the
   * file's contents: drawn bare, as the system draws it, not on a page.
   */
  previewIsIcon?: boolean;
  /**
   * Externally generated page thumbnails (first entry is the cover). When a
   * file has more than one page, large thumbnails show a hover pager.
   */
  previewImageUrls?: null | string[];
  /**
   * When the person last opened this file, for a list that is a log of what
   * they opened rather than a folder. Sortable, and nothing else: a file's own
   * dates say when it was made and changed, which is a different question and
   * often a different answer.
   */
  openedAt?: string;
  /**
   * How far along the thing is while it is still being made or downloaded,
   * 0 to 1 (a zip extracting into it, a file coming from iCloud). Its glyph
   * shows a ring that fills as it goes.
   */
  progress?: number;
  size?: number;
  /** Set while the title the file may give itself is being read, which leaves its words out of the List for that moment. */
  isTitleUnread?: boolean;
  /** The title the file gives itself (a page's `<title>`), which the List leads with. */
  title?: string;
  /** The Kind column's text, where the system names it: "Application". */
  typeName?: string;
  updatedAt?: string;
  url?: string;
};
export type FileSystemItem = FileSystemFileItem | FileSystemFolderItem;

/** The kinds a search is narrowed to, as a caller matches them: folders, and files by extension (lowercase, no dot). */
export type SearchKinds = { extensions: string[]; folders: boolean };
/** The table's columns beside Name, each optional. */
export type FileSystemListColumn =
  | "createdAt"
  // Shown only while a search lists its matches, which come from all over.
  | "folder"
  | "kind"
  | "size"
  | "updatedAt";
export type FileSystemProps = {
  className?: string;
  /** Whether the screen showing the browser is worked from it, so the keyboard lands on it as the screen comes up (`keyboard-home.ts`). */
  keyboardHome?: boolean;
  /**
   * How wide the columns view's columns are, in px, when the caller holds
   * it. Left out, the browser keeps its own, which lasts as long as this
   * instance of it does.
   */
  columnWidth?: number;
  /**
   * The item a context menu is open on, or a drop is aimed at, by path. It
   * is outlined rather than selected, the way the Finder marks what its menu
   * acts on.
   */
  contextMenuPath?: null | string;
  /**
   * In the columns, the folder whose column a drop is aimed at, by path,
   * outlined the way the Finder outlines the column it drops into.
   */
  dropColumnPath?: null | string;
  /** Folder prefix to open initially, e.g. `"invoices/"`, when the caller does not hold `path`. */
  defaultPath?: string;
  /**
   * The folders the list shows opened in place, by path, when the caller
   * holds the answer. Left out, the browser keeps its own for each folder it
   * stands in, for as long as it is mounted.
   */
  openFolders?: ReadonlySet<string>;
  /** What the toolbar search opens with typed in it, when the caller does not hold `search`. */
  defaultSearch?: string;
  /** The item selected on opening, by path, e.g. `"invoices/march.pdf"`. */
  defaultSelectedPath?: string;
  defaultView?: FileSystemView;
  /**
   * What the browser says when there is nothing to list and nothing is
   * searched or filtered, in every view: a list with nothing in it yet,
   * which a plain "This folder is empty" would misdescribe. Left out, an
   * empty folder says that.
   */
  emptyState?: { description: string; title: string };
  /**
   * That the folder on screen has more than `items` lists: how many it has,
   * and where the rest are seen. Said in the status bar, which counts the
   * listed ones as the most recent.
   */
  partialFolder?: {
    action: { label: string; onPress: () => void };
    total: number;
  };
  /**
   * How many bytes are free on the disk the folder is on, said after the
   * count in the status bar as the Finder says it. Left out, the status bar
   * says only the count. Null while the disk is being asked, when it says
   * neither, so the count lands where it stays.
   */
  freeSpace?: null | number;
  /**
   * Where an item lives on this computer, for dragging it out of the window
   * and into another app the way a row in the Finder drags. Left out, nothing
   * drags; an item it names nothing for does not either.
   */
  getHostPath?: (item: FileSystemItem) => string | undefined;
  /**
   * Whether an item is kept as a bookmark, which puts a star at the front of
   * its name in every view, in the name's own line, so nothing after it moves.
   */
  isBookmarked?: (item: FileSystemItem) => boolean;
  /**
   * Asks for the download of a file kept on this computer by name only, from
   * the cloud drawn after its name in every view. Left out, the cloud is only
   * a mark.
   */
  download?: (item: FileSystemItem) => void;
  /**
   * What the rows are grouped by, when the caller holds it; null for none.
   * Left out, the browser keeps its own, ungrouped at first.
   */
  group?: FileSystemGroupKey | null;
  /** Flat manifest. Folders are optional; missing prefixes are inferred from file paths. */
  items: FileSystemItem[];
  /**
   * The table's columns beside Name, when the caller holds them. Left out,
   * the browser keeps its own: Date Modified, Size and Kind.
   */
  listColumns?: FileSystemListColumn[];
  /**
   * The widths of the table's columns beside Name, in px, as dragged at
   * their headers, when the caller holds them. A column left out is at its
   * own default.
   */
  listColumnWidths?: Partial<Record<FileSystemListColumn, number>>;
  /**
   * Folders whose entries the caller is still reading into `items`, by path.
   * Each reads as loading rather than empty until it leaves the set.
   */
  pendingFolders?: ReadonlySet<string>;
  /**
   * Folders whose entries the caller already follows into `items`, by path.
   * `loadChildren` is asked only for the others, so a folder the caller lets
   * go of is asked for again when it is next wanted.
   */
  followedFolders?: ReadonlySet<string>;
  /** Lazily fetch children for folders with `hasChildren` and no loaded entries. */
  loadChildren?: (
    args: FileSystemLoadChildrenArgs,
  ) => Promise<FileSystemLoadChildrenResult>;
  /**
   * A folder the pointer is resting on, whose contents may be wanted next:
   * read ahead so opening it in place finds them already here.
   */
  prefetchChildren?: (folderPath: string) => void;
  /**
   * Whether the selection takes the keyboard with it as it moves. False while
   * something outside holds focus and walks the selection from there, so the
   * rows never pull focus out of it.
   */
  moveFocusWithSelection?: boolean;
  onColumnWidthChange?: (columnWidth: number) => void;
  /**
   * The paths of what is selected, to the clipboard, by the system's key for
   * it: ⌥⌘C on the Mac, Ctrl+Shift+C on Windows. Left out, the key is
   * nobody's here.
   */
  onCopyPath?: (items: FileSystemItem[]) => void;
  /** What is selected, to move at the next paste. */
  onCut?: (items: FileSystemItem[]) => void;
  /** What the clipboard has, moved into the folder the keyboard is in. */
  onMoveHere?: () => void;
  /**
   * What is selected, to the clipboard as the files themselves, by ⌘C (Ctrl+C
   * off the Mac). Left out, the key is nobody's here.
   */
  onCopy?: (items: FileSystemItem[]) => void;
  /**
   * A copy of what is selected beside it, by ⌘D on the Mac. Left out, the
   * key is nobody's here.
   */
  onDuplicate?: (items: FileSystemItem[]) => void;
  /** Opens a file (a double-click, ⌘O), with its resolved URL where it has one. Left out, nothing opens. */
  onFileOpen?: (file: FileSystemFileItem, url: null | string) => void;
  /**
   * Right-click, for a menu of what can be done to what it landed on. `null`
   * is the folder's own empty space, which every view reports the same way so
   * one menu can serve them all.
   */
  onItemContextMenu?: (
    item: FileSystemItem | null,
    event: React.MouseEvent,
  ) => void;
  onListColumnsChange?: (columns: FileSystemListColumn[]) => void;
  onListColumnWidthsChange?: (
    widths: Partial<Record<FileSystemListColumn, number>>,
  ) => void;
  /**
   * The folder above the browser's root asked for, by ⌘↑ or Alt+↑ at the top
   * of the tree: the page re-roots there. Left out, the top is as far up as
   * the keys go.
   */
  onLeaveRoot?: () => void;
  /**
   * ← or → on the one file selected, where the view has nowhere to go that
   * way: for what shows the file beside the folder. True when it took the
   * press; left out, or false, the press is the view's alone.
   */
  onArrowBesideFile?: (direction: "left" | "right") => boolean;
  /**
   * A new folder asked for by ⇧⌘N or Ctrl+Shift+N, made by the page in the
   * folder on screen. Left out, the key is nobody's here.
   */
  onNewFolder?: () => void;
  /**
   * Several selected opened at once, by a double-click or ⌘O on one of them.
   * Left out, each file among them opens as `onFileOpen` would, and the
   * folders are left where they are.
   */
  onOpenSeveral?: (items: FileSystemItem[]) => void;
  /**
   * Called with the folder the browser lists from whenever it changes: its
   * folder, or in the columns the first of them.
   */
  onPathChange?: (path: string) => void;
  /**
   * The browser walked to a folder: a double-click, ⌘↓, up a folder with
   * the folder left selected in the one above. A caller holding `path` moves
   * it there; the browser clears its search and selection for the walk
   * without reporting either, since the walk is what changed.
   */
  onWalk?: (path: string, select: null | string) => void;
  /**
   * A new name typed over an item where it sits, to be written. Return on the
   * item, a second slow click on its name, or `startRename` opens the field;
   * left out, nothing renames. A rejected promise opens the field again with
   * what was typed, so a name that could not be used is not lost.
   */
  onRenameCommit?: (item: FileSystemItem, name: string) => Promise<void> | void;
  /** Whether an item's name can be changed at all; left out, every one can. */
  canRenameItem?: (item: FileSystemItem) => boolean;
  /** A folder opened or closed in place in the list, by its path. */
  onOpenFolderChange?: (path: string, open: boolean) => void;
  /** The search field's text changed, typed or cleared, or emptied by walking to a folder. */
  onSearchChange?: (search: string) => void;
  /**
   * The selection moved. `item` is the one of it the keyboard is on, the last
   * picked; `items` is all of it, several after a ⌘- or Shift-click.
   */
  onSelectionChange?: (
    item: FileSystemItem | null,
    items: FileSystemItem[],
  ) => void;
  onShowHiddenFilesChange?: (showHiddenFiles: boolean) => void;
  onGroupChange?: (group: FileSystemGroupKey | null) => void;
  onSortChange?: (sort: FileSystemSortState) => void;
  /**
   * What is selected, to the Trash, by the platform's key for it: ⌘⌫ on the
   * Mac, Delete elsewhere. Left out, the key is nobody's here.
   */
  onTrash?: (items: FileSystemItem[]) => void;
  onViewChange?: (view: FileSystemView) => void;
  /**
   * What stands beside the List's rows, under the toolbar: a preview of what
   * is selected. Drawn in the List alone.
   */
  listBeside?: React.ReactNode;
  /** What the columns view shows in its preview pane for a selected file, when something other than its icon; `playable` in the pane of one file, where a video can play. */
  renderFileStage?: (
    file: FileSystemFileItem,
    options?: { playable?: boolean },
  ) => React.ReactNode;
  /** The host's primary action, drawn after the folder's name and before the view switcher. */
  renderHeaderPrimary?: () => React.ReactNode;
  /**
   * Controls drawn among the toolbar's own, between sort and the search: the
   * host's More menu. Below 480px the views and sort fold into it as `folded`,
   * menu items for the head of that menu.
   */
  renderHeaderActions?: (folded?: React.ReactNode) => React.ReactNode;
  /**
   * Where the toolbar's controls go instead of a header of their own, in a
   * tab's row: `controls` takes the view, sort, the host's actions and the
   * search, `menu`, where given, the host's actions in their place, and
   * `tail` the host's primary action. In a row the view is one button with
   * a menu and nothing folds into More; the search folds to its icon when
   * the row is narrow.
   */
  toolbarInto?: {
    controls: HTMLElement | null;
    menu?: HTMLElement | null;
    tail?: HTMLElement | null;
  };
  /**
   * What stands where a folder's contents would, for a folder the caller
   * cannot list (the system refused the read), given the folder; null for one
   * it can. A `pane` is the whole of the browser below the toolbar for the
   * folder on screen, in every view, and a column's place for a folder opened
   * beside it in the columns. `inline` is one line of text under a folder
   * opened in place in the list.
   */
  renderUnreadable?: (
    folderPath: string,
    place: "inline" | "pane",
  ) => React.ReactNode;
  /**
   * The folder the browser stands in, as a prefix, when the caller holds it:
   * the caller moves it on `onWalk`. In the columns, selecting a folder or
   * something in another column is standing there too, so the caller holding
   * the selection moves `path` with it; the first column stays where the
   * browser last walked to, as long as `path` is under it.
   */
  path?: string;
  /** What the toolbar search says, when the caller holds it, changed through `onSearchChange`. */
  search?: string;
  /**
   * What a search found under the folder the browser lists from, as items
   * with paths the way `items` has them, which the search matches again as
   * it is typed; and `asks`, the folders it stepped over that the person can
   * let it into, named when nothing is found, each by its path the way
   * `items` has them and by `hostPath`: `refused` when the system said no,
   * `searchIn` when the search just moves into it. Left out, a search
   * matches what is listed.
   */
  searchResults?: {
    asks: ReadonlyArray<{
      hostPath: string;
      name: string;
      path: string;
      refused?: boolean;
      searchIn?: boolean;
    }>;
    items: readonly FileSystemItem[];
    /**
     * The places under the folder searched that the Folder column names the
     * way the sidebar does (iCloud Drive), by path the way `items` has them.
     */
    places?: readonly SearchPlace[];
  };
  /** Called to let the search into a folder it stepped over, by its `hostPath`; the search reads again once it settles. */
  onAllowFolder?: (hostPath: string) => Promise<unknown>;
  /** Called to open the system's privacy settings, for a folder it refused. */
  onOpenPrivacySettings?: () => void;
  /**
   * Called to search again inside a folder the search stepped over, by its
   * path the way `items` has them.
   */
  onSearchInFolder?: (folderPath: string) => void;
  /**
   * Whether `searchResults` is still being read, which a search with nothing
   * found yet shows as a spinner and the status bar as no count. Left out
   * with `searchResults`, the caller reads nothing for a search.
   */
  searchResultsPending?: boolean;
  /**
   * Called as the kinds a search is narrowed to change, with them as the
   * caller can match them: folders, and files by extension (lowercase, no
   * dot); null for every kind.
   */
  onSearchKindsChange?: (kinds: SearchKinds | null) => void;
  /**
   * The selected item's path, when the caller holds it. Left out, the browser
   * keeps its own; given, the caller can put the selection on something it
   * just made or renamed, the way the Finder leaves the new thing selected.
   */
  selectedPath?: null | string;
  /**
   * Whether dotfiles are listed, when the caller holds the answer. Left out,
   * the browser keeps its own, which lasts as long as this instance of it does.
   */
  showHiddenFiles?: boolean;
  /**
   * The order the rows are in, when the caller holds it. Left out, the
   * browser keeps its own, opening by name ascending.
   */
  sort?: FileSystemSortState;
  /** What a caller can ask of the browser itself. */
  ref?: React.Ref<FileSystemHandle>;
  /** Label for the root folder. */
  title?: string;
  view?: FileSystemView;
};
export type FileSystemHandle = {
  /**
   * Type over this item's name where it sits, by path. An item not listed yet
   * (a folder just made, before the re-read that lists it) opens its field
   * once it is, unless the person does something else first.
   */
  startRename: (path: string) => void;
  /** Exactly these selected, by path, the first the one the keyboard is on. */
  select: (paths: readonly string[]) => void;
  /**
   * The row on screen the Finder selects once these go: the first after the
   * last of them, or null when they were the last.
   */
  rowAfter: (paths: readonly string[]) => null | string;
  /** These paths in the order their rows are listed, any with no row last. */
  inRowOrder: (paths: readonly string[]) => string[];
  /** The rows just after and before one, by path, in the order the arrows walk them. */
  rowsBeside: (path: string) => readonly FileSystemEntry[];
  /** The keyboard onto the row it is on, as a click on it would put it. */
  focusSelection: () => void;
  /** The selection one row up or down, as the arrow walks it; false where it did not move. */
  step: (direction: "down" | "up") => boolean;
  /** Whether a name is being typed at the rows, so a space now is part of it. */
  isTypingAhead: () => boolean;
};
export type FileSystemView = "columns" | "icons" | "list" | "table";
export type FileEntry = FileSystemFileItem & {
  key: string;
  name: string;
  parentPath: string;
};
export type FileSystemEntry = FileEntry | FolderEntry;
type FileSystemFolderItem = {
  createdAt?: string;
  /** A picture drawn in place of the folder glyph, for a folder with its own icon. */
  glyphSrc?: string;
  /** Set when children exist but are not in `items` yet; enables `loadChildren`. */
  hasChildren?: boolean;
  kind: "folder";
  metadata?: Record<string, string>;
  name?: string;
  parentPath?: string;
  /** Folder prefix, e.g. `"invoices/2026/"`. A trailing slash is added when missing. */
  path: string;
  /**
   * How far along the thing is while it is still being made or downloaded,
   * 0 to 1 (a zip extracting into it, a file coming from iCloud). Its glyph
   * shows a ring that fills as it goes.
   */
  progress?: number;
  updatedAt?: string;
};
export type FileSystemIndex = {
  children: Map<string, FileSystemEntry[]>;
  files: Map<string, FileEntry>;
  folders: Map<string, FolderEntry>;
};
type FileSystemLoadChildrenArgs = {
  cursor: null | string;
  path: string;
};
type FileSystemLoadChildrenResult = {
  items: FileSystemItem[];
  nextCursor?: null | string;
};
export type FolderEntry = FileSystemFolderItem & {
  name: string;
  parentPath: string;
};
/** A press or key that adds to the selection, and the order the view draws its rows in. */
export type SelectionGesture = {
  mode: SelectionMode;
  order: readonly FileSystemEntry[];
};
/** What a view's dragged box tells the browser, which owns the selection. */
export type MarqueeControl = {
  /**
   * A box began, with the modifier its press carried. It adds to or flips
   * the selection standing now, unless that is in rows the box cannot reach
   * (`order`, as another of the columns), when it starts from nothing.
   */
  begin: (mode: null | SelectionMode, order: null | readonly string[]) => void;
  /** What the box touches now, in the order the view draws it. */
  touch: (paths: readonly string[]) => void;
};
export type FileSystemSortKey =
  | "createdAt"
  | "kind"
  | "name"
  // Offered only by a list whose items carry `openedAt` (OPENED_SORT_OPTION),
  // which opens in it.
  | "openedAt"
  | "size"
  | "updatedAt";
export type FileSystemSortState = {
  direction: "asc" | "desc";
  key: FileSystemSortKey;
};
/**
 * What a folder's rows can be grouped by, as the Finder groups them. The
 * Finder's other choices need what the browser is not told: each file's
 * application, its tags, when it was added. Its Name groups nothing.
 */
export type FileSystemGroupKey = "createdAt" | "kind" | "size" | "updatedAt";
/** A place the sidebar names, under the folder a search started from. */
export type SearchPlace = { name: string; path: string };
