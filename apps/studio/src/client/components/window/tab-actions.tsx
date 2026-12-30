import { visitIdOf } from "@/shared/window/tab-history";
import { type WindowTab } from "@/shared/window/window-tab";
import { useAddBookmark, useBookmarkActions } from "@/client/bookmarks/actions";
import { addressOfTab } from "@/shared/bookmark-address";
import {
  RevealInFolderIcon,
  ShowInFolderIcon,
} from "@/client/components/icons/reveal-in-folder";
import { openPageFind } from "@/client/hooks/use-browser-find";
import {
  openInAppTargetOfUrl,
  useOpenInApp,
} from "@/client/hooks/use-open-in-app";
import { getGuest } from "@/client/lib/browser-pool";
import {
  hasFilesView,
  revealInFileManager,
  showInFolder,
  showInFolderLabel,
} from "@/client/lib/show-in-files";
import { printFile } from "@/client/lib/print-file";
import { toast } from "@/client/lib/toast";
import { isPrintableFile } from "@/shared/print-file";
import { osConventions } from "@/client/lib/utils";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { browserTargetOf } from "@instrument-org/workspace/client";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { StarFillIcon } from "@/client/components/icons/two-state-icons";

import { chatHeadActions, useChatActionsFor } from "./chat-actions";
import { useScheduleInBox } from "./schedule-in-box";
import { askChatHead } from "./chat-head-requests";
import { type Chat } from "./chats";
import { liveProject } from "./project-wells";
import { type RowAction } from "./row-shell";
import { chatOfTab } from "@/shared/window/tab-model";
import { useBookmarkEdits } from "./bookmark-edits";
import { matchScreen } from "@/shared/window/window-href";

/** One thing a tab offers, in its own menu and in the command menu alike. */
export type TabAction = RowAction;

/**
 * What any tab offers for the address it stands at, in the order its menu
 * lists them: keeping it as a bookmark or no longer, and for a page,
 * reloading it and copying its address. A tab with no address to keep
 * offers none. Answered for any tab by one set of hooks, so a strip asks
 * once and reads each tab's.
 */
export function useTabActionsFor(): (
  tab: WindowTab,
  title: string,
) => TabAction[] {
  const bookmarks = useBookmarkActions();
  const addBookmark = useAddBookmark();
  const bookmarkEdits = useBookmarkEdits();
  return (tab, title) => {
    const address = addressOfTab(tab);
    const kept =
      address === undefined ? undefined : bookmarks.bookmarkOf(address);
    const pageUrl =
      tab.kind === "page" ? (tab.url ?? tab.openedUrl) : undefined;
    return [
      ...(address === undefined
        ? []
        : [
            {
              icon: (
                <StarFillIcon
                  className="size-4"
                  isFilled={kept !== undefined}
                />
              ),
              id: "bookmark",
              label: kept ? "Remove from Bookmarks" : "Add to Bookmarks",
              run: () => {
                if (kept) {
                  bookmarkEdits.remove(kept);
                } else {
                  addBookmark({ title, url: address });
                }
              },
            },
          ]),
      ...(pageUrl === undefined
        ? []
        : [
            {
              chord: WINDOW_SHORTCUTS.reloadPage.accelerator,
              icon: <ArrowClockwiseIcon className="size-4" />,
              id: "reload",
              label: "Reload",
              run: () => {
                getGuest(browserTargetOf(visitIdOf(tab)))?.reload();
              },
            },
            {
              icon: <CopyIcon className="size-4" />,
              id: "copy-url",
              label: "Copy Link",
              run: () => {
                void navigator.clipboard.writeText(pageUrl);
              },
            },
          ]),
    ];
  };
}

/** The file a tab shows, by its path on this computer; none for any other tab. */
function fileOfTab(tab: WindowTab): string | undefined {
  if (tab.kind !== "screen") {
    return undefined;
  }
  const screen = matchScreen(tab.href);
  return screen.kind === "computer" && screen.file !== undefined
    ? expandHomePath(screen.file, window.api.homeDir)
    : undefined;
}

/**
 * What the command menu offers for the tab in front, and what that tab is: a
 * chat's own menu (`useChatActionsFor`,
 * `chatHeadActions`), and for a page or a file, the tab's own actions
 * (`useTabActionsFor`) with the ways out of the app its row has. Each is in
 * the order the menu lists them before anything is typed. Nothing for a tab
 * that is none of the three.
 */
