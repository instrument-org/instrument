import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { targetOfAddress } from "@/shared/bookmark-address";
import { PageTooltip } from "@/client/components/window/page-tooltip";
import { useOpenAddress } from "@/client/bookmarks/open-address";
import { FolderEditor } from "./bookmark-editor";
import { bookmarksStateAtom } from "@/client/bookmarks/store";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { useWindow } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  askedFromTab,
  askedOfBookmark,
  type OpenAsk,
} from "@/client/components/window/open-ask";
import { noteTypedPage } from "@/client/hooks/use-browser-history";
import { useFilesStartHref } from "@/client/hooks/use-files-start-href";
import { BAR_MOTION } from "@/client/lib/motion";
import { usePageHeldThroughFold } from "@/client/lib/page-height-hold";
import { cn } from "@/client/lib/utils";
import {
  barItems,
  type BookmarkFolder,
  OTHER_ROOT,
  rootItems,
} from "@/shared/bookmarks";
import { folderHref } from "@/shared/computer-href";
import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { StarIcon } from "@phosphor-icons/react/Star";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { AddressMark } from "./app-chip";
import {
  BookmarkContextMenu,
  BookmarksBarMenuContent,
  type OpenAddress,
  bookmarkClicks,
  useAddressOutside,
  useShowsBookmarksBar,
} from "./bookmark-menu";
import {
  RenameFolderDialog,
  FolderChip,
  OtherBookmarksChip,
  OverflowChip,
  useOpenFolder,
} from "./bookmark-folders";
import { dragAtom } from "./drag/session";
import {
  pressBookmark,
  pressPlace,
  pressShortcut,
} from "./drag/press-bookmark";
import {
  useBookmarksTarget,
  marksBesides,
  useBarDropLine,
  OVERFLOW_CHIP,
  SPRING_OPEN_MS,
} from "./drag/use-bookmarks-drag";
import { AppsMark } from "./apps-mark";
import { ChatsMark } from "./chats-mark";
import { type Place, useFilesPlaces } from "./files-places";
import { bookmarkName } from "./bookmark-edits";

/**
/**
 * The bookmarks kept on the bar, in a row under a tab's toolbar, each the
 * mark its tab wears and a short name, the way a browser's bookmarks bar
 * keeps them, after Apps, Chats and Files where the row is given it (`files`). Those past
 * the row's end are under a chevron at its right, and All Bookmarks, where
 * it has any, is one chip at the bar's right end. A click opens one in this
 * tab whatever it names (a site by `onOpen`, a place of the app's own, a
 * chat's included, by `onVisit`), a Cmd-click or a middle click in a new tab
 * behind this one, a Shift-click in a new tab in front, and a right click
 * offers the rest (`BookmarkContextMenu`). Apps, Chats, Files and the
 * rows of their menus open the same way, and drag as a bookmark does
 * (`pressShortcut`), all but back onto the bar's start.
 * A bookmark or a folder dragged along the bar moves there, and a tab
 * dragged onto it is kept there. What is held stays in its place until it
 * lands, a copy on the pointer and a line where it would go
 * (`BarDropLine`), so the bar never shifts under the pointer. A right
 * click on the bar itself offers to hide it; hidden, it is not drawn in any
 * tab of any window but the web's start (`isAlwaysShown`), where it is the
 * way to the sites kept, and nothing can be dropped onto it. Only a web
 * page and the web's start draw it at all; the side panel has the rest. Shown or hidden
 * while a tab is open, it grows in or folds away and fades (`BAR_MOTION`),
 * the page under it laid out once (`usePageHeldThroughFold`); a tab opening
 * draws it as it stands.
 */
export function BookmarksBar({
  isAlwaysShown = false,
  ...props
}: BarProps & { isAlwaysShown?: boolean }) {
  const isKept = useShowsBookmarksBar();
  // Mounted once the preference is read, so a launch draws a bar that was
  // already shown as it stands and only a later change moves it.
  return isKept === undefined && !isAlwaysShown ? null : (
    <FoldingBar isShown={isKept === true || isAlwaysShown} {...props} />
  );
}

