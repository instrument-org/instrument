import { folderLabel } from "@/client/lib/path-utils";
import { fileLine } from "@/client/components/toast-leads";
import { useAddBookmark } from "@/client/bookmarks/actions";
import { useBookmarkEdits } from "@/client/components/window/bookmark-edits";
import { type Bookmark } from "@/shared/bookmarks";
import { openAddBookmark } from "@/client/atoms/add-bookmark-modal";
import { fileAddressOf } from "@/shared/bookmark-address";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { WindowContext } from "@/client/components/window/context";
import {
  askedFromTab,
  type OpenAsk,
  type OpenGesture,
} from "@/client/components/window/open-ask";
import { GroupTabContext } from "@/client/components/window/group-tab";
import { useShowRightClickMenu } from "@/client/components/window/right-click-menu";
import { segmentsOf } from "@/shared/window/host-path";
import { fileInfoAtAtom, lookAtAtom } from "@/client/components/window/look-at";
import { chatOfHref, matchScreen } from "@/shared/window/window-href";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { copyableOf, isWebPage, type OpenTarget } from "@/shared/open-target";
import {
  fileRowWords,
  hasFilesView,
  revealInFileManager,
  shareFiles,
  showInFolder,
} from "@/client/lib/show-in-files";
import { isAltAlone } from "@/client/lib/outside-hint";
import { commandKeyHeld, isMacOS, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  instrumentAddressOf,
  SCREENS,
  SETTINGS_SECTIONS,
  screenOfHref,
} from "@/shared/instrument-screens";
import {
  isFolderPath,
  isInWorkspacePath,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import {
  defaultAppLabel,
  defaultBrowserLabel,
  type LinkKind,
  linkKindOf,
  type LinkMenuRow,
  type LinkMenuRowId,
  linkMenuRows,
  type LinkSurface,
} from "@/shared/link-menu";
import {
  folderNameFromPath,
  isInstrumentAddress,
} from "@instrument-org/shared";
import { safe } from "@orpc/client";
import { useStore } from "jotai";
import { useContext } from "react";
import { toast } from "@/client/lib/toast";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import {
  fileAbsenceAt,
  fileNotHereLine,
} from "@/client/hooks/use-file-presence";

/** How long a failed row waits to hear where its file stands before saying it couldn't find it. */
const FILE_ABSENCE_ASK_MS = 2000;

/**
 * What "copy" puts on the clipboard: for a path a known chat kept, where it
 * is on this computer, found the way the files under a message are, so what
 * is pasted is a path another program can open. The path as named when it
 * names nothing the chat reaches, except a file kept by its place in the
 * workspace (`workspace:/Notes/plan.md`), which is read under the
 * workspace's root whatever chat kept it and fails rather than pasting a
 * name no other program can open.
 */
async function copiedValue(target: OpenTarget, named: string) {
  if (target.kind !== "path") {
    return named;
  }
  const inWorkspace = isInWorkspacePath(named);
  if (target.chatId === undefined && !inWorkspace) {
    return named;
  }
  const filePath = isFolderPath(named) ? named.slice(0, -1) : named;
  const [error, hostPaths] = await safe(
    rpcClient.workspace.chats.files.hostPaths.call({
      chatId: target.chatId ?? WINDOW_ID,
      filePaths: [filePath],
    }),
  );
  const hostPath = error ? undefined : hostPaths[filePath];
  if (hostPath) {
    return hostPath;
  }
  if (inWorkspace) {
    throw error ?? new Error(`No file on this computer at ${named}`);
  }
  return named;
}

/** Whether a path is a whole one on this computer, as a bookmark keeps it. */
function isHostPath(path: string) {
  return /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path);
}

/** The middle button, which asks for a place of its own wherever a link is drawn. */
const MIDDLE_BUTTON = 1;

/** One place a target can be opened, as a row of a menu and the thing that row does. */
export interface OpenDestination extends LinkMenuRow {
  /** The click beside the row that does the same, in the menu's shortcut column. */
  keys?: string;
  /**
   * The row that opens a file or folder in the app the system opens it with,
   * which the menu names for that app as it opens, by where the file is on
   * this computer.
   */
  opensInDefaultApp?: () => Promise<string>;
  /** The row that opens a website in the default browser, which the menu names for the browser as it opens. */
  opensInDefaultBrowser?: true;
  /** The row that opens a mail link, which the menu names for the mail app as it opens. */
  opensInMailApp?: true;
  run: () => void;
  /** Open in New Tab's tab waiting behind, as a Cmd-click or a middle click asks. */
  runBehind?: () => void;
}

