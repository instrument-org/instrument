import type {
  FileSystemItem,
  FileSystemSortKey,
  FileSystemSortState,
} from "@/client/components/extend/file-system-types";
import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { listingKeys } from "@/client/components/extend/file-system-keys";
import { IconWithFallback } from "@/client/components/icon-with-fallback";
import { OpenTargetIcon } from "@/client/components/open-target-icon";
import { OpenInAppMenuItems } from "@/client/components/open-in-app";
import { OpenWithMenu } from "@/client/components/open-with-menu";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  ContextMenuContent,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/client/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  contextMenuComponents,
  dropdownMenuComponents,
  type MenuComponents,
} from "@/client/components/ui/menu-components";
import { useFoldedRowItems } from "@/client/components/window/folded-row-items";
import { useFileOpenTarget } from "@/client/hooks/use-file-open-target";
import { currentOs, isMacOS } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { ArrowDownIcon } from "@phosphor-icons/react/ArrowDown";
import { ArrowUpIcon } from "@phosphor-icons/react/ArrowUp";
import { ClipboardIcon } from "@phosphor-icons/react/Clipboard";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { FolderPlusIcon } from "@phosphor-icons/react/FolderPlus";
import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { MinusCircleIcon } from "@phosphor-icons/react/MinusCircle";
import { SortAscendingIcon } from "@phosphor-icons/react/SortAscending";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";

import { destinationsOf } from "@/client/hooks/use-open-target";
import { fileRowWords, shareFiles } from "@/client/lib/show-in-files";
import {
  FILE_SURFACES,
  linkMenuRows,
  type LinkSurface,
} from "@/shared/link-menu";

import { fileTabOf, hostPathOfItem } from "./finder-actions";
import { LinkRowItems } from "./place-items";
/**
 * The orders the folder's menu offers, in the Finder's words, each opening in
 * the direction the toolbar's sort opens it in. The recents add the order
 * they were opened in, which is theirs alone.
 */
export const SORT_BY: {
  direction: "asc" | "desc";
  key: FileSystemSortKey;
  label: string;
  recentsOnly?: boolean;
}[] = [
  {
    direction: "desc",
    key: "openedAt",
    label: "Date Last Opened",
    recentsOnly: true,
  },
  { direction: "asc", key: "name", label: "Name" },
  { direction: "asc", key: "kind", label: "Kind" },
  { direction: "desc", key: "updatedAt", label: "Date Modified" },
  { direction: "desc", key: "createdAt", label: "Date Created" },
  { direction: "desc", key: "size", label: "Size" },
];

/** What a row's menus do, by the menu's own components; see `FolderMenu`. */
export type FolderMenuActions = {
  /**
   * Why a folder among what the menu acts on stays where it is
   * (`keptInPlaceOf`): Move to Trash, Rename and Duplicate are there, and
   * off, and the reason is said at the menu's foot.
   */
  kept?: string | undefined;
  /** Puts it in the reply box of the chat beside the folder; left out where there is none, and for several. */
  onAddToChat?: (() => void) | undefined;
  onCopy: () => void;
  onCopyPath: () => void;
  onCut: () => void;
  onDuplicate: () => void;
  /** Adding it to Bookmarks, or removing it; left out for several. */
  bookmark?: { isKept: boolean; onToggle: () => void } | undefined;
  /** Left out where nothing shows a file's info, or the menu is on the folder's empty space. */
  onInfo: (() => void) | undefined;
  /** Left out where there is no folder to make one in. */
  onNewFolder: (() => void) | undefined;
  /** What a double-click does: a folder is gone into, a file opened here. */
  onOpen: () => void;
  /** A folder in a tab of its own, which is the Finder's first answer for one. */
  onOpenInNewTab: () => void;
  /** What it is in a window of its own, several as tabs of one. */
  onOpenInNewWindow: () => void;
  /** The first tab of a new tab group; left out for several. */
  onOpenInNewGroup?: (() => void) | undefined;
  /** On the other side of this tab's group, made where it has one side; left out for several. */
  onOpenInSplit?: (() => void) | undefined;
  /** Left out where nothing shows a file over the page. */
  onQuickLook: (() => void) | undefined;
  /** Space pages the List's preview beside the rows, so Preview shows no key. */
  spacePagesPreview?: boolean;
  /** Left out where there is no field to type a name in. */
  onRename?: () => void;
  onReveal: () => void;
  /** Saves a copy of a file wherever the person picks; left out for a folder, a package and several. */
  onSaveCopy?: (() => void) | undefined;
  /** A package (an app) gone into as the folder it is; left out for anything else. */
  onShowPackageContents?: (() => void) | undefined;
  onTrash: () => void;
  /**
   * Where opening leaves this window: an app that runs, or a file the
   * computer's own app for it opens. Left out for what opens here.
   */
  opensOutside?: "app" | "file" | undefined;
  /** Adding a folder to Favorites, or removing it; left out for anything but one folder. */
  favorite?: { isFavorite: boolean; onToggle: () => void } | undefined;
  /** Files on the clipboard, copied into the folder on screen, by its name; left out where there is no folder. */
  paste?: { into: string; onMove: () => void; onPaste: () => void } | undefined;
  /**
   * What the menu acts on, when it is several selected: what names one thing
   * (Rename, Copy Path, Quick Look, Reveal) is left off, and Open With lists
   * the apps every one of them opens in.
   */
  group?: FileSystemItem[] | undefined;
};