function FoldingBar({ isShown, ...props }: BarProps & { isShown: boolean }) {
  const isReduced = useReducedMotion() === true;
  const { barRef, onFoldLanded } = usePageHeldThroughFold(isShown);
  return (
    <AnimatePresence initial={false} onExitComplete={onFoldLanded}>
      {isShown && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="shrink-0 overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          onAnimationComplete={onFoldLanded}
          ref={barRef}
          transition={isReduced ? { duration: 0 } : BAR_MOTION}
        >
          <Bar {...props} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type BarProps = {
  /** Drawn on the page's own ground with no line under it, where the page carries on from it: the web's start. */
  bleeds?: boolean;
  /** Apps, Chats and Files at the bar's start, Files with the places of the Files sidebar. */
  files?: boolean;
  /** Whether the bar with no bookmarks says how to keep one (`NoBookmarks`); not where the page under it says so. */
  hasHint?: boolean;
  onOpen: (url: string) => void;
  /** A place of the app's own in this tab, where a tab can stand at it; the window opens it otherwise. */
  onVisit?: (href: string) => void;
};

function Bar({
  bleeds = false,
  files,
  hasHint = true,
  onOpen,
  onVisit,
}: BarProps) {
  const state = useAtomValue(bookmarksStateAtom);
  const items = barItems(state);
  const others = rootItems(state, OTHER_ROOT);
  const bar = useRef<HTMLDivElement>(null);
  const { chip, setOpenFolder } = useOpenFolder();
  const addressOutside = useAddressOutside();
  // A folder being named in a dialog: a new one, placed after the item whose
  // menu asked for it, or one of the bar's under a new name.
  const [naming, setNaming] = useState<
    | { after?: string; kind: "folder" }
    | { folder: BookmarkFolder; kind: "rename" }
  >();
  const row = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLDivElement>(null);
  // How many fit before the row's end, the rest under the chevron.
  const [fitting, setFitting] = useState(items.length);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) {
      return;
    }
    const measure = () => {
      // The row's padding is room for a focused mark's ring, not for a mark.
      const room =
        element.clientWidth -
        Number.parseFloat(getComputedStyle(element).paddingRight);
      const marks = [...element.children].filter(
        (child): child is HTMLElement => child instanceof HTMLElement,
      );
      const past = marks.findIndex(
        (mark) => mark.offsetLeft + mark.offsetWidth > room,
      );
      setFitting(past === -1 ? marks.length : past);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [items]);
  useFolderMenusInDrag(setOpenFolder);
  // A bookmark is an address the person chose, so opening a site's counts
  // the way typing it would.
  const openAddress = useOpenAddress({
    loadHere: onOpen,
    ...(onVisit ? { visitHere: onVisit } : {}),
  });
  const open: typeof openAddress = (address, asked) => {
    if (targetOfAddress(address)?.kind === "page") {
      noteTypedPage(address);
    }
    openAddress(address, asked);
  };
  const appWindow = useWindow();
  const tab = useGroupTab()?.id;
  /** Files at a place, Chats, or Apps: in this tab with no options, else where they place it, asked from this tab. */
  const openFilesAt = (href: string, asked?: OpenAsk) => {
    if (asked === undefined && onVisit) {
      onVisit(href);
    } else {
      appWindow.openScreen(
        href,
        asked &&
          askedOfBookmark(tab === undefined ? asked : askedFromTab(asked, tab)),
      );
    }
  };
  const overflow = items.slice(fitting);
  const drag = useAtomValue(dragAtom);
  const litFolder =
    drag?.landing?.kind === "bookmarks" ? drag.landing.chip : undefined;
  useBookmarksTarget({
    area: () => bar.current,
    others: () =>
      bar.current?.querySelector<HTMLElement>("[data-other-bookmarks]") ?? null,
    overflow: () =>
      bar.current?.querySelector<HTMLElement>("[data-bookmarks-overflow]") ??
      null,
    row: () => row.current,
    start: () => start.current,
  });

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            aria-label="Bookmarks"
            className={cn(
              // The `bookmarks` container: Apps, Chats and Files are their
              // marks alone in a narrow bar, so the bookmarks and the
              // chevron for the rest keep some room.
              "window-controls @container/bookmarks flex h-8 shrink-0 items-center gap-1 px-1.5",
              !bleeds && "border-b border-border bg-background",
            )}
            ref={bar}
            role="toolbar"
          >
            {files && (
              <div
                className="flex shrink-0 items-center gap-1"
                ref={start}
                {...{ [FOLLOWS_SLIDE]: "start" }}
              >
                <AppsMark open={openFilesAt} openSite={open} />
                <ChatsMark open={openFilesAt} />
                <FilesMark open={openFilesAt} />
                <span
                  aria-hidden
                  className="mx-1 h-4 w-px shrink-0 bg-border"
                />
              </div>
            )}
            {items.length === 0 ? (
              hasHint && <NoBookmarks />
            ) : (
              // Every mark is laid out, the ones past the end kept out of sight,
              // so where each one ends can be read off the row as it stands. The
              // row clips them, so it pads them by a focus ring's width, drawn
              // outside a mark, and gives the width back at its sides.
              <div
                className="relative -mx-0.5 flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden p-0.5"
                ref={row}
                {...{ [FOLLOWS_SLIDE]: "start" }}
              >
                {items.map((item, index) => {
                  const isOver = index >= fitting;
                  if (item.kind === "folder") {
                    const { folder } = item;
                    return (
                      <FolderChip
                        {...chip(folder.id)}
                        folder={folder}
                        isLit={litFolder === folder.id}
                        isOver={isOver}
                        items={item.items}
                        key={folder.id}
                        onNewFolder={() => {
                          setNaming({ after: folder.id, kind: "folder" });
                        }}
                        onRename={() => {
                          setNaming({ folder, kind: "rename" });
                        }}
                        open={open}
                      />
                    );
                  }
                  const { bookmark } = item;
                  const name = bookmarkName(bookmark);
                  const outside = addressOutside(bookmark.url);
                  return (
                    <BookmarkContextMenu
                      bookmark={bookmark}
                      key={bookmark.id}
                      onNewFolder={() => {
                        setNaming({ after: bookmark.id, kind: "folder" });
                      }}
                      open={open}
                    >
                      <PageTooltip
                        outsideApp={outside?.app}
                        title={bookmark.title || undefined}
                        url={bookmark.url}
                      >
                        <button
                          {...(isOver
                            ? { "aria-hidden": true, tabIndex: -1 }
                            : {})}
                          aria-label={bookmark.title ? undefined : name}
                          className={cn(
                            "flex h-6 max-w-40 shrink-0 cursor-default items-center gap-1.5 rounded-md px-1.5 text-xs text-foreground/80 hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8",
                            isOver && "invisible",
                          )}
                          {...bookmarkClicks(bookmark.url, open, outside)}
                          data-bookmark-id={bookmark.id}
                          onPointerDown={(event) => {
                            pressBookmark(event, bookmark);
                          }}
                          type="button"
                        >
                          <AddressMark address={bookmark.url} />
                          {/* An unnamed bookmark is its mark alone, as in Chrome. */}
                          {bookmark.title && (
                            <span className="min-w-0 truncate">{name}</span>
                          )}
                        </button>
                      </PageTooltip>
                    </BookmarkContextMenu>
                  );
                })}
                <BarDropLine row={row} />
              </div>
            )}
            {overflow.length > 0 && (
              <OverflowChip
                {...chip(OVERFLOW_CHIP)}
                isLit={
                  drag?.landing?.kind === "bookmarks" &&
                  drag.landing.chip === OVERFLOW_CHIP
                }
                items={overflow}
                open={open}
              />
            )}
            {others.length > 0 && (
              <div
                className="ml-auto flex shrink-0 items-center"
                {...{ [FOLLOWS_SLIDE]: "end" }}
              >
                <span
                  aria-hidden
                  className="mx-1 h-4 w-px shrink-0 bg-border"
                />
                <OtherBookmarksChip
                  {...chip(OTHER_ROOT)}
                  isLit={
                    drag?.landing?.kind === "bookmarks" &&
                    drag.landing.chip === OTHER_ROOT
                  }
                  items={others}
                  open={open}
                />
              </div>
            )}
          </div>
        </ContextMenuTrigger>
        <BookmarksBarMenuContent
          onNewFolder={() => {
            setNaming({ kind: "folder" });
          }}
        />
      </ContextMenu>
      {naming?.kind === "folder" && (
        <FolderEditor
          after={naming.after}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
      {naming?.kind === "rename" && (
        <RenameFolderDialog
          folder={naming.folder}
          onClose={() => {
            setNaming(undefined);
          }}
        />
      )}
    </>
  );
}

/**
 * The line between two marks of the bar where what is held would go, drawn
 * in the gap before the mark it would stand ahead of, or after the last.
 */
function BarDropLine({ row }: { row: React.RefObject<HTMLDivElement | null> }) {
  const line = useBarDropLine();
  const [left, setLeft] = useState<number>();
  const index = line?.index;
  const moving = line?.moving.join(" ");
  useLayoutEffect(() => {
    const element = row.current;
    if (index === undefined || moving === undefined || !element) {
      // oxlint-disable-next-line react/set-state-in-effect -- set with the marks' measured places below, read from the DOM before paint
      setLeft(undefined);
      return;
    }
    const marks = marksBesides(element, moving.split(" "));
    const before = marks[index];
    const last = marks.at(-1);
    setLeft(
      before
        ? before.start - DROP_LINE_GAP
        : last
          ? last.start + last.size + DROP_LINE_GAP
          : DROP_LINE_GAP,
    );
  }, [index, moving, row]);
  if (left === undefined) {
    return null;
  }
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute top-1.5 bottom-1.5 w-0.5 -translate-x-1/2 rounded-full bg-primary"
      data-slot="bookmark-drop-line"
      style={{ left }}
    />
  );
}

/** Half the gap between two marks of the bar, in px, where the line between them is drawn. */
const DROP_LINE_GAP = 1;

/**
 * Folder menus while something is held, as a browser's bar has them: held
 * on a folder, the chevron or All Bookmarks a moment, its menu opens, so what is held can be filed at a
 * place in it; and once it lands anywhere, the open menu closes.
 */
function useFolderMenusInDrag(
  setOpenFolder: (folder: string | undefined) => void,
) {
  const drag = useAtomValue(dragAtom);
  const resting =
    drag?.landing?.kind === "bookmarks" ? drag.landing.chip : undefined;
  useEffect(() => {
    if (resting === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setOpenFolder(resting);
    }, SPRING_OPEN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [resting, setOpenFolder]);
  // A folder taken up closes the menu its press opened.
  const heldFolder =
    drag?.held.kind === "folder" ? drag.held.folder : undefined;
  useEffect(() => {
    if (heldFolder !== undefined) {
      setOpenFolder(undefined);
    }
  }, [heldFolder, setOpenFolder]);
  const isHolding = drag !== undefined;
  const wasHolding = useRef(isHolding);
  useEffect(() => {
    if (wasHolding.current && !isHolding) {
      setOpenFolder(undefined);
    }
    wasHolding.current = isHolding;
  }, [isHolding, setOpenFolder]);
}

/**
 * Files at the bar's start: a press opens it at the first folder under
 * Favorites, and the chevron beside it lists the places the Files sidebar
 * keeps, to open it at one of them. Each opens as
 * a bookmark does (`bookmarkClicks`), and drags as the same place in Files'
 * sidebar does (`pressPlace`), the menu getting out of the way as it does.
 * Files itself drags as a link to where it opens (`pressShortcut`).
 */
function FilesMark({ open }: { open: OpenAddress }) {
  const filesHref = useFilesStartHref();
  const { places } = useFilesPlaces();
  const [isOpen, setOpen] = useState(false);
  const placeItem = (place: Place) => (
    <DropdownMenuItem
      key={place.path}
      {...bookmarkClicks(folderHref(place.path), open)}
      onPointerDown={(event) => {
        pressPlace(event, { ...place, shortcut: true }, () => {
          setOpen(false);
        });
      }}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        {place.icon}
      </span>
      <span className="min-w-0 truncate">{place.name}</span>
    </DropdownMenuItem>
  );
  return (
    <div className="flex h-6 shrink-0 items-center rounded-md text-xs text-foreground/80 has-data-[state=open]:bg-foreground/8 has-[button:hover]:bg-foreground/5">
      <button
        className="flex h-6 cursor-default items-center gap-1.5 rounded-l-md pr-1 pl-1.5 hover:bg-foreground/8 hover:text-foreground"
        {...bookmarkClicks(filesHref, open)}
        onPointerDown={(event) => {
          pressShortcut(event, { href: filesHref, title: "Files" });
        }}
        type="button"
      >
        <FileSystemFolderGlyph className="h-3 w-auto" />
        <span className="@max-[24rem]/bookmarks:sr-only">Files</span>
      </button>
      <DropdownMenu modal={false} onOpenChange={setOpen} open={isOpen}>
        <DropdownMenuTrigger
          aria-label="Open Files at a place"
          className="grid h-6 w-4.5 cursor-default place-items-center rounded-r-md text-foreground/60 hover:bg-foreground/8 hover:text-foreground data-[state=open]:text-foreground"
        >
          <CaretDownIcon className="size-2.5" weight="bold" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-72 min-w-48">
          {places.length > 0 && (
            <>
              <DropdownMenuLabel>Places</DropdownMenuLabel>
              {places.map(placeItem)}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** The bar before it has bookmarks: where they come from, with the star that keeps one. */
function NoBookmarks() {
  return (
    <p
      className="flex min-w-0 items-center gap-1 truncate px-1.5 text-xs text-muted-foreground"
      {...{ [FOLLOWS_SLIDE]: "start" }}
    >
      Press
      <StarIcon
        aria-label="the star"
        className="size-3.5 shrink-0 text-foreground/70"
      />
      at the end of an address to bookmark it
    </p>
  );
}