/** What a row of the shared list does on a surface, for each row the surface can do. */
export type RowRuns = Partial<
  Record<
    LinkMenuRowId,
    Pick<
      OpenDestination,
      "opensInDefaultApp" | "opensInMailApp" | "run" | "runBehind"
    >
  >
>;

/**
 * The rows of the list every link menu reads (`linkMenuRows`), each with what
 * it does here: a row the surface has nothing to run for is left out, and a
 * line above it moves to the next row of its group.
 */
export function destinationsOf(
  rows: LinkMenuRow[],
  runs: RowRuns,
): OpenDestination[] {
  let startsGroup = false;
  return rows.flatMap((row): OpenDestination[] => {
    startsGroup ||= row.startsGroup === true;
    const does = runs[row.id];
    if (!does) {
      return [];
    }
    const destination: OpenDestination = {
      id: row.id,
      label: row.label,
      ...does,
      ...(startsGroup ? { startsGroup: true as const } : {}),
      ...(row.id === "openBrowser"
        ? { opensInDefaultBrowser: true as const }
        : {}),
    };
    startsGroup = false;
    return [destination];
  });
}

/**
 * Raises the destinations as the window's right-click menu, a line above
 * each group after the first. The rows that leave the app are named for the
 * app the system has as the menu opens: the default browser's, left out
 * where that is this app; the mail app's; and a file's or folder's own app.
 */
export function useShowOpenMenu() {
  const showMenu = useShowRightClickMenu();
  return (
    event: Pick<React.MouseEvent, "clientX" | "clientY">,
    destinations: OpenDestination[],
  ) => {
    const at = { clientX: event.clientX, clientY: event.clientY };
    const show = (named: (OpenDestination | undefined)[]) => {
      const shown = named.filter((destination) => destination !== undefined);
      showMenu(
        at,
        shown.flatMap((destination, index) => [
          ...(destination.startsGroup && index > 0
            ? [{ separator: true as const }]
            : []),
          {
            ...(destination.keys === undefined
              ? {}
              : { keys: destination.keys }),
            label: destination.label,
            run: destination.run,
          },
        ]),
      );
    };
    if (
      !destinations.some(
        (destination) =>
          destination.opensInDefaultBrowser ||
          destination.opensInMailApp ||
          destination.opensInDefaultApp,
      )
    ) {
      show(destinations);
      return;
    }
    const asksSystem = destinations.some(
      (destination) =>
        destination.opensInDefaultBrowser || destination.opensInMailApp,
    );
    // Unnamed where the system cannot say, as the row reads before it is.
    const system = asksSystem
      ? rpcClient.utils.defaultBrowser.call().catch(() => {
          // The row keeps its generic name ("Default Browser"); the menu
          // still opens, and the row still works.
          return undefined;
        })
      : Promise.resolve(undefined);
    void Promise.all(
      destinations.map(
        async (destination): Promise<OpenDestination | undefined> => {
          if (destination.opensInDefaultBrowser) {
            const browser = (await system)?.name;
            return browser === null
              ? undefined
              : {
                  ...destination,
                  label: defaultBrowserLabel(destination.label, browser),
                };
          }
          if (destination.opensInMailApp) {
            const mailApp = (await system)?.mailApp;
            return mailApp
              ? { ...destination, label: `Open in ${mailApp}` }
              : destination;
          }
          if (destination.opensInDefaultApp) {
            const app = await Promise.race([
              destination
                .opensInDefaultApp()
                .then((filePath) =>
                  rpcClient.utils.fileOpenTarget.call({ filePath }),
                )
                .catch(() => undefined),
              // A lookup that has not answered by then leaves the row
              // unnamed rather than holding the menu back.
              new Promise<undefined>((resolve) => {
                // oxlint-disable-next-line studio/no-loose-timers -- resolving a settled race does nothing, so there is nothing to cancel
                setTimeout(resolve, APP_LOOKUP_WAIT_MS);
              }),
            ]);
            return {
              ...destination,
              label: defaultAppLabel(destination.label, app?.appName),
            };
          }
          return destination;
        },
      ),
    ).then(show);
  };
}

