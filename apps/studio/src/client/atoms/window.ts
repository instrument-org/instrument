import { type ChosenItem } from "@/shared/drafts";
import type {
  FileSystemListColumn,
  FileSystemGroupKey,
  FileSystemSortState,
} from "@/client/components/extend/file-system-types";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { atom } from "jotai";

import { keptAtom } from "@/client/lib/kept-state";

/**
 * The width of the card the window's tabs are drawn in, in layout px, as
 * last measured. An atom rather than the window's own state, since it
 * changes every frame a rail slides beside the card, and only the rails'
 * bounds and the pages placed in it read it.
 */
export const rowWidthAtom = atom(0);

/**
 * The width the sidebar takes in the layout beside that card, in layout px,
 * measured with the card: the two add up to the width they share, whatever
 * width the sidebar is drawn at or sliding through.
 */
export const sidebarLayoutWidthAtom = atom(0);

/** The width the side panel takes in the layout at the card's other edge, measured the same way. */
export const sidePanelLayoutWidthAtom = atom(0);

/** The files cut in this window, by host path: a paste of exactly these moves them. */
export const filesCutAtom = atom<readonly string[]>([]);

/**
 * What a screen shows, in the terms the conversation is told it; see
 * `TabSurface.view`.
 */
export type ScreenView = Omit<
  SessionMessageDataPart.ViewContextDataPart,
  "page" | "url"
>;

/** A Finder's folder and what is selected in it, by host path. */
export interface FinderShown {
  folder: string;
  selected: ChosenItem[];
}

/** The places the rail at the window's edge switches between: the chat, the files, the browser, and the apps. */
export type AppPlace = "apps" | "browser" | "chat" | "files";

/** A file the window can open in a tab: where it is on the computer, which is the tab's identity. */
export interface FileTab {
  hostPath: string;
  name: string;
}

/** The route a chat's screen is at, followed by the chat's id. */
export const CHATS_HREF = "/chats";

type FilesLayout = "columns" | "icons" | "list" | "table";

const FILES_LAYOUTS: readonly unknown[] = ["columns", "icons", "list", "table"];

/** A kept layout this build draws, or the columns for one it does not (an earlier build's "gallery"). */
const keptLayout = (value: unknown): FilesLayout =>
  FILES_LAYOUTS.includes(value) ? (value as FilesLayout) : "columns";

/**
 * The layout last chosen anywhere: what a folder with no layout of its own
 * opens in when arrived at directly, a new tab's first folder among them.
 * Walking from folder to folder keeps whatever layout is on screen instead,
 * the way a Finder window does.
 */
export const computerViewAtom = keptAtom<FilesLayout>(
  "view",
  "computer-view.v2",
  "columns",
  keptLayout,
);

/** Off by default, the way every file browser starts: a folder of dotfiles is a folder whose own contents are harder to find. */
export const computerHiddenFilesAtom = keptAtom<boolean>(
  "view",
  "computer-hidden-files.v1",
  false,
);

/**
 * The layout, order and grouping each folder was last set to by hand, by
 * where it is on the computer, the way the Finder keeps them with the
 * folder. The order and grouping hold however the folder is reached; the
 * layout only when it is arrived at directly, since walking keeps the tab's
 * own. All are kept whenever any is set, and walking into a folder sets
 * none. The recents are kept under their root.
 */
export const computerFolderViewsAtom = keptAtom<
  Record<string, ComputerFolderView>
>("view", "computer-folder-views.v2", {}, (value, initial) =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, ComputerFolderView>).map(
          ([place, kept]) => [place, { ...kept, view: keptLayout(kept.view) }],
        ),
      )
    : initial,
);

/**
 * The folders opened in place in the list, by where each is on the
 * computer, newest last. One set for every Finder, the way the Finder keeps
 * them: a folder stands open wherever a list shows it, in any tab or window,
 * reached any way, until it is closed.
 */
export const computerOpenFoldersAtom = keptAtom<string[]>(
  "view",
  "computer-open-folders.v1",
  [],
);

export interface ComputerFolderView {
  /** Absent for a folder last set before grouping, which is ungrouped. */
  group?: FileSystemGroupKey | null;
  sort: FileSystemSortState;
  view: FilesLayout;
}

/**
 * Whether the Finder shows its sidebar of places beside the folder, where the
 * tab is wide enough to hold both. One answer for every Finder. A narrow tab lays the places over the folder only
 * while asked for, whatever this says.
 */
export const finderPlacesOpenAtom = keptAtom<boolean>(
  "view",
  "finder-places-open.v1",
  true,
);

/** How wide the Finder's sidebar is, in CSS px, dragged at its right edge. One width for every Finder. */
export const finderPlacesWidthAtom = keptAtom<number>(
  "view",
  "finder-places-width.v1",
  240,
);

/** How wide a List's rows start beside its preview, and come back to on a double-click of the preview's edge. */
export const FILES_LIST_WIDTH_INITIAL = 340;

/**
 * How wide a List's rows are beside its preview, in CSS px, set by dragging
 * the preview's left edge. The preview takes the rest of the folder, so room
 * the folder gains goes to the preview. One width for every Files tab.
 */
export const filesListWidthAtom = keptAtom<number>(
  "view",
  "files-list-width.v1",
  FILES_LIST_WIDTH_INITIAL,
);

/**
 * The list view's columns beside Name, picked from its header's menu. One set
 * for every folder, the way the Finder's own defaults are one set.
 */
export const computerListColumnsAtom = keptAtom<FileSystemListColumn[]>(
  "view",
  "computer-list-columns.v1",
  ["updatedAt", "size", "kind"],
);

/** How wide the list view's columns beside Name are, in CSS px, dragged at their headers; a column left out is at its default. */
export const computerListColumnWidthsAtom = keptAtom<
  Partial<Record<FileSystemListColumn, number>>
>("view", "computer-list-column-widths.v1", {});

/** How wide the columns view's columns open, in CSS px, set by dragging a column's right edge with Option held, as in the Finder. */
export const computerColumnWidthAtom = keptAtom<number>(
  "view",
  "computer-column-width.v2",
  240,
);
