import { useAddBookmark } from "@/client/bookmarks/actions";
import { fileAddressOf } from "@/client/bookmarks/address";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import {
  type OpenOptions,
  WindowContext,
} from "@/client/components/window/context";
import { GroupTabContext } from "@/client/components/window/group-tab";
import { useShowRightClickMenu } from "@/client/components/window/right-click-menu";
import { segmentsOf } from "@/client/components/window/host-path";
import { chatOfHref } from "@/client/components/window/window-href";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import {
  copyableOf,
  isWebPage,
  type OpenTarget,
} from "@/client/lib/open-target";
import { commandKeyHeld } from "@/client/lib/utils";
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
import { isInstrumentAddress } from "@instrument-org/shared";
import { safe } from "@orpc/client";
import { useContext } from "react";
import { toast } from "@/client/lib/toast";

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
export interface OpenDestination {
  /** Stable across surfaces. */
  id:
    | "bookmark"
    | "copy"
    | "open"
    | "openBrowser"
    | "openNewGroup"
    | "openNewTab"
    | "openNewWindow"
    | "openSplit";
  label: string;
  run: () => void;
  /** Open in New Tab's tab waiting behind, as a Cmd-click or a middle click asks. */
  runBehind?: () => void;
}

/** The rows after the places a thing opens: keeping it and copying it. */
const isKeepingRow = (destination: OpenDestination) =>
  destination.id === "bookmark" || destination.id === "copy";

/**
 * Raises the destinations as the window's right-click menu, keeping and
 * copying set apart from the places a thing opens.
 */
export function useShowOpenMenu() {
  const showMenu = useShowRightClickMenu();
  return (
    event: Pick<React.MouseEvent, "clientX" | "clientY">,
    destinations: OpenDestination[],
  ) => {
    showMenu(
      event,
      destinations.flatMap((destination, index) => {
        const before = destinations[index - 1];
        return [
          ...(isKeepingRow(destination) && before && !isKeepingRow(before)
            ? [{ separator: true as const }]
            : []),
          { label: destination.label, run: destination.run },
        ];
      }),
    );
  };
}

/** How a surface asks for a target's gestures. */
interface OpenAsked {
  addReferral?: boolean;
  /**
   * A link in text: its menu reads as a browser's does over a link (Open
   * Link in New Tab, Bookmark Link), and leaves out the plain Open a click
   * does, which opens beside rather than in place of what the link is in.
   */
  isLink?: boolean;
  /**
   * A link a plain click opens in a new tab in front, right after the tab
   * it is in, as a browser opens a `target="_blank"` link: one to a website
   * from a built-in page. Where the window has no tabs, the click opens it
   * where it would anyway.
   */
  opensNewTab?: boolean;
  title?: string;
}

