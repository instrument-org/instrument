import { openBuiltInPage } from "@/client/atoms/page-requests";
import { useOpenAddress } from "@/client/bookmarks/open-address";
import { bookmarksStateAtom } from "@/client/bookmarks/store";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/client/components/ui/dropdown-menu";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { rpcClient } from "@/client/rpc/client";
import {
  type BarItem,
  barItems,
  type Bookmark,
  bookmarksDirectlyIn,
  OTHER_ROOT,
  OTHER_ROOT_TITLE,
  rootItems,
} from "@/shared/bookmarks";
import { SCREENS } from "@/shared/instrument-screens";
import {
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import { BookmarkSimpleIcon } from "@phosphor-icons/react/BookmarkSimple";
import { type ReactNode } from "react";
import { BookmarksIcon } from "@phosphor-icons/react/Bookmarks";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { StarIcon } from "@phosphor-icons/react/Star";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { AddressMark } from "./app-chip";
import { requestBookmarkAllTabs } from "./bookmark-all-tabs";
import { useShowsBookmarksBar } from "./bookmark-menu";
import { requestBookmarkTab } from "./bookmark-star";
import { bookmarkName } from "./bookmark-edits";

/**
 * The browser's ⋮ Bookmarks, under History as in Chrome: bookmarking the
 * tab (its star's card) or every tab of the group, the bar's switch, the
 * Bookmarks page, and then the bar itself, each folder a submenu, and All
 * Bookmarks as one more, so every bookmark is a menu or two away with the
 * bar hidden. A bookmark opens in this
 * tab, a site by `onOpenPage`.
 */
export function BookmarksSubmenu({
  canBookmark,
  onOpenPage,
}: {
  /** Whether the tab has an address to keep. */
  canBookmark: boolean;
  onOpenPage: (url: string) => void;
}) {
  const state = useAtomValue(bookmarksStateAtom);
  const items = barItems(state);
  const others = rootItems(state, OTHER_ROOT);
  const isBarShown = useShowsBookmarksBar();
  const setBarShown = useMutation(
    rpcClient.preferences.setShowBookmarksBar.mutationOptions(),
  );
  const open = useOpenAddress({ loadHere: onOpenPage });
  const shortcut = (name: WindowShortcutId) => (
    <DropdownMenuShortcut>
      {formatAcceleratorText(WINDOW_SHORTCUTS[name].accelerator)}
    </DropdownMenuShortcut>
  );
  // A card or a dialog opened while the menu still holds the keyboard loses
  // it as the menu closes, so each waits for the menu to go first.
  const afterMenu = (run: () => void) => () => {
    setTimeout(run, 0);
  };
  const bookmarkItem = (bookmark: Bookmark) => (
    <DropdownMenuItem
      key={bookmark.id}
      onSelect={() => {
        open(bookmark.url);
      }}
      title={bookmark.url}
    >
      <AddressMark address={bookmark.url} />
      <span className="min-w-0 truncate">{bookmarkName(bookmark)}</span>
    </DropdownMenuItem>
  );
  /** A bookmark of a root, or a folder as a submenu of what is in it. */
  const rootItem = (item: BarItem): ReactNode =>
    item.kind === "bookmark" ? (
      bookmarkItem(item.bookmark)
    ) : (
      <DropdownMenuSub key={item.folder.id}>
        <DropdownMenuSubTrigger>
          <FolderSimpleIcon className="size-4" />
          <span className="min-w-0 truncate">{item.folder.title}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-w-80 min-w-52">
          {item.items.length === 0 ? (
            <DropdownMenuItem disabled>
              <span className="text-muted-foreground">Empty</span>
            </DropdownMenuItem>
          ) : (
            <>
              {item.items.map(rootItem)}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => {
                  bookmarksDirectlyIn(item.items).forEach((bookmark, index) => {
                    open(bookmark.url, {
                      gesture: index > 0 ? "background" : "newTab",
                    });
                  });
                }}
              >
                <span className="size-4" />
                Open All in New Tabs
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <BookmarkSimpleIcon className="size-4" />
        Bookmarks
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-80 min-w-60">
        <DropdownMenuItem
          disabled={!canBookmark}
          onSelect={afterMenu(requestBookmarkTab)}
        >
          <StarIcon className="size-4" />
          Bookmark This Tab…
          {shortcut("bookmarkTab")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={afterMenu(requestBookmarkAllTabs)}>
          <span className="size-4" />
          Bookmark All Tabs…
          {shortcut("bookmarkAllTabs")}
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem
          checked={isBarShown}
          // Its tick ends where the other rows' shortcuts and carets do.
          className="*:data-[slot=dropdown-menu-checkbox-indicator]:right-[13px]"
          onCheckedChange={(enabled) => {
            setBarShown.mutate({ enabled });
          }}
        >
          <span className="size-4" />
          Show Bookmarks Bar
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem
          onSelect={() => {
            openBuiltInPage(SCREENS.bookmarks.href);
          }}
        >
          <BookmarksIcon className="size-4" />
          Bookmark Manager
          {shortcut("showBookmarks")}
        </DropdownMenuItem>
        {(items.length > 0 || others.length > 0) && <DropdownMenuSeparator />}
        {items.map(rootItem)}
        {others.length > 0 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderSimpleIcon className="size-4" />
              <span className="min-w-0 truncate">{OTHER_ROOT_TITLE}</span>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="max-w-80 min-w-52">
              {others.map(rootItem)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
