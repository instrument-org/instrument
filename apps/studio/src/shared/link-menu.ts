import { isInstrumentAddress } from "@instrument-org/shared";

/**
 * The rows a menu over a link offers, for every menu that has them: a page's
 * own (built in main), the window's native one over text being edited, the
 * OS menu a reply's link raises, and the menus the app draws over a bookmark,
 * a page in a list, a file or a folder (Files' listing and sidebar, the
 * address bar's parts, the side panel, a file's ⋮). Each menu renders this
 * list and runs the rows its own way, so a row is offered only where the
 * surface can do it and reads the same everywhere.
 */

/**
 * What a link names, as its menu sorts it: a website, a file on this
 * computer, a place in the app, an address to write to, something only
 * another program opens, or a place in the document it is in (a `#` or a
 * `javascript:` link), which nothing opens.
 */
export type LinkKind = "app" | "file" | "mail" | "other" | "place" | "web";

/** What an address names, by its scheme; a bare path is a file. */
export function linkKindOf(url: string): LinkKind {
  if (url === "" || url.startsWith("#") || /^javascript:/i.test(url)) {
    return "place";
  }
  if (/^https?:/i.test(url)) {
    return "web";
  }
  if (/^mailto:/i.test(url)) {
    return "mail";
  }
  if (/^file:/i.test(url)) {
    return "file";
  }
  if (isInstrumentAddress(url)) {
    return "app";
  }
  return /^[a-z][a-z0-9+.-]+:/i.test(url) ? "other" : "file";
}

/** One row of a menu over a link, stable across menus, and what a pick hands back. */
export type LinkMenuRowId =
  | "addToChat"
  | "bookmark"
  | "copy"
  | "copyItem"
  | "copyText"
  | "cut"
  | "download"
  | "downloadAs"
  | "duplicate"
  | "favorite"
  | "info"
  | "open"
  | "openBrowser"
  | "openNewGroup"
  | "openNewTab"
  | "openNewWindow"
  | "openSplit"
  | "openWith"
  | "preview"
  | "rename"
  | "saveAs"
  | "share"
  | "showInChat"
  | "showInFileManager"
  | "showInFiles"
  | "showPackageContents"
  | "trash";

/** What the surface a link is drawn on can do with it. A row is offered only where its part is true. */
export interface LinkSurface {
  /** Keeps it as a bookmark, or with `"remove"`, the bookmark that keeps it already goes. */
  bookmarks: boolean | "remove";
  /** Copies a file's link as its path on this computer rather than its address. */
  copiesPath?: boolean;
  /** Downloads a website's file through the page it is on. */
  downloads: boolean;
  /** Has the other side of a tab group to open it in. */
  hasSplits: boolean;
  /** Has tabs of the window's own to open it in: a new tab, window or tab group. */
  hasTabs: boolean;
  /** Opens it where it is drawn: in the page it is on, or the surface's own place for it. */
  opensHere: boolean;
  /**
   * Hands it to the program the system opens it with: the default browser for
   * a website, the mail app for an address, a file's default app and a
   * folder's file manager where no Open With lists them all (`opensWith`).
   */
  opensOutside: boolean;
  /** Adds a file to what is being written in the chat's reply box. */
  addsToChat?: boolean;
  /** A file or folder changed where it is: Move to Trash, Rename, Cut and Duplicate. */
  changes?: boolean;
  /** Puts a file or folder itself on the clipboard, as Files' Copy does. */
  copiesItem?: boolean;
  /** Puts a text file's text on the clipboard. */
  copiesText?: boolean;
  /** Adds a folder to Favorites (`"add"`), or takes one off (`"remove"`). */
  favorites?: "add" | "remove";
  /** Shows what is known about a file or folder. */
  info?: boolean;
  /** Lists the apps that open a file or folder, or names the one that does. */
  opensWith?: boolean;
  /** A package (an app) gone into as the folder it is. */
  packages?: boolean;
  /** Shows a file or folder over the window. */
  previews?: boolean;
  /** Saves a copy of a file wherever the person picks. */
  savesAs?: boolean;
  /** Hands it to the system's share menu. */
  shares?: boolean;
  /** Scrolls the chat to the message that has it. */
  showsInChat?: boolean;
  /** Shows a file or folder in the system's file manager, where `showsInFiles` shows it in the window's own Files. */
  showsInFileManager?: boolean;
  /** Shows a file or folder in the folder it is in. */
  showsInFiles?: boolean;
}

/**
 * The words of the rows that name a part of the system, which the client
 * reads for the system and window it is in (`fileRowWords`): Move to Trash
 * or Recycle Bin, Info or Properties, Show in Files or the system's file
 * manager.
 */
