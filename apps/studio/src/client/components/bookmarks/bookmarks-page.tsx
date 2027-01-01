import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { displayLocale } from "@/client/lib/display-locale";
import { BookmarksIcon } from "@phosphor-icons/react/Bookmarks";
import { PageTooltip } from "@/client/components/window/page-tooltip";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { copyableOfAddress, targetOfAddress } from "@/shared/bookmark-address";
import {
  bookmarksToOpen,
  useOpenAddress,
  useOpenAllBookmarks,
} from "@/client/bookmarks/open-address";
import {
  type ClipItem,
  addressesOf,
  clipOf,
  dropTargetAt,
  NOTHING_SELECTED,
  type OutlineRow,
  outlineRows,
  pasteOps,
  pastePlace,
  restoreOps,
  type Selection,
  selectionAfterClick,
  sortByNameOps,
  topmostPicked,
} from "@/client/bookmarks/outline";
import {
  applyBookmarkOpsAtom,
  bookmarksStateAtom,
} from "@/client/bookmarks/store";
import { Button } from "@/client/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  contextMenuComponents,
  dropdownMenuComponents,
  type MenuComponents,
} from "@/client/components/ui/menu-components";
import { AddressMark } from "@/client/components/window/app-chip";
import {
  BookmarkEditor,
  FolderEditor,
} from "@/client/components/window/bookmark-editor";
import { RenameFolderDialog } from "@/client/components/window/bookmark-folders";
import {
  bookmarkClicks,
  folderClicks,
  MoveToItems,
  useAfterMenu,
} from "@/client/components/window/bookmark-menu";
import {
  pressBookmark,
  pressRows,
} from "@/client/components/window/drag/press-bookmark";
import { DROP_TONE } from "@/client/components/window/drag/tone";
import {
  useOutlineDrop,
  useOutlineTarget,
} from "@/client/components/window/drag/use-bookmarks-drag";
import { bareAddress } from "@/shared/window/omnibar-match";
import { NoSearchResults } from "@/client/components/window/search-field";
import { BarSearchField } from "@/client/components/window/bar-search-field";
import { InRow } from "@/client/components/window/row-slots";
import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import {
  bookmarkName,
  removedWords,
} from "@/client/components/window/bookmark-edits";
import { matchScreen } from "@/shared/window/window-href";
import { useWindowPlaces } from "@/client/hooks/use-open-target";
import { joinedRowClassName, type RowJoins } from "@/client/lib/joined-rows";
import { keptAtom } from "@/client/lib/kept-state";
import { toast } from "@/client/lib/toast";
import { cn, commandKeyHeld } from "@/client/lib/utils";
import {
  type Bookmark,
  type BookmarkFolder,
  type BookmarkOp,
  keyOfPlace,
  OTHER_ROOT,
  OTHER_ROOT_TITLE,
  placeOf,
  rootOf,
} from "@/shared/bookmarks";
import { APP_NAME } from "@instrument-org/shared";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { DotsThreeVerticalIcon } from "@phosphor-icons/react/DotsThreeVertical";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { type KeyboardEvent, useRef, useState } from "react";
import { z } from "zod";

const ClipItemSchema: z.ZodType<ClipItem> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bookmark"), title: z.string(), url: z.string() }),
  z.object({
    get items() {
      return z.array(ClipItemSchema);
    },
    kind: z.literal("folder"),
    title: z.string(),
  }),
]);

/** What Cut or Copy kept last, for Paste in any window's Bookmarks page. */
const clipAtom = keptAtom<ClipItem[]>(
  "layout",
  "bookmarks-clip.v1",
  [],
  (value, initial) => z.array(ClipItemSchema).safeParse(value).data ?? initial,
);

/**
 * The Bookmarks page, a browser's bookmark manager in History's clothes:
 * every bookmark and folder as one outline in the bar's order, then All
 * Bookmarks, each folder opening in place, with a search over all of them.
 * A click picks a row,
 * ⌘-click and Shift-click pick more, and ⌘A all of them; a double click or
 * Return opens what is picked, Delete deletes it, and a drag moves it,
 * drawing a line where it would land or ringing the folder it would go
 * into, so nothing moves under the pointer until it lands. A bookmark
 * dragged alone goes wherever one of the bar does, and a tab or a link
 * dragged here is kept where it lands. A row's ⋮ and
 * its right click have the same menu; the page's ⋯ sorts and adds.
 */