export function useFrontTabActions({
  chats,
  tab,
  title,
}: {
  chats: readonly Chat[];
  /** The tab up on the side with the keyboard. */
  tab: undefined | WindowTab;
  /** What the tab is called, which a bookmark of it is named. */
  title: string;
}): undefined | { actions: TabAction[]; kind: "chat" | "file" | "page" } {
  const chatActionsFor = useChatActionsFor();
  const scheduleFor = useScheduleInBox();
  const tabActionsFor = useTabActionsFor();
  const projects =
    useQuery(rpcClient.workspace.projects.list.queryOptions()).data ?? [];
  const pageUrl = tab?.kind === "page" ? (tab.url ?? tab.openedUrl) : undefined;
  const filePath = tab === undefined ? undefined : fileOfTab(tab);
  const openIn = useOpenInApp(
    filePath === undefined
      ? openInAppTargetOfUrl(pageUrl)
      : { hostPath: filePath },
  );
  if (tab === undefined) {
    return undefined;
  }
  const chatId = chatOfTab(tab);
  const chat = chats.find((each) => each.id === chatId);
  if (chat) {
    const ask = (what: Parameters<typeof askChatHead>[1]) => () => {
      askChatHead(tab.id, what);
    };
    const all: TabAction[] = [
      ...chatActionsFor(chat).map((action) =>
        // Archiving puts the chat's tab away, as its own menu's does.
        action.id === "archive"
          ? {
              ...action,
              chord: WINDOW_SHORTCUTS.archiveChat.accelerator,
              run: () => {
                action.run();
                askChatHead(tab.id, "archived");
              },
            }
          : action.id === "read" || action.id === "unread"
            ? { ...action, chord: WINDOW_SHORTCUTS.markUnread.accelerator }
            : action.id === "unarchive"
              ? { ...action, chord: WINDOW_SHORTCUTS.archiveChat.accelerator }
              : action,
      ),
      ...chatHeadActions({
        isFiled:
          chat.project !== undefined &&
          liveProject(chat.project, projects) !== undefined,
        onDelete: ask("delete"),
        onProject: ask("project"),
        onRename: ask("rename"),
        schedule: scheduleFor(chat),
      }),
    ];
    return {
      actions: CHAT_ORDER.flatMap((id) =>
        all.filter((action) => action.id === id),
      ),
      kind: "chat",
    };
  }
  const own = tabActionsFor(tab, title);
  const leave: TabAction = {
    icon: <ArrowSquareOutIcon className="size-4" />,
    id: "open-in-app",
    label: openIn.label,
    run: openIn.open,
  };
  if (filePath !== undefined) {
    return {
      actions: [
        ...own,
        leave,
        ...(hasFilesView()
          ? [
              {
                icon: <ShowInFolderIcon className="size-4" kind="file" />,
                id: "show-in-files",
                label: showInFolderLabel(),
                run: () => {
                  void showInFolder(filePath, { kind: "file" });
                },
              },
            ]
          : []),
        {
          icon: <RevealInFolderIcon className="size-4" />,
          id: "show-in-file-manager",
          label: osConventions().showInFileManager,
          run: () => {
            void revealInFileManager(filePath);
          },
        },
        ...(isPrintableFile(filePath)
          ? [
              {
                chord: WINDOW_SHORTCUTS.printPage.accelerator,
                icon: <PrinterIcon className="size-4" />,
                id: "print",
                label: "Print…",
                run: () => {
                  void printFile(filePath);
                },
              },
            ]
          : []),
        {
          icon: <CopyIcon className="size-4" />,
          id: "copy-path",
          label: "Copy Path",
          run: () => {
            void navigator.clipboard
              .writeText(filePath)
              .catch((error: unknown) => {
                toast.error("Couldn’t copy the path", { cause: error });
              });
          },
        },
      ],
      kind: "file",
    };
  }
  if (pageUrl === undefined || pageUrl === "about:blank") {
    return undefined;
  }
  const targetId = browserTargetOf(visitIdOf(tab));
  return {
    actions: [
      ...own.filter((action) => action.id !== "reload"),
      ...(openInAppTargetOfUrl(pageUrl) ? [leave] : []),
      ...own.filter((action) => action.id === "reload"),
      {
        chord: WINDOW_SHORTCUTS.findInPage.accelerator,
        icon: <MagnifyingGlassIcon className="size-4" />,
        id: "find",
        label: "Find in Page",
        run: () => {
          openPageFind(targetId);
        },
      },
      {
        chord: WINDOW_SHORTCUTS.printPage.accelerator,
        icon: <PrinterIcon className="size-4" />,
        id: "print",
        label: "Print…",
        run: () => {
          getGuest(targetId)?.print();
        },
      },
    ],
    kind: "page",
  };
}

/**
 * A chat's actions in the order the command menu lists them, the ones
 * reached for most first, since only the first few are listed before
 * anything is typed.
 */
const CHAT_ORDER = [
  "rename",
  "bookmark",
  "remove-bookmark",
  "project",
  "schedule",
  "archive",
  "unarchive",
  "delete",
  "read",
  "unread",
  "export",
  "feedback",
];
