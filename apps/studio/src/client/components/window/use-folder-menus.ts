import { shownName } from "@instrument-org/shared";
import {
  type FileSystemHandle,
  type FileSystemItem,
} from "@/client/components/extend/file-system-types";
import {
  useBookmarkRow,
  useWindowPlaces,
} from "@/client/hooks/use-open-target";
import { useBookmarkActions } from "@/client/bookmarks/actions";
import { fileAddressOf } from "@/shared/bookmark-address";
import { getComputerFileAddress } from "@/client/lib/computer-file-url";
import { downloadFile } from "@/client/lib/file-actions";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { toast } from "@/client/lib/toast";
import { type RefObject, useRef, useState } from "react";

import { infoItemOf, lookTargetOf } from "./computer-page-rows";
import { useWindow } from "./context";
import { type FileInfoItem } from "./file-info";
import {
  fileActionFailed,
  fileTabOf,
  hostPathOfItem,
  type useKeptInPlace,
} from "./finder-actions";
import { type FolderMenuActions } from "./folder-menu";
import { type LookTarget } from "./look-at";
import { useAddToChatBeside } from "./use-add-to-chat-beside";
import { type useFinderFileActions } from "./use-finder-file-actions";
import { type useFolderDrop } from "./use-folder-drop";
import { type useFolderPaste } from "./use-folder-paste";
import { type useOpenItems } from "./use-open-items";

type FileActions = ReturnType<typeof useFinderFileActions>;
type OpenItems = ReturnType<typeof useOpenItems>;