export interface FileRowWords {
  info: string;
  showInFileManager: string;
  showInFiles: string;
  trash: string;
}

const MAC_WORDS: FileRowWords = {
  info: "Info",
  // oxlint-disable-next-line studio/no-os-words -- a Mac's words
  showInFileManager: "Show in Finder",
  showInFiles: "Show in Files",
  trash: "Move to Trash",
};

export interface LinkMenuRow {
  id: LinkMenuRowId;
  label: string;
  /** The first row of a group after another, which a menu draws a line above. */
  startsGroup?: true;
}

/**
 * A row of a menu the main process draws for the renderer, as the window's
 * native menu over a link in text being edited takes them: picked by its id,
 * with a line between groups, and the default browser's row named as the
 * menu opens.
 */
export type MenuLinkRow =
  | { id: LinkMenuRowId; label: string; opensInDefaultBrowser?: true }
  | { separator: true };

/**
 * What each menu over a file or folder can do, before what the system and the
 * moment add: Open With and Share on a Mac, a folder's place in Favorites,
 * what several picked leave out.
 */
export const FILE_SURFACES = {
  /** A file shown by a link to it: a reply's, a path in a message, a History row. */
  link: {
    bookmarks: true,
    copiesPath: true,
    downloads: false,
    hasSplits: true,
    hasTabs: true,
    info: true,
    opensHere: true,
    opensOutside: false,
    previews: true,
    showsInFiles: true,
  },
  /** A row of Files' listing, where the file is and can be changed. */
  listing: {
    bookmarks: true,
    changes: true,
    copiesItem: true,
    copiesPath: true,
    downloads: false,
    hasSplits: true,
    hasTabs: true,
    info: true,
    opensHere: true,
    opensOutside: false,
    previews: true,
  },
  /**
   * A place a person keeps things in (Files' sidebar, a part of the
   * address, the side panel): opened, copied and kept, and never changed,
   * since Rename, Duplicate or the Trash one misplaced click away from the
   * whole of a folder is not worth the row.
   */
  place: {
    bookmarks: true,
    copiesItem: true,
    copiesPath: true,
    downloads: false,
    hasSplits: true,
    hasTabs: true,
    info: true,
    opensHere: true,
    opensOutside: false,
  },
  /** A file open in its own tab, under the tab's ⋮. */
  tab: {
    bookmarks: false,
    copiesItem: true,
    copiesPath: true,
    downloads: false,
    hasSplits: false,
    hasTabs: false,
    info: true,
    opensHere: false,
    opensOutside: false,
    showsInFiles: true,
  },
} as const satisfies Record<string, LinkSurface>;

/** The places of the window's own a link opens in, in the order every menu lists them. */
const PLACE_ROWS = [
  "openNewTab",
  "openNewWindow",
  "openSplit",
  "openNewGroup",
] as const satisfies readonly LinkMenuRowId[];

type PlaceRowId = (typeof PLACE_ROWS)[number];

const PLACE_LABELS: Record<PlaceRowId, string> = {
  openNewGroup: "in New Tab Group",
  openNewTab: "in New Tab",
  openNewWindow: "in New Window",
  openSplit: "in Split",
};

/** What the row that opens a website in the default browser calls the browser before the menu names it. */
const DEFAULT_BROWSER = "Default Browser";

/** That row's label, naming the browser where the system says which it is: "Open Link in Safari". */
export function defaultBrowserLabel(label: string, name: string | undefined) {
  return name ? label.replace(DEFAULT_BROWSER, name) : label;
}

/** What the row that opens a file or folder in its own app calls that app before the menu names it. */
const DEFAULT_APP = "Default App";

/** That row's label, naming the app where the system says which it is: "Open in Numbers", "Open in Finder". */
export function defaultAppLabel(
  label: string,
  name: null | string | undefined,
) {
  return name ? label.replace(DEFAULT_APP, name) : label;
}

/**
 * The rows over a link of a kind on a surface, in order, in groups: opening
 * it (here, then the window's places), the default browser or the apps that
 * open a file, downloading it, then for a file or folder the Trash apart and
 * what changes or shows it, then keeping it, copying where it is, showing it
 * there, saving a copy and sharing it, a folder's place in Favorites last. A link's rows say Open Link, as a browser's do; a
 * thing that is not a link in text (a bookmark, a file's chip, a row in
 * Files) says Open (`noun: "item"`).
 */