/**
 * What can be done to the thing under the pointer, or to the folder itself
 * where there is nothing under it, in the order the Finder's own menu puts
 * them: opening first, the Trash apart, then what changes the thing, then
 * where it is. Handing it to another program is a row naming the app it
 * usually opens in (`OpenInAppMenuItems`), then a submenu wherever the Mac
 * can name the apps that read it, a folder's included.
 */
export function FolderMenu({
  isRecents = false,
  onClosed,
  onSortKey,
  sort,
  ...props
}: FolderMenuActions & {
  isRecents?: boolean;
  item: FileSystemItem | undefined;
  /** The menu gone, and the keyboard with it. */
  onClosed?: () => void;
  /**
   * With `sort`, the folder's own orders, offered on its empty space; the one
   * in force, chosen again, reverses.
   */
  onSortKey?: (key: FileSystemSortKey) => void;
  sort?: FileSystemSortState;
}) {
  const SortDirectionIcon =
    sort?.direction === "desc" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <ContextMenuContent
      className="min-w-48"
      // Closing hands the keyboard back to what the menu came up over, which
      // lands after a chosen action has already put it somewhere of its own:
      // in the name field a rename just opened, or on the browser. Every item
      // here says where the keyboard goes, so the menu says nothing.
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onClosed?.();
      }}
    >
      <FolderMenuItems
        {...props}
        emptyTail={
          onSortKey && sort ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <SortAscendingIcon className="size-4" />
                <span>Sort By</span>
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="min-w-44">
                <ContextMenuRadioGroup
                  onValueChange={(key) => {
                    const option = SORT_BY.find((entry) => entry.key === key);
                    if (option) {
                      onSortKey(option.key);
                    }
                  }}
                  value={sort.key}
                >
                  {SORT_BY.filter(
                    (option) => isRecents || !option.recentsOnly,
                  ).map((option) => (
                    <ContextMenuRadioItem key={option.key} value={option.key}>
                      {option.label}
                      {option.key === sort.key ? (
                        <SortDirectionIcon
                          aria-hidden={false}
                          role="img"
                          aria-label={
                            sort.direction === "asc"
                              ? "Ascending"
                              : "Descending"
                          }
                          className="ml-auto size-3.5 text-muted-foreground"
                        />
                      ) : null}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null
        }
        menuComponents={contextMenuComponents}
      />
    </ContextMenuContent>
  );
}

/**
 * The toolbar's More menu, the Finder's ⋯: the folder menu for what is
 * selected, or for the folder where nothing is, with New Folder at its head
 * either way, since a list with no empty space to right-click still needs a
 * way to make one. With nothing selected it also opens the folder in another
 * app, its usual one first, since the tab's bar has no other way out.
 */
export function FolderOverflowMenu({
  folded,
  onClosed,
  openIn,
  sidebar,
  ...props
}: FolderMenuActions & {
  /** The folder's views and sort, at the menu's head, where the toolbar has no room for them. */
  folded?: ReactNode;
  item: FileSystemItem | undefined;
  onClosed: () => void;
  /** The folder on screen, which another app can open; the recents and the disks have none. */
  openIn?: { hostPath: string } | undefined;
  /** The places beside the folder, shown or hidden from the menu's foot. */
  sidebar?: { isShown: boolean; onToggle: () => void };
}) {
  // Looked up ahead, so the app's row is named as the menu opens.
  useFileOpenTarget(openIn);
  // In a tab's row, the controls the row folds come first in the menu.
  const rowFolds = useFoldedRowItems();
  const opensFolder = openIn !== undefined && props.item === undefined;
  // The recents with nothing selected have nothing to make or paste.
  const hasFolderItems = Boolean(
    folded || props.item || props.onNewFolder || props.paste || opensFolder,
  );
  if (!hasFolderItems && !sidebar) {
    return null;
  }
  const { Item, Separator } = dropdownMenuComponents;
  return (
    <DropdownMenu onOpenChange={rowFolds.onOpenChange}>
      <ToolbarTooltip label="More">
        <DropdownMenuTrigger asChild>
          <button
            {...rowFolds.triggerProps}
            aria-label="More"
            className={TOOLBAR_ICON_BUTTON_CLASSNAME}
            type="button"
          >
            <DotsThreeIcon className="size-4" weight="bold" />
          </button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent
        align="end"
        className="min-w-48"
        onCloseAutoFocus={(event) => {
          // A folded control picked from the menu is pressed now, and what it
          // opens takes the focus.
          rowFolds.onCloseAutoFocus(event);
          if (event.defaultPrevented) {
            return;
          }
          event.preventDefault();
          onClosed();
        }}
      >
        {rowFolds.items}
        {folded}
        <FolderMenuItems
          {...props}
          menuComponents={dropdownMenuComponents}
          newFolderFirst
        />
        {opensFolder ? (
          <>
            {props.onNewFolder || props.paste ? <Separator /> : null}
            <OpenInAppMenuItems
              menuComponents={dropdownMenuComponents}
              target={openIn}
            />
          </>
        ) : null}
        {sidebar ? (
          <>
            {hasFolderItems ? <Separator /> : null}
            <Item onClick={sidebar.onToggle}>
              <SidebarSimpleIcon className="size-4" />
              <span>{sidebar.isShown ? "Hide Sidebar" : "Show Sidebar"}</span>
            </Item>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The folder menu's rows, drawn by whichever menu holds them. */
export function FolderMenuItems({
  emptyTail,
  item,
  kept,
  menuComponents,
  newFolderFirst = false,
  bookmark,
  onAddToChat,
  onCopy,
  onCopyPath,
  onCut,
  onDuplicate,
  onInfo,
  onNewFolder,
  onOpen,
  onOpenInNewGroup,
  onOpenInNewTab,
  onOpenInNewWindow,
  onOpenInSplit,
  onQuickLook,
  onRename,
  onReveal,
  onSaveCopy,
  onShowPackageContents,
  onTrash,
  opensOutside,
  paste,
  spacePagesPreview,
  favorite,
  group,
}: FolderMenuActions & {
  /** What the menu adds on the folder's empty space, after New Folder. */
  emptyTail?: ReactNode;
  item: FileSystemItem | undefined;
  menuComponents: MenuComponents;
  /** New Folder at the head whatever the menu is about, the way the Finder's ⋯ has it. */
  newFolderFirst?: boolean;
}) {
  const { Item, Separator, Shortcut } = menuComponents;
  const keys = listingKeys(currentOs());
  const tab = item?.kind === "file" ? fileTabOf(item) : undefined;
  const several = group?.length;
  const file = tab && !several ? { hostPath: tab.hostPath } : undefined;
  const { appName, openLabel, opensUnnamed, showOpen } =
    useFileOpenTarget(file);
  // Paste is offered only while the clipboard has files, read as the menu
  // opens on the folder's empty space.
  const clipboard = useQuery({
    ...rpcClient.files.clipboardHasFiles.queryOptions(),
    enabled: !item && paste !== undefined,
    gcTime: 0,
    staleTime: 0,
  });
  const canPaste = clipboard.data?.hasFiles === true;
  const itemHostPath = hostPathOfItem(item);
  // A file the system opens with a helper not worth naming has one way to
  // open, and the Open above already takes it.
  const openIn =
    isMacOS() && itemHostPath && !opensUnnamed
      ? { hostPath: itemHostPath }
      : undefined;
  // What Open With hands over: elsewhere than a Mac, only a file the system
  // names an app for, without a list of the others.
  const openInAppTarget = openIn ?? file;
  // The rest of the selection, opened along with the row in the app picked.
  const openInOthers = (group ?? []).flatMap((each) => {
    const hostPath = hostPathOfItem(each);
    return hostPath && hostPath !== itemHostPath ? [{ hostPath }] : [];
  });
  // Everything the menu acts on, by where it is, which Share hands over.
  const sharedPaths = [
    ...(itemHostPath ? [itemHostPath] : []),
    ...openInOthers.map((each) => each.hostPath),
  ];
  // Where one thing is has no answer for several: Copy Path, Show in, a
  // bookmark and Favorites name one.
  const one = !several;
  const surface: LinkSurface = {
    ...FILE_SURFACES.listing,
    addsToChat: onAddToChat !== undefined,
    bookmarks:
      one && bookmark !== undefined && (bookmark.isKept ? "remove" : true),
    ...(one && favorite
      ? { favorites: favorite.isFavorite ? "remove" : "add" }
      : {}),
    info: onInfo !== undefined,
    opensWith:
      openIn !== undefined ||
      (file !== undefined && showOpen && !opensUnnamed && !opensOutside),
    packages: one && onShowPackageContents !== undefined,
    previews: one && onQuickLook !== undefined,
    savesAs: onSaveCopy !== undefined,
    shares: isMacOS() && sharedPaths.length > 0,
    showsInFiles: one,
  };
  const rows = destinationsOf(
    linkMenuRows("file", surface, {
      noun: "item",
      words: fileRowWords({ inFiles: true }),
    }),
    {
      ...(onAddToChat ? { addToChat: { run: onAddToChat } } : {}),
      ...(one ? { copy: { run: onCopyPath } } : {}),
      copyItem: { run: onCopy },
      ...(keys.cut ? { cut: { run: onCut } } : {}),
      duplicate: { run: onDuplicate },
      ...(favorite ? { favorite: { run: favorite.onToggle } } : {}),
      ...(bookmark ? { bookmark: { run: bookmark.onToggle } } : {}),
      ...(onInfo ? { info: { run: onInfo } } : {}),
      open: { run: onOpen },
      ...(onOpenInNewGroup ? { openNewGroup: { run: onOpenInNewGroup } } : {}),
      openNewTab: { run: onOpenInNewTab },
      openNewWindow: { run: onOpenInNewWindow },
      ...(onOpenInSplit ? { openSplit: { run: onOpenInSplit } } : {}),
      // Drawn by the row itself (`render` below).
      openWith: { run: () => {} },
      ...(onQuickLook ? { preview: { run: onQuickLook } } : {}),
      ...(onRename ? { rename: { run: onRename } } : {}),
      ...(onSaveCopy ? { saveAs: { run: onSaveCopy } } : {}),
      share: {
        run: () => {
          void shareFiles(sharedPaths);
        },
      },
      showInFiles: { run: onReveal },
      ...(onShowPackageContents
        ? { showPackageContents: { run: onShowPackageContents } }
        : {}),
      trash: { run: onTrash },
    },
  ).map((row) =>
    row.id === "open" && opensOutside === "file"
      ? { ...row, label: appName ? `Open in ${appName}` : openLabel }
      : row.id === "openNewTab" && several
        ? { ...row, label: "Open in New Tabs" }
        : row,
  );
  return (
    <>
      {newFolderFirst && onNewFolder ? (
        <>
          <Item onClick={onNewFolder}>
            <FolderPlusIcon className="size-4" />
            <span>New Folder</span>
            <Shortcut>{keys.newFolder}</Shortcut>
          </Item>
          {item || (canPaste && paste) || emptyTail ? <Separator /> : null}
        </>
      ) : null}
      {item ? (
        <>
          <LinkRowItems
            components={menuComponents}
            destinations={rows}
            disabled={{
              cut: kept !== undefined,
              duplicate: kept !== undefined,
              rename: kept !== undefined,
              trash: kept !== undefined,
            }}
            icons={{
              // Open is drawn as where the file goes: an app runs, and a
              // file with no viewer here comes up in the app the computer
              // picks for it, so neither looks like it opens in this window.
              open: !opensOutside ? (
                <FolderOpenIcon className="size-4" />
              ) : opensOutside === "app" && item.kind === "file" ? (
                <IconWithFallback
                  className="size-4"
                  fallback={<AppWindowIcon className="size-4" />}
                  src={item.previewImageUrl ?? null}
                />
              ) : file ? (
                <OpenTargetIcon className="size-4" file={file} />
              ) : (
                <AppWindowIcon className="size-4" />
              ),
              ...(favorite?.isFavorite
                ? { favorite: <MinusCircleIcon className="size-4" /> }
                : {}),
            }}
            render={{
              // The app it usually opens in, then the apps where the Mac can
              // be asked for them; the submenu asks only once it is opened,
              // so it is there from the first frame. Elsewhere the one row
              // hands the file to whichever program the system has chosen for
              // it. A file Open already hands to its app leaves that row out.
              openWith:
                openIn && opensOutside ? (
                  <OpenWithMenu
                    file={openIn}
                    menuComponents={menuComponents}
                    others={openInOthers}
                  />
                ) : openInAppTarget ? (
                  <OpenInAppMenuItems
                    menuComponents={menuComponents}
                    others={openInOthers}
                    target={openInAppTarget}
                  />
                ) : null,
            }}
            shortcuts={{
              copy: keys.copyPath,
              copyItem: keys.copy,
              cut: keys.cut,
              duplicate: keys.duplicate,
              info: keys.info,
              // The key opens the one row the keyboard is on.
              open: several ? undefined : keys.open,
              preview: spacePagesPreview ? undefined : keys.preview,
              rename: keys.rename,
              trash: keys.trash,
            }}
          />
          {/* Said up front, since a turned-off item cannot be pointed at
              for a tooltip. */}
          {kept === undefined ? null : (
            <>
              <Separator />
              <p className="max-w-60 px-2 py-1.5 text-xs text-muted-foreground">
                {kept}
              </p>
            </>
          )}
        </>
      ) : (
        <>
          {onNewFolder && !newFolderFirst ? (
            <Item onClick={onNewFolder}>
              <FolderPlusIcon className="size-4" />
              <span>New Folder</span>
              <Shortcut>{keys.newFolder}</Shortcut>
            </Item>
          ) : null}
          {canPaste && paste ? (
            <>
              {onNewFolder && !newFolderFirst ? <Separator /> : null}
              <Item onClick={paste.onPaste}>
                <ClipboardIcon className="size-4" />
                <span>Paste into “{paste.into}”</span>
                <Shortcut>{keys.paste}</Shortcut>
              </Item>
              {keys.moveHere ? (
                <Item onClick={paste.onMove}>
                  <ClipboardIcon className="size-4" />
                  <span>Move into “{paste.into}”</span>
                  <Shortcut>{keys.moveHere}</Shortcut>
                </Item>
              ) : null}
            </>
          ) : null}
          {emptyTail ? (
            <>
              {(onNewFolder && !newFolderFirst) || (canPaste && paste) ? (
                <Separator />
              ) : null}
              {emptyTail}
            </>
          ) : null}
        </>
      )}
    </>
  );
}