/** How long a menu waits for a file's app to be named before it comes up with the row unnamed. */
const APP_LOOKUP_WAIT_MS = 400;

/** How a surface asks for a target's gestures. */
interface OpenAsked {
  addReferral?: boolean;
  /**
   * A link in text: its menu reads as a browser's does over a link (Open
   * Link in New Tab, Bookmark Link), and leaves out the plain Open a click
   * does, which opens beside rather than in place of what the link is in.
   */
  isLink?: boolean;
  title?: string;
}

/** The same gestures, for a list whose rows each name a different target. */
export function useGesturesFor() {
  const destinationsFor = useDestinationsFor();
  const showOpenMenu = useShowOpenMenu();
  const outsideOf = useOutsideOf();
  return (target: OpenTarget, options?: OpenAsked) => {
    const destinations = destinationsFor(target, options);
    // The row that opens it outside the app, which an Option-click does as
    // well, and says so beside it.
    const outside = destinations.find(isOutsideRow);
    const withClick = (rows: OpenDestination[]) =>
      rows.map((destination) =>
        isOutsideRow(destination)
          ? { ...destination, keys: osConventions().altClick }
          : destination,
      );
    // A link's menu leaves out the plain Open its click does, where that
    // opens it in the app; a mail link's Open is the only way to open it.
    const menuOf = (rows: OpenDestination[]) =>
      withClick(
        options?.isLink === true &&
          (target.kind !== "page" || isWebPage(target.url))
          ? rows.filter((destination) => destination.id !== "open")
          : rows,
      );
    const menu = menuOf(destinations);
    // The surface's own place wherever it has one, and the OS browser only
    // where it has none.
    const primary =
      destinations.find((destination) => destination.id === "open") ??
      destinations.find((destination) => destination.id === "openBrowser");
    const newTab = destinations.find(
      (destination) => destination.id === "openNewTab",
    );
    // A Cmd-click or a middle click: Open in New Tab's tab, waiting behind.
    const separate =
      newTab === undefined
        ? primary
        : { ...newTab, run: newTab.runBehind ?? newTab.run };
    const inFront = newTab ?? primary;
    const clicks = openClickGestures({
      open: () => primary?.run(),
      openInFront: () => inFront?.run(),
      openInNewTab: () => separate?.run(),
      ...(outside ? { openOutside: outside.run } : {}),
    });
    return {
      onAuxClick: clicks.onAuxClick,
      /** A plain click opens where the surface says, and a modified one opens a tab of its own. */
      onClick: (event: React.MouseEvent) => {
        event.preventDefault();
        clicks.onClick(event);
      },
      onContextMenu: (event: React.MouseEvent) => {
        if (menu.length === 0) {
          return;
        }
        event.preventDefault();
        // A link in text is kept as a bookmark by the words it shows, where
        // the surface named it nothing.
        const text = event.currentTarget.textContent.trim();
        showOpenMenu(
          event,
          options?.isLink === true && options.title === undefined && text
            ? menuOf(destinationsFor(target, { ...options, title: text }))
            : menu,
        );
      },
      /** The rows, for a surface that draws a menu of its own. */
      destinations,
      /** The same clicks, with the surface's own open on a plain click. */
      opening: (open: () => void) =>
        openClickGestures({
          open,
          openInFront: () => inFront?.run(),
          openInNewTab: () => separate?.run(),
          ...(outside ? { openOutside: outside.run } : {}),
        }),
      /**
       * The app an Option-click opens it in, for the line a tooltip adds
       * while Option is held (`OutsideHint`); none where it has no way out
       * of its own.
       */
      outsideApp: outside ? outsideOf(target)?.app : undefined,
      /** Opens it outside the app, as an Option-click does; none where it has no way out. */
      openOutside: outside?.run,
      /** Open in New Tab's tab in front, as a Shift-click asks; the plain place where there is none. */
      inFront,
      primary,
      separate,
    };
  };
}