/** What the Computer page's menus are open on, and what each of their items does. */
export function useFolderMenus({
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
}: {
  allSelectedPaths: readonly string[];
  browserRef: RefObject<HTMLDivElement | null>;
  copyFiles: FileActions["copyFiles"];
  copyPaths: FileActions["copyPaths"];
  current: string;
  cutFiles: FileActions["cutFiles"];
  dropHandlers: ReturnType<typeof useFolderDrop>["dropHandlers"];
  duplicate: FileActions["duplicate"];
  favorites: readonly { path: string }[];
  fileSystemRef: RefObject<FileSystemHandle | null>;
  focusBrowser: () => void;
  folderOnScreenPath: string | undefined;
  hasPreviewSpace: boolean;
  /** What the info card says of everything selected. */
  infoItems: FileInfoItem[];
  isApp: OpenItems["isApp"];
  keptInPlace: ReturnType<typeof useKeptInPlace>;
  moveClipboardInto: ReturnType<typeof useFolderPaste>["moveClipboardInto"];
  newFolderIn: FileActions["newFolderIn"];
  onInfoShow: ((items: FileInfoItem[]) => void) | undefined;
  onQuickLook:
    | ((target: LookTarget, from?: () => Element | null) => void)
    | undefined;
  onScreen: string;
  openFile: OpenItems["openFile"];
  openInTabs: OpenItems["openInTabs"];
  openInWindow: OpenItems["openInWindow"];
  openSeveral: OpenItems["openSeveral"];
  opensOutside: OpenItems["opensOutside"];
  packagePaths: ReadonlySet<string>;
  pasteTarget: ReturnType<typeof useFolderPaste>["pasteTarget"];
  rootTo: (folder: string, prefix?: string) => void;
  selectedItems: FileSystemItem[];
  sidebarChangeFailed: () => void;
  trash: FileActions["trash"];
}) {
  const { openScreen } = useWindow();
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const { bookmarkOf } = useBookmarkActions();
  const addToChat = useAddToChatBeside();
  // What the folder's own menu is open on. Nothing means the menu came up on
  // the folder's empty space, where the things to do are to the folder.
  const [menuItem, setMenuItem] = useState<FileSystemItem>();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  // What a menu item asked for that needs the keyboard, done once the menu
  // has let go of it. A closing menu keeps it for as long as it takes to fade
  // out, so a name field opened any sooner lost it at once, and a field that
  // loses the keyboard with its name unchanged closes.
  const afterMenu = useRef<(() => void) | null>(null);
  const afterMenuClosed = () => {
    afterMenu.current?.();
    afterMenu.current = null;
  };
  /** What the folder's menus do to a row, or to the folder where there is none. */
  const menuActionsFor = (item: FileSystemItem | undefined) => {
    // A row of several selected stands for all of them, as it does in the
    // Finder's menu.
    const group =
      item &&
      allSelectedPaths.length > 1 &&
      allSelectedPaths.includes(item.path)
        ? selectedItems
        : undefined;
    const picked = group ?? (item ? [item] : []);
    return {
      ...menuActionsForOne(item),
      kept: picked.map(keptInPlace).find(Boolean),
      spacePagesPreview: hasPreviewSpace,
      onCopy: () => void copyFiles(picked),
      onCut: () => void cutFiles(picked),
      onDuplicate: () => void duplicate(picked),
      onInfo:
        onInfoShow && picked.length > 0
          ? () => {
              onInfoShow(group ? infoItems : picked.flatMap(infoItemOf));
            }
          : undefined,
      onTrash: () => void trash(picked),
      ...(group
        ? {
            onOpen: () => {
              openSeveral(group);
            },
            onOpenInNewTab: () => {
              openInTabs(group, { behind: false });
            },
            onOpenInNewWindow: () => {
              openInWindow(group);
            },
            bookmark: undefined,
            onAddToChat: undefined,
            onOpenInNewGroup: undefined,
            onOpenInSplit: undefined,
            onQuickLook: undefined,
            onRename: undefined,
            onSaveCopy: undefined,
            opensOutside: undefined,
            favorite: undefined,
            group,
          }
        : {}),
    };
  };
  // The places a row opens in that one thing can: across from this tab, a
  // tab group of its own, and a bookmark.
  const placesOfOne = (item: FileSystemItem | undefined) => {
    const itemPath = hostPathOfItem(item);
    if (!item || !itemPath) {
      return {};
    }
    const isFolder = item.kind === "folder";
    const opens = placesOf((options) => {
      openScreen(isFolder ? folderHref(itemPath) : fileHref(itemPath), options);
    });
    const placed = (id: "openNewGroup" | "openSplit") =>
      opens.find((open) => open.id === id)?.run;
    const address = fileAddressOf(itemPath, { isFolder });
    const kept = bookmarkOf(address);
    return {
      bookmark: {
        isKept: kept !== undefined,
        onToggle: bookmarkRow(
          async () => ({
            title: shownName(itemPath),
            url: address,
          }),
          { kept },
        ).run,
      },
      onOpenInNewGroup: placed("openNewGroup"),
      onOpenInSplit: placed("openSplit"),
    };
  };
  const menuActionsForOne = (item: FileSystemItem | undefined) => ({
    ...placesOfOne(item),
    opensOutside: ((): FolderMenuActions["opensOutside"] => {
      const tab = item?.kind === "file" ? fileTabOf(item) : undefined;
      if (!tab || !opensOutside(tab)) {
        return undefined;
      }
      return isApp(tab) ? "app" : "file";
    })(),
    onAddToChat: (() => {
      const itemPath = hostPathOfItem(item);
      return addToChat && item && itemPath
        ? () => {
            // A folder is named with its separator, as a reply names one.
            addToChat(item.kind === "folder" ? `${itemPath}/` : itemPath);
          }
        : undefined;
    })(),
    onCopyPath: () => void copyPaths(item ? [item] : []),
    paste:
      folderOnScreenPath === undefined
        ? undefined
        : {
            into: shownName(folderOnScreenPath),
            onPaste: () => {
              afterMenu.current = () => {
                focusBrowser();
                pasteTarget.name(onScreen);
                void rpcClient.files.paste.call().catch((error: unknown) => {
                  toast.error("Couldn’t paste", { cause: error });
                });
              };
            },
            onMove: () => {
              afterMenu.current = () => {
                focusBrowser();
                moveClipboardInto({
                  hostPath: dropHandlers.dropHostPathOf(onScreen || current),
                  prefix: onScreen || current,
                });
              };
            },
          },
    onNewFolder:
      folderOnScreenPath === undefined
        ? undefined
        : () => {
            void newFolderIn({
              hostPath: folderOnScreenPath,
              prefix: onScreen,
            });
          },
    onOpen: () => {
      if (item?.kind === "file") {
        openFile(item);
      }
    },
    onOpenInNewTab: () => {
      openInTabs(item ? [item] : [], { behind: false });
    },
    onOpenInNewWindow: () => {
      openInWindow(item ? [item] : []);
    },
    onQuickLook: (() => {
      const target = item ? lookTargetOf(item) : undefined;
      return onQuickLook && item && target
        ? () => {
            onQuickLook(
              target,
              () =>
                browserRef.current?.querySelector(
                  `[data-file-system-item="${CSS.escape(item.path)}"]`,
                ) ?? null,
            );
          }
        : undefined;
    })(),
    onSaveCopy: (() => {
      const tab = item?.kind === "file" ? fileTabOf(item) : undefined;
      return tab && !packagePaths.has(tab.hostPath)
        ? () =>
            void downloadFile({
              filename: tab.name,
              hostPath: tab.hostPath,
              url: getComputerFileAddress(tab.hostPath),
            })
        : undefined;
    })(),
    onShowPackageContents: (() => {
      const packagePath = hostPathOfItem(item);
      return packagePath && packagePaths.has(packagePath)
        ? () => {
            rootTo(packagePath);
          }
        : undefined;
    })(),
    onRename: () => {
      const renaming = item?.path;
      if (renaming === undefined) {
        return;
      }
      afterMenu.current = () => {
        fileSystemRef.current?.startRename(renaming);
      };
    },
    favorite: (() => {
      const folderPath = hostPathOfItem(item);
      if (item?.kind !== "folder" || !folderPath) {
        return undefined;
      }
      const isFavorite = favorites.some((place) => place.path === folderPath);
      return {
        isFavorite,
        onToggle: () =>
          void (
            isFavorite
              ? rpcClient.preferences.removeFavoritePlace
              : rpcClient.preferences.addFavoritePlace
          )
            .call({ path: folderPath })
            .catch(sidebarChangeFailed),
      };
    })(),
    onReveal: () =>
      void rpcClient.utils.showFileInFolder
        .call({ filepath: hostPathOfItem(item) })
        .catch((error: unknown) => {
          fileActionFailed(
            `Couldn’t show it in ${osConventions().inFileManager}`,
            error,
          );
        }),
  });
  return {
    afterMenuClosed,
    isMenuOpen,
    menuActionsFor,
    menuItem,
    setIsMenuOpen,
    setMenuItem,
  };
}