export function linkMenuRows(
  kind: LinkKind,
  surface: LinkSurface,
  {
    noun = "link",
    words = MAC_WORDS,
  }: { noun?: "item" | "link"; words?: FileRowWords } = {},
): LinkMenuRow[] {
  const opens = noun === "link" ? "Open Link" : "Open";
  const isOpenedInside = kind === "app" || kind === "file" || kind === "web";
  const opening: LinkMenuRow[] = isOpenedInside
    ? [
        ...(surface.opensHere ? [{ id: "open" as const, label: opens }] : []),
        ...PLACE_ROWS.filter((id) =>
          id === "openSplit" ? surface.hasSplits : surface.hasTabs,
        ).map((id) => ({ id, label: `${opens} ${PLACE_LABELS[id]}` })),
        ...(kind === "file" && surface.packages
          ? [
              {
                id: "showPackageContents" as const,
                label: "Show Package Contents",
              },
            ]
          : []),
      ]
    : surface.opensOutside && (kind === "mail" || kind === "other")
      ? [{ id: "open", label: opens }]
      : [];
  const isFile = kind === "file";
  const outside: LinkMenuRow[] =
    kind === "web" && surface.opensOutside
      ? [{ id: "openBrowser", label: `${opens} in ${DEFAULT_BROWSER}` }]
      : isFile && surface.opensWith
        ? [{ id: "openWith", label: "Open With" }]
        : isFile && surface.opensOutside
          ? [{ id: "openWith", label: `${opens} in ${DEFAULT_APP}` }]
          : [];
  const writing: LinkMenuRow[] =
    isFile && surface.addsToChat
      ? [{ id: "addToChat", label: "Add to Chat" }]
      : [];
  const trash: LinkMenuRow[] =
    isFile && surface.changes ? [{ id: "trash", label: words.trash }] : [];
  const changing: LinkMenuRow[] = isFile
    ? [
        ...(surface.changes
          ? [
              { id: "rename" as const, label: "Rename" },
              { id: "cut" as const, label: "Cut" },
            ]
          : []),
        ...(surface.copiesItem
          ? [{ id: "copyItem" as const, label: "Copy" }]
          : []),
        ...(surface.copiesText
          ? [{ id: "copyText" as const, label: "Copy Text" }]
          : []),
        ...(surface.changes
          ? [{ id: "duplicate" as const, label: "Duplicate" }]
          : []),
        ...(surface.previews
          ? [{ id: "preview" as const, label: "Preview" }]
          : []),
        ...(surface.info ? [{ id: "info" as const, label: words.info }] : []),
      ]
    : [];
  const downloading: LinkMenuRow[] =
    kind === "web" && surface.downloads
      ? [
          { id: "download", label: "Download Linked File" },
          { id: "downloadAs", label: "Download Linked File As…" },
        ]
      : [];
  const keeping: LinkMenuRow[] =
    kind === "place"
      ? []
      : [
          ...(isOpenedInside && surface.bookmarks
            ? [
                {
                  id: "bookmark" as const,
                  label:
                    surface.bookmarks === "remove"
                      ? "Remove from Bookmarks"
                      : noun === "link"
                        ? "Add Link to Bookmarks…"
                        : "Add to Bookmarks",
                },
              ]
            : []),
          {
            id: "copy",
            label:
              kind === "mail"
                ? "Copy Email Address"
                : kind === "file" && surface.copiesPath === true
                  ? "Copy Path"
                  : "Copy Link",
          },
          ...(isFile && surface.showsInChat
            ? [{ id: "showInChat" as const, label: "Show in Chat" }]
            : []),
          ...(isFile && surface.showsInFiles
            ? [{ id: "showInFiles" as const, label: words.showInFiles }]
            : []),
          ...(isFile && surface.showsInFileManager
            ? [
                {
                  id: "showInFileManager" as const,
                  label: words.showInFileManager,
                },
              ]
            : []),
          ...(isFile && surface.savesAs
            ? [{ id: "saveAs" as const, label: "Save a Copy…" }]
            : []),
          ...((isFile || kind === "web") && surface.shares
            ? [{ id: "share" as const, label: "Share…" }]
            : []),
          ...(isFile && surface.favorites
            ? [
                {
                  id: "favorite" as const,
                  label:
                    surface.favorites === "add"
                      ? "Add to Favorites"
                      : "Remove from Favorites",
                },
              ]
            : []),
        ];
  return [opening, outside, writing, downloading, trash, changing, keeping]
    .filter((group) => group.length > 0)
    .flatMap((group, index) =>
      group.map((row, at) =>
        index > 0 && at === 0 ? { ...row, startsGroup: true as const } : row,
      ),
    );
}

/** What Copy puts on the clipboard for a link: a mail link's address alone, as a browser's Copy Email Address does, and any other link whole. */
export function copiedLinkOf(url: string) {
  if (linkKindOf(url) !== "mail") {
    return url;
  }
  const address = url.slice("mailto:".length).split("?")[0] ?? "";
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}