/**
 * The three gestures every openable thing answers, bound once.
 *
 * A plain click opens where the surface says; a middle or modified click asks
 * for a place of its own; a right click raises the whole list in the window's
 * right-click menu (`RightClickMenu`). Spread onto an anchor, a button, or a
 * row -- what the thing is drawn as is the surface's business, and what a
 * gesture over it means is not.
 *
 * Refusing the right click is what keeps the system's generic menu -- "Save
 * Image As" over an icon, and nothing at all over a button -- from answering
 * as well.
 */
export function useOpenGestures(target: OpenTarget, options?: OpenAsked) {
  return useGesturesFor()(target, options);
}

/** The keys held at a click, which is all a click's place is read from; a key that activates a chip has them too. */
export type ClickModifiers = {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

/** A mouse event, React's or the DOM's, as the gestures read it. */
type ClickEvent = ClickModifiers & { button: number; preventDefault(): void };

/** Whether the row opens its target outside the app, the row an Option-click does. */
function isOutsideRow(destination: OpenDestination) {
  return destination.id === "openBrowser" || destination.id === "openWith";
}

/**
 * The clicks every openable row and card answers the same way: a plain click
 * opens it where the surface says, a Cmd-click (Ctrl off macOS) or a middle
 * click opens it in a tab of its own behind the one up, the way a browser
 * opens a link, and a Shift-click, or either of those with Shift, in a tab of
 * its own in front (`openInFront`, the background tab where none is given).
 * An Option-click (Alt off macOS) opens it outside the app where it has a
 * way out (`openOutside`: a website in the default browser, a file in its
 * own app, a folder in the file manager), and is a plain click where it has
 * none.
 */
export function openClickGestures({
  open,
  openInFront,
  openInNewTab,
  openOutside,
}: {
  open: () => void;
  openInFront?: () => void;
  openInNewTab: () => void;
  openOutside?: () => void;
}) {
  const inFront = openInFront ?? openInNewTab;
  return {
    onAuxClick: (event: ClickEvent) => {
      if (event.button !== MIDDLE_BUTTON) {
        return;
      }
      // Left alone, Chromium answers a middle click on a link by handing the
      // address to the window, whose open handler sends it out to the OS
      // browser -- the one destination the gesture cannot have meant.
      event.preventDefault();
      (event.shiftKey ? inFront : openInNewTab)();
    },
    onClick: (event: ClickModifiers) => {
      // Shift and a click, a browser's new window, is a new tab here: only
      // a menu's Open in New Tab Group makes a group.
      if (openOutside && wantsOutside(event)) {
        openOutside();
      } else if (wantsNewWindow(event)) {
        inFront();
      } else if (wantsNewTab(event)) {
        (event.shiftKey ? inFront : openInNewTab)();
      } else {
        open();
      }
    },
    onMouseDown: keepMiddleButtonFromScrolling,
  };
}

/** The middle button's own answer, scrolling, kept from starting over a row it opens. */
export function keepMiddleButtonFromScrolling(event: ClickEvent) {
  if (event.button === MIDDLE_BUTTON) {
    event.preventDefault();
  }
}

/**
 * Whether a click is asking for a place of its own rather than for this one.
 *
 * One modifier, the one the platform means it by: on macOS Ctrl and a click is
 * the secondary click, so answering it with a tab would take the gesture away
 * from the menu it belongs to.
 */
export function wantsNewTab(event: { ctrlKey: boolean; metaKey: boolean }) {
  return commandKeyHeld(event);
}

/**
 * Whether a click is asking to open what it is on outside the app: Option
 * (Alt off macOS) and nothing else, so Option with another key keeps what
 * that key asks.
 */
export function wantsOutside(event: ClickModifiers) {
  return isAltAlone(event);
}

/**
 * Whether a click on a link is asking for a window of its own: Shift and a
 * click, as a browser built on Chromium has it. Shift with the command key is
 * a tab, and Shift on a row that a click selects extends the selection, so
 * only a link reads it this way.
 */
export function wantsNewWindow(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) {
  return event.shiftKey && !event.altKey && !commandKeyHeld(event);
}

/** Only the window's places: a surface that opens in nothing else. */
const PLACES_ONLY: LinkSurface = {
  bookmarks: false,
  downloads: false,
  hasSplits: true,
  hasTabs: true,
  opensHere: false,
  opensOutside: false,
};

/**
 * The places of the window's own a link or a file opens in from its menu,
 * after its own Open, in the order every link menu lists them
 * (`PLACE_ROWS`): Open in New Tab, in front; Open in New Window; Open in
 * Split, on the other side from the tab the menu was raised in, made where
 * the group has one side; and Open in New Tab Group. A link's rows say Open
 * Link, as a browser's do. `open` opens the target with the options the row
 * picked.
 */
export function useWindowPlaces() {
  const from = useContext(GroupTabContext)?.id;
  return (
    open: (options: OpenAsk) => void,
    { isLink = false }: { isLink?: boolean } = {},
  ): OpenDestination[] =>
    destinationsOf(
      linkMenuRows("web", PLACES_ONLY, { noun: isLink ? "link" : "item" }),
      placeRuns(open, from),
    );
}

/**
 * What each of the window's places does for `open`, asked from the tab
 * `from` names: a new tab, in front or behind, lands right after that tab on
 * its side, and Open in Split opens across from it, whichever side has the
 * keyboard.
 */
function placeRuns(
  open: (options: OpenAsk) => void,
  from: string | undefined,
): RowRuns {
  const asked = (gesture: OpenGesture): OpenAsk =>
    from === undefined ? { gesture } : askedFromTab({ gesture }, from);
  return {
    openNewGroup: {
      run: () => {
        open(asked("newGroup"));
      },
    },
    openNewTab: {
      run: () => {
        open(asked("newTab"));
      },
      runBehind: () => {
        open(asked("background"));
      },
    },
    openNewWindow: {
      run: () => {
        open(asked("window"));
      },
    },
    openSplit: {
      run: () => {
        open(asked("split"));
      },
    },
  };
}

/**
 * What the rows a file or folder has on any menu outside Files do, by where
 * it is on this computer (`where`, worked out when a row is picked): Preview
 * over the window, Info at its corner, Show in Files, the system's file
 * manager where the window has Files of its own, Copy Path and, on a Mac,
 * Share. Preview and Info only in a window with places of its own, where the
 * panel and the card are drawn.
 */
export function useFileRowRuns() {
  const store = useStore();
  const appWindow = useContext(WindowContext);
  return (
    where: () => Promise<string> | string,
    kind: "file" | "folder",
  ): RowRuns => {
    const act = (does: (hostPath: string) => unknown) => ({
      run: () => {
        // The path worked out, once it is, to ask where its file stands.
        let found: string | undefined;
        void Promise.resolve(where())
          .then((hostPath) => {
            found = hostPath;
            return does(hostPath);
          })
          .catch(async (error: unknown) => {
            const absent =
              found === undefined
                ? undefined
                : await fileAbsenceAt(
                    getComputerFileUrl({ hostPath: found }),
                    AbortSignal.timeout(FILE_ABSENCE_ASK_MS),
                  ).catch(() => undefined);
            toast.error(fileNotHereLine(absent), { cause: error });
          });
      },
    });
    const nameOf = (hostPath: string) =>
      segmentsOf(hostPath).at(-1) ?? hostPath;
    return {
      copy: act((hostPath) => navigator.clipboard.writeText(hostPath)),
      ...(appWindow
        ? {
            info: act((hostPath) => {
              store.set(fileInfoAtAtom, { hostPath, kind });
            }),
            preview: act((hostPath) => {
              store.set(
                lookAtAtom,
                kind === "folder"
                  ? { folder: { hostPath, name: folderLabel(hostPath) }, kind }
                  : { kind, tab: { hostPath, name: nameOf(hostPath) } },
              );
            }),
          }
        : {}),
      ...(isMacOS()
        ? { share: act((hostPath) => shareFiles([hostPath])) }
        : {}),
      ...(hasFilesView()
        ? {
            showInFileManager: act((hostPath) => revealInFileManager(hostPath)),
          }
        : {}),
      showInFiles: act((hostPath) => showInFolder(hostPath, { kind })),
    };
  };
}

/**
 * The Add to Bookmarks row of a menu over a file, kept at once, or Add Link
 * to Bookmarks… over a link, which opens the bookmark editor on it: each with
 * the address and title `keep` works out when it is picked. Given the
 * bookmark that keeps it already (`kept`), the row is Remove from Bookmarks.
 */
export function useBookmarkRow() {
  const addBookmark = useAddBookmark();
  const bookmarkEdits = useBookmarkEdits();
  return (
    keep: () => Promise<{ title: string; url: string }>,
    { isLink = false, kept }: { isLink?: boolean; kept?: Bookmark } = {},
  ): OpenDestination => {
    const surface: LinkSurface = {
      ...PLACES_ONLY,
      bookmarks: kept ? "remove" : true,
    };
    const rows = linkMenuRows("web", surface, {
      noun: isLink ? "link" : "item",
    });
    return {
      id: "bookmark",
      label:
        rows.find((row) => row.id === "bookmark")?.label ?? "Add to Bookmarks",
      run: () => {
        if (kept) {
          bookmarkEdits.remove(kept);
        } else {
          void keep()
            .then(isLink ? openAddBookmark : addBookmark)
            .catch((error: unknown) => {
              toast.error("Couldn’t add to Bookmarks", { cause: error });
            });
        }
      },
    };
  };
}

/**
 * The row that keeps a target as a bookmark, by the address a tab showing it
 * would have: a page's own, a file's or a folder's on this computer, and the
 * app's own for a screen. A chat is named by its title, a built-in page by
 * its own, and a file or a folder by its name. Nothing for a screen no
 * address names.
 */
function useTargetBookmarkRow() {
  const bookmarkRow = useBookmarkRow();
  return (
    target: OpenTarget,
    title: string | undefined,
    isLink: boolean,
  ): OpenDestination | undefined => {
    const row = (keep: () => Promise<{ title: string; url: string }>) =>
      bookmarkRow(keep, { isLink });
    if (target.kind === "page") {
      return row(async () => ({ title: title ?? "", url: target.url }));
    }
    if (target.kind === "path") {
      return row(async () => {
        const isFolder = isFolderPath(target.path);
        const hostPath = await copiedValue(target, target.path);
        if (!isHostPath(hostPath)) {
          throw new Error(`No file on this computer at ${target.path}`);
        }
        return {
          title: title ?? folderNameFromPath(hostPath),
          url: fileAddressOf(
            isFolder ? hostPath.replace(/[\\/]$/, "") : hostPath,
            {
              isFolder,
            },
          ),
        };
      });
    }
    const url = instrumentAddressOf(target.href);
    if (url === undefined) {
      return undefined;
    }
    return row(async () => {
      const screen = screenOfHref(target.href);
      const chat = chatOfHref(target.href);
      const named =
        screen?.part === undefined
          ? screen && SCREENS[screen.name].title
          : `Settings › ${SETTINGS_SECTIONS[screen.part]}`;
      const chatTitle =
        chat === undefined
          ? undefined
          : (await rpcClient.workspace.chats.byId.call({ id: chat }))?.title;
      return { title: title ?? named ?? chatTitle ?? "", url };
    });
  };
}

/**
 * What a target opens in outside the app, as the line a tooltip adds while
 * Option is held looks it up: the default browser for a website, and for a
 * file or folder the app the system opens it with, found by where it is on
 * this computer (`hostPath`, worked out when asked).
 */
export type OutsideApp =
  | { hostPath: () => Promise<string>; isFolder: boolean; key: string }
  | { url: string };

/** A target's way out of the app: the app it opens in, and opening it there. */
export interface OutsideWay {
  app: OutsideApp;
  run: () => void;
}

/**
 * Where a file or folder a path names is on this computer, for what acts on
 * it there: a path a known chat kept read against it, as Copy Path reads it,
 * and refused where it names nothing here.
 */
async function hostPathOfTarget(target: Extract<OpenTarget, { kind: "path" }>) {
  const hostPath = await copiedValue(target, target.path);
  if (!isHostPath(hostPath)) {
    throw new Error(`No file on this computer at ${target.path}`);
  }
  return hostPath.replace(/[\\/]$/, "");
}

/**
 * A target's way out of the app (`OutsideWay`), which a menu's outside row
 * and an Option-click both take: a website to the default browser, a file
 * to its own app and a folder to the system's file manager. None for what
 * already opens outside on a click (a mail link, another app's) or has no
 * place outside the app (a chat, a tab, a setting).
 */
export function useOutsideOf() {
  const openExternalLink = useOpenExternalLink();
  return (
    target: OpenTarget,
    { addReferral = true }: { addReferral?: boolean } = {},
  ): OutsideWay | undefined => {
    if (target.kind === "page") {
      const { url } = target;
      return isWebPage(url)
        ? {
            app: { url },
            run: () => {
              openExternalLink(url, { addReferral });
            },
          }
        : undefined;
    }
    if (target.kind !== "path") {
      return undefined;
    }
    const hostPath = () => hostPathOfTarget(target);
    return {
      app: {
        hostPath,
        isFolder: isFolderPath(target.path),
        key: `${target.chatId ?? ""}:${target.path}`,
      },
      run: () => {
        hostPath().then(
          (found) => {
            // As `useOpenFile` opens one, asked without a query client, which
            // not every surface drawing a link has.
            rpcClient.utils.openPath
              .call({ filepath: found })
              .catch((error: unknown) => {
                toast.error("Couldn’t open the file", {
                  cause: error,
                  line: fileLine({ path: found }),
                });
              });
          },
          (error: unknown) => {
            toast.error("Couldn’t find it on this computer", {
              cause: error,
              line: target.path,
            });
          },
        );
      },
    };
  };
}

/**
 * Everywhere this target can be opened from where it is drawn, in the order a
 * menu should list them, the first being what a plain click does.
 *
 * The single answer to "what can be done with this thing", so the menu a right
 * click raises, what a left click does, and what a middle click does are three
 * readings of one list rather than three implementations that drift. A left
 * click never asks: it opens in the app wherever the app has a place, and the
 * OS browser is a row of the menu, chosen on purpose.
 *
 * What is on the list is decided by the surface rather than by the component:
 * a surface that says where pages go opens a page there, anything else
 * (Settings, setup, a dialog) opens it in the OS browser, and a window with
 * tabs also offers a tab of its own.
 *
 * Asked per target, for a list whose rows each name a different one: a row
 * cannot call a hook of its own, so the surface reads what it is once and
 * asks per row. Everything conditional lives past this line.
 */
function useDestinationsFor(): (
  target: OpenTarget,
  options?: OpenAsked,
) => OpenDestination[] {
  const appWindow = useContext(WindowContext);
  const openPageOnSurface = useContext(PageOpenContext);
  const openPathOnSurface = useContext(FileOpenContext);
  const openExternalLink = useOpenExternalLink();
  const from = useContext(GroupTabContext)?.id;
  const bookmarkRowOf = useTargetBookmarkRow();
  const fileRowRuns = useFileRowRuns();
  const outsideOf = useOutsideOf();

  return (target, { addReferral = true, isLink = false, title } = {}) => {
    const copyable = copyableOf(target);
    const runs: RowRuns = {};
    if (copyable) {
      runs.copy = {
        run: () => {
          void copiedValue(target, copyable.value)
            .then((value) => navigator.clipboard.writeText(value))
            .catch((error: unknown) => {
              toast.error(`Couldn’t ${copyable.label.toLowerCase()}`, {
                cause: error,
              });
            });
        },
      };
    }
    // Keeping it, where the window has places of its own.
    const bookmarkRow = appWindow
      ? bookmarkRowOf(
          target.kind === "path" && target.chatId === undefined
            ? {
                ...target,
                ...(appWindow.chatId === undefined
                  ? {}
                  : { chatId: appWindow.chatId }),
              }
            : target,
          title,
          isLink,
        )
      : undefined;
    if (bookmarkRow) {
      runs.bookmark = bookmarkRow;
    }
    const surface: LinkSurface = {
      bookmarks: bookmarkRow !== undefined,
      copiesPath: true,
      downloads: false,
      hasSplits: appWindow !== null,
      hasTabs: appWindow !== null,
      opensHere: false,
      opensOutside: true,
    };
    const rowsOf = (kind: LinkKind, on: LinkSurface) =>
      destinationsOf(
        linkMenuRows(kind, on, {
          noun: isLink ? "link" : "item",
          words: fileRowWords(),
        }),
        runs,
      );

    if (target.kind === "page") {
      const { url } = target;
      // A scheme the OS hands to another program has one destination wherever it
      // is clicked. Offering the app's browser for a `mailto:` would be offering
      // to open a page that does not exist.
      if (!isWebPage(url)) {
        runs.open = {
          run: () => {
            // An app address none of the window's screens opens (several
            // tabs in one `files` link) is the app's to read, not the OS's.
            if (isInstrumentAddress(url)) {
              rpcClient.window.openLink
                .call({ url })
                .catch((error: unknown) => {
                  toast.error("Couldn’t open that link", { cause: error });
                });
              return;
            }
            openExternalLink(url, { addReferral });
          },
        };
        const kind = linkKindOf(url);
        if (kind === "mail") {
          runs.open.opensInMailApp = true;
        }
        return rowsOf(kind === "mail" ? kind : "other", surface);
      }
      // The surface's own place for a page, or the default browser where
      // the surface has none: a page is never opened beside a chat by
      // something that is not that chat's.
      if (openPageOnSurface) {
        runs.open = {
          run: () => {
            openPageOnSurface(url);
          },
        };
      }
      const outside = outsideOf(target, { addReferral });
      if (outside) {
        runs.openBrowser = { run: outside.run };
      }
      // The Mac's share menu, as a page's own ⋮ offers it.
      if (isMacOS()) {
        runs.share = {
          run: () => {
            rpcClient.browser.page.share
              .call({ url })
              .catch((error: unknown) => {
                toast.error("Couldn’t share that", { cause: error });
              });
          },
        };
      }
      if (appWindow) {
        Object.assign(
          runs,
          placeRuns((options) => {
            appWindow.openPage(url, options);
          }, from),
        );
      }
      return rowsOf("web", {
        ...surface,
        opensHere: runs.open !== undefined,
        shares: runs.share !== undefined,
      });
    }

    if (target.kind === "path") {
      const { path, place } = target;
      // What shows the file where it is, from where it is on this computer.
      const fileRows = fileRowRuns(
        () => hostPathOfTarget(target),
        isFolderPath(path) ? "folder" : "file",
      );
      const outside = outsideOf(target);
      if (outside && "hostPath" in outside.app) {
        runs.openWith = {
          opensInDefaultApp: outside.app.hostPath,
          run: outside.run,
        };
      }
      Object.assign(runs, {
        ...(fileRows.info ? { info: fileRows.info } : {}),
        ...(fileRows.preview ? { preview: fileRows.preview } : {}),
        ...(fileRows.share ? { share: fileRows.share } : {}),
        ...(fileRows.showInFileManager
          ? { showInFileManager: fileRows.showInFileManager }
          : {}),
        ...(fileRows.showInFiles ? { showInFiles: fileRows.showInFiles } : {}),
      });
      const shows = {
        info: runs.info !== undefined,
        previews: runs.preview !== undefined,
        shares: runs.share !== undefined,
        showsInFileManager: runs.showInFileManager !== undefined,
        showsInFiles: true,
      };
      if (!openPathOnSurface) {
        return rowsOf("file", {
          ...surface,
          ...shows,
          bookmarks: false,
          hasSplits: false,
          hasTabs: false,
        });
      }
      runs.open = {
        run: () => {
          openPathOnSurface(path, place === undefined ? undefined : { place });
        },
      };
      if (appWindow) {
        Object.assign(
          runs,
          placeRuns((options) => {
            openPathOnSurface(
              path,
              place === undefined ? options : { ...options, place },
            );
          }, from),
        );
      }
      return rowsOf("file", { ...surface, ...shows, opensHere: true });
    }

    const { href } = target;
    if (!appWindow) {
      return rowsOf("app", surface);
    }
    runs.open = {
      run: () => {
        appWindow.openScreen(href);
      },
    };
    // A tab group or a tab is no screen: the window brings it up where it
    // is (`openLinkAddress`), so it has no new tab, window, split or group
    // to open in.
    const { kind } = matchScreen(href);
    if (kind === "tabGroup" || kind === "windowTab") {
      return rowsOf("app", {
        ...surface,
        hasSplits: false,
        hasTabs: false,
        opensHere: true,
      });
    }
    Object.assign(
      runs,
      placeRuns((options) => {
        appWindow.openScreen(href, options);
      }, from),
    );
    return rowsOf("app", { ...surface, opensHere: true });
  };
}