/** The same gestures, for a list whose rows each name a different target. */
export function useGesturesFor() {
  const destinationsFor = useDestinationsFor();
  const showOpenMenu = useShowOpenMenu();
  return (target: OpenTarget, options?: OpenAsked) => {
    const destinations = destinationsFor(target, options);
    const menu =
      options?.isLink === true
        ? destinations.filter((destination) => destination.id !== "open")
        : destinations;
    // The first place on the list, which is the surface's own wherever it
    // has one: the OS browser is first only where the surface has none.
    const primary = destinations.find(
      (destination) => destination.id !== "copy",
    );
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
      open: () => (options?.opensNewTab === true ? inFront : primary)?.run(),
      openInFront: () => inFront?.run(),
      openInNewTab: () => separate?.run(),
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
        showOpenMenu(event, menu);
      },
      /** The rows, for a surface that draws a menu of its own. */
      destinations,
      /** The same clicks, with the surface's own open on a plain click. */
      opening: (open: () => void) =>
        openClickGestures({
          open,
          openInFront: () => inFront?.run(),
          openInNewTab: () => separate?.run(),
        }),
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

/**
 * The clicks every openable row and card answers the same way: a plain click
 * opens it where the surface says, a Cmd-click (Ctrl off macOS) or a middle
 * click opens it in a tab of its own behind the one up, the way a browser
 * opens a link, and a Shift-click, or either of those with Shift, in a tab of
 * its own in front (`openInFront`, the background tab where none is given).
 */
export function openClickGestures({
  open,
  openInFront,
  openInNewTab,
}: {
  open: () => void;
  openInFront?: () => void;
  openInNewTab: () => void;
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
      if (wantsNewWindow(event)) {
        inFront();
      } else if (wantsNewTab(event)) {
        (event.shiftKey ? inFront : openInNewTab)();
      } else {
        open();
      }
    },
    /** The middle button's own answer, scrolling, kept from starting over a row it opens. */
    onMouseDown: (event: ClickEvent) => {
      if (event.button === MIDDLE_BUTTON) {
        event.preventDefault();
      }
    },
  };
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

/**
 * The places of the window's own a link or a file opens in from its menu,
 * after its own Open, in this order wherever one is offered: Open in Split,
 * on the other side from the tab the menu was raised in, made where the
 * group has one side; Open in New Tab, in front; Open in New
 * Tab Group; and Open in New Window. A link's rows say Open Link, as a
 * browser's do. `open` opens the target with the options the row picked.
 */
export function useWindowPlaces() {
  const from = useContext(GroupTabContext)?.id;
  return (
    open: (options: OpenOptions) => void,
    { isLink = false }: { isLink?: boolean } = {},
  ): OpenDestination[] => {
    const opens = isLink ? "Open Link" : "Open";
    return [
      {
        id: "openSplit",
        label: `${opens} in Split`,
        run: () => {
          open({ into: "split", ...(from === undefined ? {} : { from }) });
        },
      },
      {
        id: "openNewTab",
        label: `${opens} in New Tab`,
        run: () => {
          open({ newTab: true });
        },
        runBehind: () => {
          open({ behind: true, newTab: true });
        },
      },
      {
        id: "openNewGroup",
        label: `${opens} in New Tab Group`,
        run: () => {
          open({ into: "group" });
        },
      },
      {
        id: "openNewWindow",
        label: `${opens} in New Window`,
        run: () => {
          open({ into: "window" });
        },
      },
    ];
  };
}

/**
 * The Add to Bookmarks row of a menu over a file, or Bookmark Link over a
 * link, keeping the address and title `keep` works out when it is picked.
 */
export function useBookmarkRow() {
  const addBookmark = useAddBookmark();
  return (
    keep: () => Promise<{ title: string; url: string }>,
    { isLink = false }: { isLink?: boolean } = {},
  ): OpenDestination => ({
    id: "bookmark",
    label: isLink ? "Bookmark Link" : "Add to Bookmarks",
    run: () => {
      void keep()
        .then(addBookmark)
        .catch((error: unknown) => {
          toast.error("Couldn't add to Bookmarks", { cause: error });
        });
    },
  });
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
          title: title ?? segmentsOf(hostPath).at(-1) ?? hostPath,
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
  const placesOf = useWindowPlaces();
  const bookmarkRowOf = useTargetBookmarkRow();

  return (target, { addReferral = true, isLink = false, title } = {}) => {
    const opens = isLink ? "Open Link" : "Open";
    const copyable = copyableOf(target);
    const copy: OpenDestination[] = copyable
      ? [
          {
            id: "copy",
            label: copyable.label,
            run: () => {
              void copiedValue(target, copyable.value)
                .then((value) => navigator.clipboard.writeText(value))
                .catch((error: unknown) => {
                  toast.error(`Couldn't ${copyable.label.toLowerCase()}`, {
                    cause: error,
                  });
                });
            },
          },
        ]
      : [];
    // Keeping it and copying it, after the places, where the window has
    // places of its own.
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
    const keeping = [...(bookmarkRow ? [bookmarkRow] : []), ...copy];

    if (target.kind === "page") {
      const { url } = target;
      // A scheme the OS hands to another program has one destination wherever it
      // is clicked. Offering the app's browser for a `mailto:` would be offering
      // to open a page that does not exist.
      if (!isWebPage(url)) {
        return [
          {
            id: "openBrowser",
            label: opens,
            run: () => {
              // An app address none of the window's screens opens (several
              // tabs in one `files` link) is the app's to read, not the OS's.
              if (isInstrumentAddress(url)) {
                rpcClient.window.openLink
                  .call({ url })
                  .catch((error: unknown) => {
                    toast.error("Couldn't open that link", { cause: error });
                  });
                return;
              }
              openExternalLink(url, { addReferral });
            },
          },
          ...copy,
        ];
      }
      return [
        // The surface's own place for a page, or the default browser where
        // the surface has none: a page is never opened beside a chat by
        // something that is not that chat's.
        openPageOnSurface
          ? {
              id: "open" as const,
              label: opens,
              run: () => {
                openPageOnSurface(url);
              },
            }
          : {
              id: "openBrowser" as const,
              label: `${opens} in Default Browser`,
              run: () => {
                openExternalLink(url, { addReferral });
              },
            },
        ...(appWindow
          ? placesOf(
              (options) => {
                appWindow.openPage(url, options);
              },
              { isLink },
            )
          : []),
        ...keeping,
      ];
    }

    if (target.kind === "path") {
      const { path } = target;
      if (!openPathOnSurface) {
        return copy;
      }
      return [
        {
          id: "open",
          label: "Open",
          run: () => {
            openPathOnSurface(path);
          },
        },
        ...(appWindow
          ? placesOf((options) => {
              openPathOnSurface(path, options);
            })
          : []),
        ...keeping,
      ];
    }

    const { href } = target;
    if (!appWindow) {
      return copy;
    }
    return [
      {
        id: "open",
        label: opens,
        run: () => {
          appWindow.openScreen(href);
        },
      },
      ...placesOf(
        (options) => {
          appWindow.openScreen(href, options);
        },
        { isLink },
      ),
      ...keeping,
    ];
  };
}