export function BookmarksPage({
  onSearch,
  q,
}: {
  onSearch: (q: string) => void;
  q: string;
}) {
  const store = useStore();
  const state = useAtomValue(bookmarksStateAtom);
  const apply = useSetAtom(applyBookmarkOpsAtom);
  const [clip, setClip] = useAtom(clipAtom);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set([OTHER_ROOT]),
  );
  const [selection, setSelection] = useState<Selection>(NOTHING_SELECTED);
  // The row the arrows step from: the last one clicked or stepped to.
  const [focusId, setFocusId] = useState<string>();
  const [editing, setEditing] = useState<
    | { bookmark: Bookmark; isNew: boolean; kind: "bookmark" }
    | { folder: BookmarkFolder; kind: "folder" }
    | { initialPlace: string | undefined; kind: "newFolder" }
  >();
  const isSearch = q.trim() !== "";
  const rows = outlineRows(state, { open, q });
  const order = rows.map((row) => row.id);
  const picked = rows.filter((row) => selection.ids.has(row.id));
  const openAddress = useOpenAddress();
  const placesOf = useWindowPlaces();
  const openAll = useOpenAllBookmarks();
  const list = useRef<HTMLDivElement>(null);
  const afterMenu = useAfterMenu();

  const select = (next: Selection) => {
    setSelection(next);
  };
  const toggleFolder = (id: string, isOpen?: boolean) => {
    setOpen((current) => {
      const next = new Set(current);
      if (isOpen ?? !next.has(id)) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  /** The rows a menu or a key acts on: what is picked, where the row is among it, else the row alone. */
  const actingOn = (row?: OutlineRow): OutlineRow[] =>
    row && !selection.ids.has(row.id) ? [row] : picked;

  const openInNewTabs = (targets: readonly OutlineRow[]) => {
    const now = store.get(bookmarksStateAtom);
    const urls = targets.flatMap((row) =>
      row.kind === "bookmark"
        ? [row.bookmark.url]
        : now.bookmarks
            .filter((bookmark) =>
              row.kind === "root"
                ? rootOf(now, bookmark) === OTHER_ROOT
                : bookmark.folder === row.folder.id,
            )
            .map((bookmark) => bookmark.url),
    );
    urls.forEach((url, index) => {
      openAddress(url, { gesture: index > 0 ? "background" : "newTab" });
    });
  };

  const remove = (targets: readonly OutlineRow[]) => {
    const now = store.get(bookmarksStateAtom);
    const removed = topmostPicked(now, new Set(targets.map((row) => row.id)));
    const count = removed.bookmarks.length + removed.folders.length;
    if (count === 0) {
      return;
    }
    void apply(
      [...removed.folders, ...removed.bookmarks].map(
        (each): BookmarkOp => ({ id: each.id, type: "remove" }),
      ),
    );
    setSelection(NOTHING_SELECTED);
    const { about, title } = removedWords(removed);
    toast(title, {
      ...about,
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          void apply(restoreOps(now, removed));
        },
      },
    });
  };

  const copy = (targets: readonly OutlineRow[]) => {
    const now = store.get(bookmarksStateAtom);
    const items = clipOf(now, rows, new Set(targets.map((row) => row.id)));
    setClip(items);
    // Their addresses too, for pasting anywhere else.
    void navigator.clipboard.writeText(items.flatMap(addressesOf).join("\n"));
  };

  const paste = (over?: OutlineRow) => {
    if (clip.length === 0) {
      return;
    }
    const now = store.get(bookmarksStateAtom);
    const place = pastePlace(now, over ?? picked.at(-1));
    void apply(pasteOps(now, clip, place));
  };

  const edit = (row: OutlineRow) => {
    if (row.kind === "root") {
      return;
    }
    setEditing(
      row.kind === "bookmark"
        ? { bookmark: row.bookmark, isNew: false, kind: "bookmark" }
        : { folder: row.folder, kind: "folder" },
    );
  };

  /** Opens a row the way a double click or Return does: a bookmark as a plain click on the list opens it (`clickPlaceOf`), a folder or All Bookmarks in place. */
  const openRow = (row: OutlineRow) => {
    if (row.kind !== "bookmark") {
      if (!isSearch) {
        toggleFolder(row.id);
      }
      return;
    }
    openAddress(row.bookmark.url);
  };

  /** Shows a search's match where it is filed: the search let go, its folder and All Bookmarks open, the row picked. */
  const showInFolder = (row: OutlineRow) => {
    if (row.kind === "bookmark" && row.root) {
      toggleFolder(row.root, true);
    }
    if (row.kind === "bookmark" && row.folder) {
      toggleFolder(row.folder.id, true);
    }
    onSearch("");
    setSelection({ anchor: row.id, ids: new Set([row.id]) });
  };

  /**
   * A middle click on a row, as on the bookmarks bar: a bookmark opens in a
   * tab of its own behind, and a folder or All Bookmarks opens all of it as
   * a tab group.
   */
  const middleClickOf = (row: OutlineRow) => {
    const { onAuxClick, onMouseDown } =
      row.kind === "bookmark"
        ? bookmarkClicks(row.bookmark.url, openAddress)
        : folderClicks(() => {
            openAll(
              bookmarksToOpen(
                store.get(bookmarksStateAtom),
                row.kind === "root" ? OTHER_ROOT : row.folder.id,
              ),
              "group",
            );
          });
    return { onAuxClick, onMouseDown };
  };

  /** A folder's or All Bookmarks' Open All (N) and Open All in New Window, off where nothing is directly in it (`bookmarksToOpen`). */
  const openAllItems = (of: string): RowMenuItem[] => {
    const bookmarks = bookmarksToOpen(state, of);
    const count = bookmarks.length;
    return [
      {
        disabled: count === 0,
        label: count === 0 ? "Open All" : `Open All (${count.toString()})`,
        run: () => {
          openAll(bookmarks, "group");
        },
      },
      {
        disabled: count === 0,
        label: "Open All in New Window",
        run: () => {
          openAll(bookmarks, "window");
        },
      },
    ];
  };

  const menuOf = (row: OutlineRow): RowMenuItem[] => {
    if (row.kind === "root") {
      return [
        ...(clip.length > 0 && !isSearch
          ? [
              {
                label: "Paste",
                run: () => {
                  paste(row);
                },
              },
              "separator" as const,
            ]
          : []),
        ...openAllItems(OTHER_ROOT),
      ];
    }
    const targets = actingOn(row);
    const isOne = targets.length === 1;
    const pages = targets.filter((each) => each.kind === "bookmark");
    // One bookmark has the bar's menu (`BookmarkContextMenu`): opening it,
    // then Edit…, Copy Link (Copy Path for a file) and Move To, with the
    // page's clipboard after.
    const one = isOne && row.kind === "bookmark" ? row.bookmark : undefined;
    return [
      ...(one
        ? [
            {
              label: "Open",
              run: () => {
                openAddress(one.url);
              },
            },
            ...placesOf((options) => {
              openAddress(one.url, options);
            }).map((place) => ({ label: place.label, run: place.run })),
          ]
        : isOne && row.kind === "folder"
          ? openAllItems(row.folder.id)
          : [
              {
                label:
                  pages.length === targets.length && targets.length > 1
                    ? `Open All (${targets.length.toString()}) in New Tabs`
                    : "Open All in New Tabs",
                run: () => {
                  openInNewTabs(targets);
                },
              },
            ]),
      "separator",
      ...(isOne
        ? [
            {
              label: row.kind === "folder" ? "Rename…" : "Edit…",
              run: () => {
                afterMenu.open(() => {
                  edit(row);
                });
              },
            },
          ]
        : []),
      ...(one
        ? [
            {
              label: copyableOfAddress(one.url).label,
              run: () => {
                void navigator.clipboard.writeText(
                  copyableOfAddress(one.url).value,
                );
              },
            },
            { moveTo: one },
          ]
        : []),
      ...(isOne &&
      isSearch &&
      row.kind === "bookmark" &&
      (row.folder ?? row.root)
        ? [
            {
              label: "Show in Folder",
              run: () => {
                showInFolder(row);
              },
            },
          ]
        : []),
      ...(isOne ? ["separator" as const] : []),
      {
        label: "Cut",
        run: () => {
          copy(targets);
          remove(targets);
        },
      },
      {
        label: "Copy",
        run: () => {
          copy(targets);
        },
      },
      ...(clip.length > 0 && !isSearch
        ? [
            {
              label: "Paste",
              run: () => {
                paste(row);
              },
            },
          ]
        : []),
      "separator",
      {
        destructive: true,
        label: "Delete",
        run: () => {
          remove(targets);
        },
      },
    ];
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("input, textarea, [role=menu]")
    ) {
      return;
    }
    const isCommand = commandKeyHeld(event.nativeEvent);
    const key = event.key.toLowerCase();
    const focusedAt = order.indexOf(focusId ?? "");
    const step = (by: number) => {
      const next =
        order[Math.min(order.length - 1, Math.max(0, focusedAt + by))];
      if (next === undefined) {
        return;
      }
      setFocusId(next);
      setSelection(
        event.shiftKey
          ? selectionAfterClick(selection, order, next, { extend: true })
          : { anchor: next, ids: new Set([next]) },
      );
      list.current
        ?.querySelector(`[data-outline-row="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    };
    const focused = rows[focusedAt];
    if (key === "arrowdown" || key === "arrowup") {
      event.preventDefault();
      step(focusedAt === -1 ? 0 : key === "arrowdown" ? 1 : -1);
    } else if (
      (key === "arrowright" || key === "arrowleft") &&
      focused !== undefined &&
      focused.kind !== "bookmark" &&
      !isSearch
    ) {
      event.preventDefault();
      toggleFolder(focused.id, key === "arrowright");
    } else if (key === "enter" && picked.length > 0) {
      event.preventDefault();
      if (picked.length === 1 && picked[0]) {
        openRow(picked[0]);
      } else {
        openInNewTabs(picked);
      }
    } else if ((key === "delete" || key === "backspace") && picked.length > 0) {
      event.preventDefault();
      remove(picked);
    } else if (key === "escape" && picked.length > 0) {
      event.preventDefault();
      setSelection(NOTHING_SELECTED);
    } else if (isCommand && key === "a") {
      event.preventDefault();
      setSelection({ anchor: order[0], ids: new Set(order) });
    } else if (isCommand && key === "c" && picked.length > 0) {
      event.preventDefault();
      copy(picked);
    } else if (isCommand && key === "x" && picked.length > 0) {
      event.preventDefault();
      copy(picked);
      remove(picked);
    } else if (isCommand && key === "v" && !isSearch) {
      event.preventDefault();
      paste();
    }
  };

  useOutlineTarget({
    isOff: isSearch,
    list: () => list.current,
    targetAt: (now, ...at) => dropTargetAt(now, rows, ...at),
  });
  const drop = useOutlineDrop();
  /**
   * A press that past the start holds the rows picked, or its own row alone
   * where it is not picked, and picks what it holds. A bookmark alone is
   * held as the bar's are, landing anywhere one does; several rows, or a
   * folder, are held as rows of the page, which move only on it.
   */
  const pressRow = (
    event: React.PointerEvent<HTMLElement>,
    row: OutlineRow,
  ) => {
    if (row.kind === "root") {
      return;
    }
    const ids = selection.ids.has(row.id)
      ? order.filter((each) => each !== OTHER_ROOT && selection.ids.has(each))
      : [row.id];
    const onHeld = () => {
      setSelection({ anchor: ids.at(-1), ids: new Set(ids) });
    };
    if (ids.length === 1 && row.kind === "bookmark") {
      pressBookmark(
        event,
        {
          id: row.bookmark.id,
          title: titleOfRow(row),
          url: row.bookmark.url,
        },
        onHeld,
      );
    } else if (!isSearch) {
      pressRows(
        event,
        {
          ids,
          title:
            ids.length === 1
              ? titleOfRow(row)
              : `${ids.length.toLocaleString(displayLocale)} bookmarks`,
        },
        onHeld,
      );
    }
  };

  const pageRef = useRef<HTMLDivElement>(null);
  const empty = rows.length === 0;
  return (
    <div
      className="@container/activity flex h-full min-h-0 flex-col bg-background"
      data-find-surface
      {...{ [FOLLOWS_SLIDE]: "start" }}
      ref={pageRef}
    >
      {/* The search and the page's menu are on the tab's bar. */}
      <InRow slot="menu">
        <PageMenu
          isSearch={isSearch}
          onAddBookmark={() => {
            afterMenu.open(() => {
              setEditing({
                bookmark: {
                  id: crypto.randomUUID(),
                  order: 0,
                  title: "",
                  url: "",
                },
                isNew: true,
                kind: "bookmark",
              });
            });
          }}
          onAddFolder={() => {
            // Into the folder picked, or beside the bookmark picked, as a
            // browser's manager adds one.
            const row = picked.at(-1);
            const initialPlace =
              row?.kind === "folder"
                ? row.folder.id
                : row?.kind === "root"
                  ? OTHER_ROOT
                  : row
                    ? keyOfPlace(
                        placeOf(store.get(bookmarksStateAtom), row.bookmark),
                      )
                    : undefined;
            afterMenu.open(() => {
              setEditing({ initialPlace, kind: "newFolder" });
            });
          }}
          onCloseAutoFocus={afterMenu.onCloseAutoFocus}
          onSort={() => {
            void apply(sortByNameOps(store.get(bookmarksStateAtom)));
            toast.success("Sorted by name");
          }}
        />
      </InRow>
      <InRow slot="tail">
        <BarSearchField
          anchor={pageRef}
          onChange={onSearch}
          placeholder="Search bookmarks"
          value={q}
        />
      </InRow>
      {empty ? (
        // With no rows to walk, the page itself is worked from.
        <div
          className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground outline-none"
          {...{ [FOLLOWS_SLIDE]: 320 }}
          data-keyboard-home
          tabIndex={-1}
        >
          {isSearch ? (
            <NoSearchResults
              onClear={() => {
                onSearch("");
              }}
              words={q}
            />
          ) : (
            "Press the star at the end of an address to bookmark it."
          )}
        </div>
      ) : (
        <div
          aria-label="Bookmarks"
          aria-multiselectable
          className="relative min-h-0 flex-1 overflow-y-auto scroll-fade-y px-4 py-4 outline-none @min-[640px]/activity:px-6"
          data-keyboard-home
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            // A press on the page around the rows lets go of what is picked.
            if (event.target === event.currentTarget) {
              setSelection(NOTHING_SELECTED);
            }
          }}
          ref={list}
          role="listbox"
          tabIndex={0}
        >
          <div className="relative rounded-xl border border-border bg-card p-2">
            {rows.map((row, at) => (
              <OutlineRowView
                drop={drop.row}
                isHeld={drop.held.has(row.id)}
                isPicked={selection.ids.has(row.id)}
                joins={{
                  above: isPickedBeside(
                    row,
                    rows[at - 1],
                    selection.ids,
                    isSearch,
                  ),
                  below: isPickedBeside(
                    row,
                    rows[at + 1],
                    selection.ids,
                    isSearch,
                  ),
                }}
                isSearch={isSearch}
                key={`${row.id}${row.kind === "bookmark" && row.folder ? ":in" : ""}`}
                menu={menuOf(row)}
                onMenuCloseAutoFocus={afterMenu.onCloseAutoFocus}
                middleClick={middleClickOf(row)}
                onClick={(event) => {
                  setFocusId(row.id);
                  select(
                    selectionAfterClick(selection, order, row.id, {
                      extend: event.shiftKey,
                      toggle: commandKeyHeld(event.nativeEvent),
                    }),
                  );
                }}
                onMenu={() => {
                  if (!selection.ids.has(row.id)) {
                    setSelection({ anchor: row.id, ids: new Set([row.id]) });
                  }
                }}
                onOpen={() => {
                  openRow(row);
                }}
                onPointerDown={(event) => {
                  pressRow(event, row);
                }}
                onToggle={() => {
                  toggleFolder(row.id);
                }}
                row={row}
              />
            ))}
          </div>
        </div>
      )}
      {editing?.kind === "bookmark" && (
        <BookmarkEditor
          bookmark={editing.bookmark}
          isNew={editing.isNew}
          onClose={() => {
            setEditing(undefined);
            list.current?.focus();
          }}
        />
      )}
      {editing?.kind === "folder" && (
        <RenameFolderDialog
          folder={editing.folder}
          onClose={() => {
            setEditing(undefined);
            list.current?.focus();
          }}
        />
      )}
      {editing?.kind === "newFolder" && (
        <FolderEditor
          initialPlace={editing.initialPlace}
          onClose={() => {
            setEditing(undefined);
            list.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function titleOfRow(row: OutlineRow): string {
  return row.kind === "root"
    ? OTHER_ROOT_TITLE
    : row.kind === "folder"
      ? row.folder.title
      : bookmarkName(row.bookmark);
}

/**
 * What a bookmark opens, said under its name: a site's address, a chat, a
 * file or a folder, or one of the app's own pages; with the folder it is
 * filed in, in a search.
 */
function kindOf(url: string): string {
  const target = targetOfAddress(url);
  if (!target) {
    return `${APP_NAME} page`;
  }
  if (target.kind === "page") {
    return bareAddress(target.url);
  }
  if (target.kind === "path") {
    return target.isFolder ? "Folder" : "File";
  }
  const screen = matchScreen(target.href).kind;
  return screen === "chat" ||
    screen === "chatOfSession" ||
    screen === "chatLink"
    ? "Chat"
    : `${APP_NAME} page`;
}

/** The page's ⋯: what acts on every bookmark, as a browser's manager has it. */
function PageMenu({
  isSearch,
  onAddBookmark,
  onAddFolder,
  onCloseAutoFocus,
  onSort,
}: {
  isSearch: boolean;
  onAddBookmark: () => void;
  onAddFolder: () => void;
  onCloseAutoFocus: (event: Event) => void;
  onSort: () => void;
}) {
  return (
    <DropdownMenu>
      <ToolbarTooltip label="More">
        <DropdownMenuTrigger asChild>
          <button
            aria-label="More"
            className={TOOLBAR_ICON_BUTTON_CLASSNAME}
            type="button"
          >
            <DotsThreeIcon className="size-4" weight="bold" />
          </button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent
        align="start"
        className="w-52"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DropdownMenuItem disabled={isSearch} onSelect={onSort}>
          Sort by Name
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={isSearch} onSelect={onAddBookmark}>
          Add New Bookmark…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isSearch} onSelect={onAddFolder}>
          Add New Folder…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Whether `next` is picked at the same depth as `row`, so the two picked rows draw as one block. */
function isPickedBeside(
  row: OutlineRow,
  next: OutlineRow | undefined,
  picked: ReadonlySet<string>,
  isSearch: boolean,
) {
  return (
    next !== undefined &&
    picked.has(row.id) &&
    picked.has(next.id) &&
    (isSearch || next.depth === row.depth)
  );
}

/**
 * One row of the outline, History's row less its time and its box: a
 * folder's caret, the mark, the name, what it is, and its ⋮. What is in
 * a folder or All Bookmarks sits indented under it.
 */
function OutlineRowView({
  drop,
  isHeld,
  isPicked,
  isSearch,
  joins,
  menu,
  middleClick,
  onClick,
  onMenu,
  onMenuCloseAutoFocus,
  onOpen,
  onPointerDown,
  onToggle,
  row,
}: {
  /** The row what is dragged would land at now, which this row draws if it is it. */
  drop: { at: "after" | "before" | "into"; id: string } | undefined;
  isHeld: boolean;
  isPicked: boolean;
  isSearch: boolean;
  /** Which picked neighbors this picked row runs into, drawing one block. */
  joins: RowJoins;
  menu: RowMenuItem[];
  middleClick: Pick<
    React.DOMAttributes<HTMLElement>,
    "onAuxClick" | "onMouseDown"
  >;
  onClick: (event: React.MouseEvent) => void;
  /** Its menu is opening, which picks it where it is not picked. */
  onMenu: () => void;
  onMenuCloseAutoFocus: (event: Event) => void;
  onOpen: () => void;
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onToggle: () => void;
  row: OutlineRow;
}) {
  const at = drop?.id === row.id ? drop.at : undefined;
  const isInto = at === "into";
  const line = at === "before" ? "top" : at === "after" ? "bottom" : false;
  const depth = isSearch ? 0 : row.depth;
  const sub =
    row.kind !== "bookmark"
      ? row.count === 1
        ? "1 bookmark"
        : `${row.count.toLocaleString(displayLocale)} bookmarks`
      : isSearch && (row.folder ?? row.root)
        ? `${kindOf(row.bookmark.url)} · in ${row.folder?.title ?? OTHER_ROOT_TITLE}`
        : kindOf(row.bookmark.url);
  const words = (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <span className="min-w-0 shrink truncate text-sm">{titleOfRow(row)}</span>
      <span className="min-w-0 truncate text-[13px] text-muted-foreground">
        {sub}
      </span>
    </span>
  );
  return (
    <ContextMenu
      onOpenChange={(isOpen) => {
        if (isOpen) {
          onMenu();
        }
      }}
    >
      <ContextMenuTrigger asChild>
        <div
          aria-selected={isPicked}
          className={cn(
            "group/row relative flex min-h-10 cursor-default items-center gap-3 rounded-lg px-2.5 select-none",
            depth === 1 && "ml-7.5",
            depth === 2 && "ml-15",
            "[--row-join-inset:0.625rem]",
            isPicked ? "bg-foreground/8" : "hover:bg-foreground/5",
            joinedRowClassName(joins),
            isInto && DROP_TONE,
            isHeld && "opacity-40",
          )}
          data-outline-row={row.id}
          {...middleClick}
          onClick={onClick}
          onDoubleClick={onOpen}
          onPointerDown={onPointerDown}
          role="option"
        >
          {line && (
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-x-2.5 h-0.5 rounded-full bg-primary",
                line === "top" ? "-top-px" : "-bottom-px",
              )}
              data-slot="bookmark-drop-line"
            />
          )}
          {row.kind !== "bookmark" && !isSearch ? (
            <button
              aria-expanded={row.isOpen}
              aria-label={row.isOpen ? "Close folder" : "Open folder"}
              className="-mr-1.5 grid size-4 shrink-0 cursor-default place-items-center text-foreground/50"
              onClick={(event) => {
                event.stopPropagation();
                onToggle();
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
              }}
              type="button"
            >
              <CaretRightIcon
                className={cn(
                  "size-3.5 transition-transform",
                  row.isOpen && "rotate-90",
                )}
              />
            </button>
          ) : null}
          <span className="grid size-5 shrink-0 place-items-center">
            {row.kind === "root" ? (
              <BookmarksIcon className="size-4 text-foreground/60" />
            ) : row.kind === "folder" ? (
              <FolderSimpleIcon className="size-4 text-foreground/60" />
            ) : (
              <AddressMark address={row.bookmark.url} />
            )}
          </span>
          {row.kind === "bookmark" ? (
            <PageTooltip
              title={row.bookmark.title || undefined}
              url={row.bookmark.url}
            >
              {words}
            </PageTooltip>
          ) : (
            words
          )}
          <DropdownMenu
            onOpenChange={(isOpen) => {
              if (isOpen) {
                onMenu();
              }
            }}
          >
            <ToolbarTooltip label="More">
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label={`More for ${titleOfRow(row)}`}
                  className={cn(
                    "shrink-0 text-foreground/60 data-[state=open]:opacity-100",
                    isPicked
                      ? ""
                      : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
                  )}
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <DotsThreeVerticalIcon className="size-4" weight="bold" />
                </Button>
              </DropdownMenuTrigger>
            </ToolbarTooltip>
            <DropdownMenuContent
              align="end"
              className="w-56"
              onCloseAutoFocus={onMenuCloseAutoFocus}
            >
              <RowMenu components={dropdownMenuComponents} items={menu} />
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-56"
        onCloseAutoFocus={onMenuCloseAutoFocus}
      >
        <RowMenu components={contextMenuComponents} items={menu} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** One line of a row's menu, a bookmark's Move To, or a rule between groups of them. */
type RowMenuItem =
  | "separator"
  | { moveTo: Bookmark }
  | {
      destructive?: boolean;
      disabled?: boolean;
      label: string;
      run: () => void;
    };

/** A row's menu, written once for its ⋮ and its right click. */
function RowMenu({
  components,
  items,
}: {
  components: MenuComponents;
  items: RowMenuItem[];
}) {
  const { Item, Separator } = components;
  return items.map((item, index) =>
    item === "separator" ? (
      <Separator key={`rule-${index.toString()}`} />
    ) : "moveTo" in item ? (
      <MoveToItems
        bookmark={item.moveTo}
        components={components}
        key="moveTo"
      />
    ) : (
      <Item
        disabled={item.disabled}
        key={item.label}
        onSelect={item.run}
        variant={item.destructive ? "destructive" : "default"}
      >
        {item.label}
      </Item>
    ),
  );
}
