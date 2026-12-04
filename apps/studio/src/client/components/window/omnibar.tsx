import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import { useSearchPicks } from "@/client/hooks/use-search-picks";
import { type PickLog, rememberedPick } from "@/shared/remembered-picks";
import { useSteadyCallbacks } from "@/client/hooks/use-steady-callbacks";
import { PageFavicon } from "@/client/components/favicon";
import { RelativeTime } from "@/client/components/relative-time";
import {
  noteHttpsByDefault,
  noteTypedPage,
  removeFromHistory,
} from "@/client/hooks/use-browser-history";
import {
  type AddressTarget,
  sameAddress,
  targetOfAddress,
} from "@/client/bookmarks/address";
import { hrefOfTarget, openAddressBy } from "@/client/bookmarks/open-address";
import { bookmarksAtom } from "@/client/bookmarks/store";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system";
import { RECENTS_ROOT } from "@/client/components/window/computer-page";
import { activityLabel } from "@/client/components/window/chats";
import { useMinuteClock } from "@/client/components/window/use-minute-clock";
import { useWindow } from "@/client/components/window/context";
import {
  addressCompletion,
  bareAddress,
  directoryApp,
  isSearchWords,
  matchEntries,
  pastSearches,
  pathQuery,
  shownAddress,
  siteOf,
} from "@/client/components/window/omnibar-match";
import {
  initialOmnibarField,
  omnibarField,
  registerFieldEditor,
} from "@/client/components/window/omnibar-field";
import {
  relativeHostPath,
  segmentsOf,
} from "@/client/components/window/host-path";
import { debugHrefOf } from "@/client/components/window/debug-address";
import { isGroupScreenHref } from "@/client/components/window/group-screen";
import { ShellContext } from "@/client/components/window/shell-context";
import { matchScreen } from "@/client/components/window/window-href";
import { type TabLocation } from "@/client/components/window/tab-location";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { iconHostOf } from "@/client/lib/favicon-url";
import { isTypingTarget } from "@/client/lib/is-typing-target";
import { leaveField } from "@/client/lib/keyboard-home";
import {
  locateTypedPath,
  type MissedPath,
  missedPathNotice,
  shownTypedPath,
  typedPathHere,
} from "@/client/lib/locate-typed-path";
import { type TypedPath, typedFileName } from "@/client/lib/typed-path";
import {
  searchedWordsOf,
  webSearchLabel,
  webSearchUrl,
} from "@/client/lib/resolve-url-or-search";
import { typedAddress } from "@/client/lib/typed-address";
import { cn } from "@/client/lib/utils";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { rpcClient } from "@/client/rpc/client";
import { type Bookmark, inOrder } from "@/shared/bookmarks";
import {
  COMPUTER_ROOT,
  fileHref,
  folderHref,
  missingPathHref,
} from "@/shared/computer-href";
import {
  type BuiltInPage,
  builtInPages,
  SETTINGS_SECTIONS,
} from "@/shared/instrument-screens";
import {
  chatAddressOf,
  displayHostPath,
  expandHomePath,
  isInstrumentAddress,
  withoutWww,
} from "@instrument-org/shared";
import { type ChatId, WINDOW_ID } from "@instrument-org/workspace/client";
import { ClockCounterClockwiseIcon } from "@phosphor-icons/react/ClockCounterClockwise";
import { CodeIcon } from "@phosphor-icons/react/Code";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useAtomValue } from "jotai";
import ms from "ms";
import { unique } from "radashi";
import {
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { AddressMark, AppMark } from "./app-chip";
import { AppIcon } from "./app-icon";
import { useAppsBySlug } from "./apps-by-slug";
import {
  isKnownSite,
  TypedAddressMark,
  typedAddressLabel,
  typedAddressName,
} from "./typed-address-row";
import { OmniList, type OmniRow } from "./omnibar-list";
import { type OpenAsk, type PickPlace, pickAskOf } from "./open-ask";
import { useOpenPageTab } from "./open-page-tab";
import { pickPlaceOf, useHeldPickPlace } from "./pick-keys";
import { useWindowTabs } from "./window-tabs";
import { useFieldPages } from "./known-pages";
import { pageRows } from "./page-rows";
import { pageRowText } from "./result-row";
import { whereOfAddress } from "./row-text";
import { chatListOptions } from "./chat-list-query";
import { bookmarkName } from "./bookmark-edits";

/** Rows of each kind past the one Enter takes: three, as the command menu lists. */
const PER_KIND_SHOWN = 3;
/** Chats listed under the web's rows, the newest talked in. */
const CHATS_SHOWN = 2;
/** Rows listed in all, the one Enter takes among them. */
const ROWS_SHOWN = 8;

/** No chat titles, for a field outside a window's shell. */
const NO_CHAT_TITLES = new Map<ChatId, string>();
/** A folder's names a path reaches, which read as the folder's listing rather than a kind of result. */
const ENTRIES_SHOWN = 8;

/**
 * What an address in the field opens: in developer mode a debug page's
 * (`debugHrefOf`), which nowhere but the field takes, and otherwise what
 * any address opens (`targetOfAddress`).
 */
function fieldTargetOf(
  address: string,
  isDeveloperMode: boolean,
): AddressTarget | undefined {
  const debugHref = isDeveloperMode ? debugHrefOf(address) : undefined;
  return debugHref === undefined
    ? targetOfAddress(address)
    : { href: debugHref, kind: "screen" };
}

/** What the field says it is for, empty and to a screen reader. */
const PROMPT = "Search or enter address";

/**
 * A tab's address field, which reads what is typed the same way whatever the
 * tab shows: an address or a path goes there, and anything else searches the
 * web. What the tab shows decides only the address the field opens with.
 *
 * The first row is always what Enter does with the words in the field, and it
 * is what the field says: an address a browser would open, a path, or a
 * search. The rows under it are other things the words could mean (bookmarks,
 * the app's own pages and chats by name, pages the window knows, the engine's
 * suggestions, a folder's names), and the arrows pick one without the field
 * forgetting what was typed. The field finishes an address or a path's name
 * ahead of the caret, from where the browser has been or what the folder
 * holds, the way a browser's address bar does.
 */
export function Omnibar({
  hint,
  initial = "",
  liveAddress,
  location,
  onSent,
  onSite,
  onVisit,
  resting,
  takesCaret = true,
}: {
  /** What the field shows at its end while it is empty and has no caret: the keys that put the caret in it. */
  hint?: ReactNode;
  /** What the field says when it is edited: the place, ready to be typed over. */
  initial?: string;
  /**
   * The address of what is up as it stands when the field is pressed, read
   * then rather than kept: a page's, with wherever it has gone in itself.
   * Undefined when it has none, which leaves `initial`.
   */
  liveAddress?: () => string | undefined;
  /** Where the tab is, which says whether the address in the field is one to go to again. */
  location: TabLocation;
  /** Called as the field sends the tab somewhere, ahead of the place changing: the words typed are done with. */
  onSent?: () => void;
  /** Where a site goes when one is asked for: the tab's own guest, on a page. Absent, a new tab. */
  onSite?: (url: string) => void;
  /** Where a screen the field names goes: the tab this row is over, when that tab is not the router's. */
  onVisit?: (href: string) => void;
  /**
   * What the field shows until it is pressed: the place, in its own marks.
   * Absent on a new tab, which has nowhere to show and takes the caret at once.
   */
  resting?: ReactNode;
  /** Whether an empty field takes the caret as it arrives; false where something beside it has the caret first. */
  takesCaret?: boolean;
}) {
  const { openPage, openScreen, showTab } = useWindow();
  const windowTabs = useWindowTabs();
  const isDeveloperMode = useDeveloperMode();
  const router = useRouter();
  const routerLocation = useRouterState({
    select: (routerState) => routerState.location,
  });
  const [{ canComplete, highlight, isEditing, isFocused, place, query }, send] =
    useReducer(
      omnibarField,
      initialOmnibarField(initial, resting === undefined),
    );
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  // What was typed over the place, which is what the rows answer to; the
  // place itself, left as it was, asks for nothing.
  const typed = query.trim() === place.trim() ? "" : query;

  // A new tab the user opened should be ready to type in, but this field also
  // appears when a channel with no tabs is switched to, and there the caret
  // belongs in that channel's composer. So it takes the keyboard as it
  // arrives and only while nothing else is holding it. A field in the tab
  // just left still holds focus here, since a tab behind is only made
  // invisible and focus leaves it at the next style pass, so only a field
  // still on screen counts.
  const takeFocus = useEffectEvent(() => {
    const held = document.activeElement;
    if (
      takesCaret &&
      resting === undefined &&
      !(
        isTypingTarget(held) &&
        held?.checkVisibility({ visibilityProperty: true })
      )
    ) {
      input.current?.focus();
    }
  });
  // Once, as the field arrives.
  useEffect(() => {
    takeFocus();
  }, []);
  // What a press on the field and the chord for it open for typing
  // (`editField`).
  useEffect(() => {
    const box = input.current;
    return box
      ? registerFieldEditor(box, () => {
          send({ type: "edit" });
        })
      : undefined;
  }, []);

  /** Takes the tab this field is over to a screen: its own when it keeps one, the router's otherwise. */
  const visit = (href: string) => {
    onSent?.();
    if (onVisit) {
      onVisit(href);
    } else {
      router.history.push(href);
    }
  };
  /** Where a site goes: this tab's own guest on a page, a tab of its own anywhere else. */
  const openSite = (url: string) => {
    onSent?.();
    noteTypedPage(url);
    (onSite ?? openPage)(url);
  };
  /**
   * Opens any address the field takes, the app's own `instrument://` ones
   * too: in this tab where a tab can stand at it, a path looked for first
   * as a typed one is, and anything else where the app keeps it (a chat is
   * a tab group of its own).
   */
  const openAddress = (address: string) => {
    const target = fieldTargetOf(address, isDeveloperMode);
    if (!target) {
      return;
    }
    if (target.kind === "page") {
      openSite(target.url);
      return;
    }
    const typedPath =
      target.kind === "path" ? typedPathHere(target.path) : undefined;
    if (typedPath) {
      void openPath(typedPath);
      return;
    }
    const href = hrefOfTarget(target);
    if (isGroupScreenHref(href)) {
      visit(href);
    } else {
      openScreen(href);
    }
    leave();
  };
  // Done with: the field goes back to showing the place, or to empty on a
  // new tab, which has no place to show.
  const leave = () => {
    if (resting === undefined) {
      send({ type: "clear" });
    }
    // What was asked for may be the tab up at another address, whose page
    // then has the keyboard, as in a browser.
    leaveField(input.current);
  };

  /**
   * Opens a folder where the field is, rooted where the tab already is when
   * the folder is under it, so the columns keep their place.
   */
  const openFolder = (host: string) => {
    const home = window.api.homeDir;
    const here = matchScreen(routerLocation.href);
    const currentRoot =
      here.kind === "computer" &&
      here.root !== RECENTS_ROOT &&
      here.root !== COMPUTER_ROOT
        ? here.root
        : undefined;
    const currentRootHost =
      currentRoot === undefined ? undefined : expandHomePath(currentRoot, home);
    // Where the path sits under the tab's root, spelled with slashes as the
    // tab's address is.
    const below =
      currentRootHost === undefined
        ? null
        : host === currentRootHost
          ? ""
          : relativeHostPath(currentRootHost, host);
    visit(
      router.buildLocation({
        search:
          currentRoot !== undefined && below !== null
            ? { path: below === "" ? "" : `${below}/`, root: currentRoot }
            : { path: "", root: host === home ? "~" : host },
        to: "/files",
      }).href,
    );
    leave();
  };
  // A path pressed Return on that led nowhere, kept until the words in the
  // field change: it answers that Return alone, so the same words typed
  // again later are looked for again.
  const [missed, setMissed] = useState<
    undefined | { outcome: MissedPath; shown: string; typed: string }
  >();
  if (missed !== undefined && missed.typed !== typed.trim()) {
    setMissed(undefined);
  }
  // A path still being looked for, once the look has gone on long enough
  // to say so.
  const [looking, setLooking] = useState<string>();
  /**
   * Opens a typed path where the field is: a folder in this tab, a file as
   * its tab, and a place the system would not let the app read as the folder
   * view saying so, which is where it is undone. A path with nothing at it
   * opens a tab at it that says it can't find it, as a browser's tab does for
   * a `file://` address with nothing there, unless the words may as well be
   * a search; that one, and a path whose look failed, stay in the field,
   * which says so under the words.
   */
  const openPath = async (path: TypedPath) => {
    if (looking === path.typed) {
      return;
    }
    const located = await locateTypedPath(path, {
      onSlow: () => {
        setLooking(path.typed);
      },
    });
    setLooking(undefined);
    switch (located.kind) {
      case "file": {
        visit(fileHref(located.path));
        leave();
        return;
      }
      case "folder":
      case "refused": {
        openFolder(located.path);
        return;
      }
      case "missing": {
        if (!path.alsoSearch) {
          visit(missingPathHref(located.path, path.written));
          leave();
          return;
        }
        setMissed({ outcome: located, shown: path.shown, typed: path.typed });
        send({ index: 0, type: "highlight" });
        return;
      }
      case "failed": {
        setMissed({ outcome: located, shown: path.shown, typed: path.typed });
        send({ index: 0, type: "highlight" });
      }
    }
  };

  // What was picked here before for these words, which lists under the
  // first row.
  const picks = useSearchPicks({ enabled: isEditing, of: "field" });
  /** Opens an address where a held key asks (`pickAskOf`), the app's own included. */
  const openAddressWith = (address: string, ask: OpenAsk) => {
    onSent?.();
    openAddressBy(address, ask, {
      openPage: (url, asked) => {
        noteTypedPage(url);
        openPage(url, asked);
      },
      openScreen: (href, asked) => {
        openScreen(href, asked);
      },
    });
  };
  /** Brings up the tab of this window a chat is open in, false where it has none. */
  const showChat = (chat: ChatId) => {
    const tab = windowTabs.chatTab(chat);
    return tab !== undefined && (showTab?.(tab.id) ?? false);
  };
  const found = useOmnibarRows({
    canComplete,
    isEditing,
    open: {
      isChatOpen: (chat) => windowTabs.chatTab(chat) !== undefined,
      openAddress,
      openAddressWith,
      openFolder,
      openPath,
      openScreenWith: (href, ask) => {
        onSent?.();
        openScreen(href, ask);
      },
      openSite,
      showChat,
      showTab,
      visit,
    },
    picks: picks.log,
    typed,
  });
  // Steady, as the rows a missed path offers are built while rendering and
  // these reach the field itself.
  const missedOpeners = useSteadyCallbacks({ openFolder, openSite });
  const notice =
    missed !== undefined && missed.typed === typed.trim() ? missed : undefined;
  const shownRows = notice
    ? missedRows(notice.outcome, notice.typed, missedOpeners)
    : found;
  const { completion } = shownRows;
  // Rows taken off history go at once, ahead of history saying so.
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const listed = shownRows.rows.filter((row) => !removedIds.has(row.id));
  const rows =
    looking === typed.trim()
      ? listed.map((row) =>
          row.id === "path" ? { ...row, detail: "Looking…" } : row,
        )
      : listed;
  const current = Math.min(highlight, Math.max(0, rows.length - 1));
  // Nothing is listed until something is typed: a new tab's page already
  // shows the bookmarks and recent pages, and a page's field holds its
  // address.
  const isListShown = isEditing && typed.trim() !== "";
  const picked = current > 0 ? rows[current] : undefined;
  // The field says what Enter will do: the words with the rest of an address
  // written in ahead of the caret, or the row the arrows are on.
  const shown = picked?.fill ?? `${query}${completion}`;

  // The part the field wrote in is selected, so the next letter typed
  // replaces it and Backspace takes it away, the way a browser's does.
  useLayoutEffect(() => {
    const box = input.current;
    if (completion && !picked && box && document.activeElement === box) {
      box.setSelectionRange(query.length, query.length + completion.length);
    }
  }, [completion, picked, query]);

  const remove = (row: OmniRow | undefined) => {
    if (!row?.remove) {
      return;
    }
    row.remove();
    setRemovedIds((ids) => new Set([...ids, row.id]));
    send({
      index: Math.min(current, Math.max(0, rows.length - 2)),
      type: "highlight",
    });
  };
  /**
   * Opens a row where the keys held say (`PickPlace`): in place, or where a
   * held key asks for a row that can go there. On its Switch to tab button
   * (`isSwitch`), in place is that other tab.
   */
  const run = (
    row: OmniRow | undefined,
    goesTo: PickPlace,
    { isSwitch = false } = {},
  ) => {
    if (!row) {
      return;
    }
    if (!notice) {
      picks.note(typed.trim(), row.id);
    }
    if (goesTo !== "here" && row.openWith) {
      row.openWith(pickAskOf(goesTo));
      leave();
      return;
    }
    if (isSwitch && row.switchTo) {
      row.switchTo();
      leave();
      return;
    }
    row.run();
    if (!row.leavesItself) {
      leave();
    }
  };
  // Where a pick made now would go by the keys held, which the lit row says.
  const held = useHeldPickPlace(isListShown);
  // The row whose Switch to tab button Tab moved the keyboard onto, while
  // it stays lit for the same words.
  const [switchKeyed, setSwitchKeyed] = useState<{
    id: string;
    typed: string;
  }>();
  const isSwitchKeyed =
    switchKeyed !== undefined &&
    switchKeyed.typed === typed &&
    rows[current]?.id === switchKeyed.id &&
    rows[current]?.switchTo !== undefined;
  /** The words as the field shows them become the words typed, and the field goes on from there. */
  const takeShown = (words: string) => {
    send({ query: words, type: "take" });
  };

  return (
    <>
      {!isEditing && resting !== undefined && resting}
      <input
        aria-activedescendant={
          isListShown && rows.length > 0 ? `${listId}-${highlight}` : undefined
        }
        aria-autocomplete="both"
        aria-controls={isListShown ? listId : undefined}
        aria-expanded={isListShown}
        aria-label={PROMPT}
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground",
          // A new tab's empty box rests with its placeholder centered, the
          // way a search box does; the caret and the words typed start at
          // the left.
          resting === undefined && query === "" && !isFocused && "text-center",
          // Kept in the box while the place is shown, so a press on the box
          // has something to put the caret in; it takes the box over on focus.
          // Out of the pointer's way while it lies over the place, so a press
          // reaches the part of the place under it; the box hands it the caret
          // itself for a press anywhere else.
          !isEditing &&
            resting !== undefined &&
            "pointer-events-none absolute inset-0 opacity-0",
        )}
        onBlur={() => {
          send({
            place: resting === undefined ? undefined : initial,
            type: "blur",
          });
        }}
        onChange={(event) => {
          const box = event.currentTarget;
          const { nativeEvent } = event;
          send({
            canComplete:
              nativeEvent instanceof InputEvent &&
              nativeEvent.inputType === "insertText" &&
              box.selectionEnd === box.value.length,
            query: box.value,
            type: "input",
          });
        }}
        onFocus={(event) => {
          const live = resting === undefined ? undefined : liveAddress?.();
          // In the box before the selection below, which a render would
          // otherwise move to the end when it wrote the address in.
          if (live !== undefined) {
            event.currentTarget.value = live;
          }
          // A new tab's box is open for typing whatever brought the caret.
          send({ edits: resting === undefined, place: live, type: "focus" });
          // The place, selected whole, so typing replaces it the way it does
          // in a browser's address bar.
          event.currentTarget.select();
        }}
        onPointerDown={() => {
          send({ type: "edit" });
        }}
        onKeyDown={(event) => {
          switch (event.key) {
            case "ArrowDown": {
              event.preventDefault();
              setSwitchKeyed(undefined);
              send({
                index: Math.max(0, Math.min(rows.length - 1, current + 1)),
                type: "highlight",
              });
              break;
            }
            case "ArrowRight":
            case "End": {
              // The written-in rest is kept, and the caret goes past it.
              if (completion && !picked) {
                takeShown(shown);
              }
              break;
            }
            case "ArrowUp": {
              event.preventDefault();
              setSwitchKeyed(undefined);
              send({ index: Math.max(0, current - 1), type: "highlight" });
              break;
            }
            case "Backspace":
            case "Delete": {
              // Shift-Delete takes the lit row off history, as in Chrome.
              if (event.shiftKey && isListShown && rows[current]?.remove) {
                event.preventDefault();
                remove(rows[current]);
              }
              break;
            }
            case "Enter": {
              event.preventDefault();
              if (typed.trim() !== "") {
                // A path with no row for it (a hidden name, a folder past the
                // listing's cut or refused to it, a listing still on its way)
                // is still opened as typed.
                const typedPath = rows[current]
                  ? undefined
                  : typedPathHere(typed);
                if (typedPath) {
                  void openPath(typedPath);
                } else {
                  run(rows[current], pickPlaceOf(event), {
                    isSwitch: isSwitchKeyed,
                  });
                }
                break;
              }
              // Nothing typed over the place, so no list is showing and no
              // row is what was asked for. The place itself, entered as it
              // stands, goes there again the way a browser's address does: a
              // path is opened afresh, and anything else hands the field
              // back to the place. A page that doesn't exist may stand at a
              // tab's own address, which reads as a path and is none.
              const here = query.trim();
              const again =
                location.kind === "missing" ? undefined : typedPathHere(query);
              if (
                isInstrumentAddress(here) &&
                fieldTargetOf(here, isDeveloperMode)
              ) {
                openAddress(here);
              } else if (again) {
                void openPath(again);
              } else if (resting !== undefined) {
                leaveField(event.currentTarget);
              }
              break;
            }
            case "Escape": {
              // Back to the words typed first, then to the place.
              if (picked || completion) {
                event.preventDefault();
                send({ type: "revert" });
              } else if (resting === undefined) {
                send({ type: "clear" });
              } else {
                leaveField(event.currentTarget);
              }
              break;
            }
            case "Tab": {
              // Onto the lit row's Switch to tab button and back off it, as
              // in Chrome, so Return presses it.
              const lit = rows[current];
              if (isListShown && lit?.switchTo && !event.altKey) {
                if (event.shiftKey === isSwitchKeyed) {
                  event.preventDefault();
                  setSwitchKeyed(
                    event.shiftKey ? undefined : { id: lit.id, typed },
                  );
                  break;
                }
              }
              // Takes what the field shows, to go on typing from it: a
              // folder's path, ready for a name in it.
              const fill = rows[current]?.fill;
              if (isListShown && !event.shiftKey && fill && fill !== query) {
                event.preventDefault();
                takeShown(fill);
              }
              break;
            }
            // No default
          }
        }}
        placeholder={PROMPT}
        ref={input}
        role="combobox"
        spellCheck={false}
        type="text"
        value={shown}
      />
      {hint !== undefined && query === "" && !isFocused && hint}
      {isListShown ? (
        <OmniList
          current={current}
          held={held}
          id={listId}
          isSwitchKeyed={isSwitchKeyed}
          notice={
            notice ? missedPathNotice(notice.outcome, notice.shown) : undefined
          }
          onRemove={remove}
          onRun={(row, event) => {
            run(row, pickPlaceOf(event));
          }}
          onSwitch={(row, event) => {
            run(row, pickPlaceOf(event), { isSwitch: true });
          }}
          rows={rows}
        />
      ) : null}
    </>
  );
}

/**
 * The rows the words in the field stand for, the first of them what Enter
 * does, and the rest of a name or an address the field writes in ahead of
 * the caret.
 */
function useOmnibarRows({
  canComplete,
  isEditing,
  open,
  picks,
  typed,
}: {
  canComplete: boolean;
  /** Whether the field is being typed in, the only time the rows are read. */
  isEditing: boolean;
  open: {
    /** Whether a chat is open in a tab of this window, where its row goes. */
    isChatOpen: (chat: ChatId) => boolean;
    /** Opens any address, the app's own included. */
    openAddress: (address: string) => void;
    /** Opens any address where a held key asks (`pickAskOf`). */
    openAddressWith: (address: string, ask: OpenAsk) => void;
    /** Opens a screen of the app's own where a held key asks (`pickAskOf`). */
    openScreenWith: (href: string, ask: OpenAsk) => void;
    openFolder: (host: string) => void;
    openPath: (path: TypedPath) => Promise<void>;
    openSite: (url: string) => void;
    /** Brings up the tab a chat is open in, false where it has none. */
    showChat: (chat: ChatId) => boolean;
    /** Brings a tab up in its group, false when it is not open (`WindowContextValue`). */
    showTab: ((id: string) => boolean) | undefined;
    visit: (href: string) => void;
  };
  /** What was picked in the field for what was typed (`useSearchPicks`). */
  picks: PickLog;
  typed: string;
}): { completion: string; rows: OmniRow[] } {
  const home = window.api.homeDir;
  const words = typed.trim();
  const shell = use(ShellContext);
  const appsBySlug = useAppsBySlug();
  // The pages open in this window's other tabs, whose rows end with Switch
  // to tab.
  const openTabOf = useOpenPageTab({
    chatTitles: shell?.chatTitles ?? NO_CHAT_TITLES,
    enabled: isEditing,
  });
  const directory = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  ).data;
  const isDeveloperMode = useDeveloperMode();

  const { completable, offered } = useFieldPages({ enabled: isEditing });
  const bookmarks = useAtomValue(bookmarksAtom);
  // A site's icon is asked for only once the window has been there. An
  // address still being typed, or one the engine suggests, would send every
  // host it spells out on the way to the icon service.
  const visitedHosts = new Set(
    [...completable, ...offered].map((page) => iconHostOf(page.url)),
  );
  // The icon a page announced on its last visit, as its own row wears it.
  const announcedIcons = new Map(
    [...completable, ...offered].map((page) => [page.url, page.favicon]),
  );
  const siteIcon = (url: string) =>
    visitedHosts.has(iconHostOf(url)) ? (
      <PageFavicon favicon={announcedIcons.get(url)} url={url} />
    ) : (
      <GlobeIcon className="size-4" />
    );
  // What the engine would finish the words as, asked once typing pauses
  // rather than on every letter, and never for a path or an address.
  const wantsSuggestions = isSearchWords(words);
  // Nothing asked as it opens, even with words already in it.
  const asked = useDebouncedValue(wantsSuggestions ? words : "", 120, "");
  const suggestions = useQuery(
    rpcClient.browser.searchSuggestions.queryOptions({
      input: asked ? { query: asked } : skipToken,
      // The last answer stands until the next arrives, so the list does not
      // empty and refill with every letter.
      placeholderData: keepPreviousData,
      staleTime: ms("5 minutes"),
    }),
  );

  // A path's names: the folder the words are in, and the start of a name.
  // A pasted path is listed as the path it names, out of its quotes.
  const typedHere = typedPathHere(typed);
  const path = typedHere && pathQuery(typedHere.written, { here: home, home });
  const listing = useQuery(
    computerFolderOptions(
      isEditing && path ? { id: WINDOW_ID, path: path.folder } : skipToken,
      { staleMs: ms("10 seconds") },
    ),
  );

  // A chat's row says the project it is filed under.
  const chats = useQuery({
    ...chatListOptions(),
    enabled: isEditing,
  }).data;
  const projectNames = new Map(
    (shell?.projects ?? []).map((project) => [project.id, project.name]),
  );
  const projectOfChat = (id: string) => {
    const project = chats?.find((chat) => chat.id === id)?.project;
    return project === undefined ? undefined : projectNames.get(project);
  };
  // A chat's row ends with the day it was last talked in, as the chat list's.
  const now = useMinuteClock();
  const lastTalkedOf = (id: string) =>
    chats?.find((each) => each.id === id)?.lastUserMessageAt;
  const endingOfChat = (id: string) => {
    const chat = chats?.find((each) => each.id === id);
    return chat === undefined ? undefined : (
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {activityLabel(new Date(chat.lastUserMessageAt), now)}
      </span>
    );
  };

  const { openAddress, openAddressWith } = open;
  /** What a row opening `address` does with a held key (`OmniRow.openWith`). */
  const withKeys = (address: string) => (ask: OpenAsk) => {
    openAddressWith(address, ask);
  };
  if (words === "") {
    return { completion: "", rows: [] };
  }
  // What was picked for these letters before, which each kind lists even
  // past its own limit.
  const learned = rememberedPick(picks, words, now.getTime());
  const isLearned = (id: string) => id === learned;
  // The places kept as bookmarks that the words name, which come before
  // anything but what Enter does with them.
  const lastVisits = new Map(offered.map((page) => [page.url, page.at]));
  const markRows = shownWith(
    matchBookmarks(words, bookmarks),
    PER_KIND_SHOWN,
    (bookmark) => isLearned(`bookmark:${bookmark.id}`),
  ).map((bookmark) => ({
    ...bookmarkRow(bookmark, { openAddress }),
    openWith: withKeys(bookmark.url),
    ending: visitTime(lastVisits.get(bookmark.url)),
  }));
  const isBookmarked = (url: string) =>
    bookmarks.some((bookmark) => sameAddress(bookmark.url, url));

  const searchRowOf = (searched: string): OmniRow => ({
    fill: searched,
    icon: <MagnifyingGlassIcon className="size-4" />,
    id: "search",
    name: webSearchLabel(searched),
    openWith: withKeys(webSearchUrl(searched)),
    run: () => {
      open.openSite(webSearchUrl(searched));
    },
  });

  // An address of the app's own, typed or pasted, is one place.
  const target = isInstrumentAddress(words)
    ? fieldTargetOf(words, isDeveloperMode)
    : undefined;
  if (target) {
    // A debug page's address, which only the field takes, stays as written.
    const isDebug =
      target.kind === "screen" && matchScreen(target.href).kind === "debug";
    return {
      completion: "",
      rows: [
        {
          icon: isDebug ? (
            <CodeIcon className="size-4" />
          ) : (
            <AddressMark address={words} className="size-4" />
          ),
          id: "address",
          leavesItself: true,
          openWith: withKeys(words),
          name: isDebug
            ? words
            : typedAddressLabel(
                typedAddressName(
                  { address: words, kind: "app" },
                  {
                    appsBySlug,
                    ...(shell ? { chatTitles: shell.chatTitles } : {}),
                  },
                ),
              ),
          run: () => {
            openAddress(words);
          },
        },
      ],
    };
  }

  // A path goes where it says: to the name the field finished it as, else
  // to the path as typed, with the folder's other names that match under it.
  if (typedHere && path) {
    const listed = listing.data;
    const entries = matchEntries(
      path.prefix,
      listed?.kind === "listing" ? listed.entries : [],
    );
    // The first name the start typed begins, letter for letter, so what the
    // field writes in is a real name's rest.
    const finished =
      canComplete && path.prefix !== ""
        ? entries.find((entry) => entry.name.startsWith(path.prefix))
        : undefined;
    // The name typed whole is the path itself, which is the row above it.
    const isTyped = (entry: (typeof entries)[number]) =>
      entry.name === path.prefix;
    const completion = finished ? finished.name.slice(path.prefix.length) : "";
    const entryRow = (entry: (typeof entries)[number]): OmniRow => ({
      detail: segmentsOf(path.folder).at(-1),
      fill:
        entry === finished
          ? `${typed}${completion}${entry.kind === "folder" ? "/" : ""}`
          : `${path.lead}${entry.name}${entry.kind === "folder" ? "/" : ""}`,
      icon:
        entry.kind === "folder" ? (
          <FileSystemFolderGlyph className="h-3 w-auto" />
        ) : (
          <FileTypeIcon className="size-4" fileName={entry.name} />
        ),
      id: `entry:${entry.path}`,
      name: entry.name,
      openWith: (ask) => {
        open.openScreenWith(
          entry.kind === "folder"
            ? folderHref(entry.path)
            : fileHref(entry.path),
          ask,
        );
      },
      run: () => {
        if (entry.kind === "folder") {
          open.openFolder(entry.path);
        } else {
          open.visit(fileHref(entry.path));
        }
      },
      ...(entry.kind === "folder" ? { leavesItself: true } : {}),
    });
    const first = finished
      ? entryRow(finished)
      : pathRow(
          shownTypedPath(typedHere),
          () => {
            void open.openPath(typedHere);
          },
          typedFileName(typedHere),
        );
    return {
      completion,
      rows: [
        first,
        // A path that may as well be a search.
        ...(typedHere.alsoSearch ? [searchRowOf(words)] : []),
        ...markRows,
        ...entries
          .filter(
            (entry) => entry !== finished && (finished || !isTyped(entry)),
          )
          .slice(0, ENTRIES_SHOWN)
          .map(entryRow),
      ],
    };
  }

  const completion = canComplete ? addressCompletion(typed, completable) : "";
  const whole = `${typed}${completion}`.trim();
  const address = typedAddress(whole);
  const site = address?.kind === "page" ? address : undefined;
  const known = site
    ? completable.find(
        (page) => bareAddress(page.url) === bareAddress(site.url),
      )
    : undefined;
  const searchRow = searchRowOf(whole);
  const first: OmniRow = site
    ? {
        detail: known?.title,
        fill: whole,
        icon: (
          <TypedAddressMark
            address={site}
            className="size-4"
            isKnown={isKnownSite(site.url, offered)}
          />
        ),
        id: "site",
        name: typedAddressLabel(site.shown),
        openWith: withKeys(known?.url ?? site.url),
        run: () => {
          // A page the window knows opens at the address it was at, the
          // one the field finished the words as.
          if (!known && site.httpsByDefault) {
            noteHttpsByDefault(site.url);
          }
          open.openSite(known?.url ?? site.url);
        },
      }
    : searchRow;
  // Earlier searches the words start, read from their results pages, which
  // list here as those searches rather than as pages.
  const searchedRows = wantsSuggestions
    ? shownWith(pastSearches(whole, offered), PER_KIND_SHOWN, ({ searched }) =>
        isLearned(`searched:${searched}`),
      ).map(
        ({ at, searched }): OmniRow => ({
          ending: visitTime(at),
          fill: searched,
          icon: <ClockCounterClockwiseIcon className="size-4" />,
          id: `searched:${searched}`,
          name: searched,
          openWith: withKeys(webSearchUrl(searched)),
          run: () => {
            open.openSite(webSearchUrl(searched));
          },
        }),
      )
    : [];
  const searchedNames = new Set(
    searchedRows.map((row) => row.name.toLowerCase()),
  );
  const foundRows = pageRows({
    keep: learned?.startsWith("page:")
      ? learned.slice("page:".length)
      : undefined,
    leaveOut: site && (known?.url ?? site.url),
    pages: offered.filter((page) => searchedWordsOf(page.url) === undefined),
    words,
  }).map((row): OmniRow => {
    const { name, nameRanges, where, whereRanges } = pageRowText(row);
    const visitHere = () => {
      open.openSite(row.page.url);
    };
    const openTab = openTabOf(row.page.url);
    const isVisited = row.page.at !== undefined;
    return {
      // A page open in another tab keeps its row's end for Switch to tab.
      ...(isVisited && !openTab && !isBookmarked(row.page.url)
        ? {
            remove: () => {
              removeFromHistory(row.page.url);
            },
          }
        : {}),
      detail: openTab ? openTab.group : where,
      detailRanges: openTab ? null : (whereRanges ?? null),
      ending: visitTime(row.page.at),
      fill: row.page.url,
      icon: <PageFavicon favicon={row.page.favicon} url={row.page.url} />,
      id: `page:${row.page.url}`,
      name,
      nameRanges,
      openWith: withKeys(row.page.url),
      run: visitHere,
      ...(openTab
        ? {
            switchTo: () => {
              if (!open.showTab?.(openTab.id)) {
                visitHere();
              }
            },
          }
        : {}),
    };
  });
  // A site the app directory or the engine names as a place to go, listed
  // under the first row and never written into the field: it is somewhere
  // the person may not have been. The directory's comes first, and one a row
  // above already opens is left out.
  const listedSites = new Set(
    [known?.url ?? site?.url, ...foundRows.map((row) => row.fill)]
      .filter((url) => url !== undefined)
      .map((url) => siteOf(url)),
  );
  const inDirectory = site ? undefined : directoryApp(words, directory ?? []);
  const directoryRows =
    inDirectory && !listedSites.has(withoutWww(inDirectory.domain))
      ? [
          {
            detail: inDirectory.name,
            fill: `https://${inDirectory.domain}/`,
            icon: (
              <AppIcon
                icon={inDirectory.icon}
                name={inDirectory.name}
                // The icon service is asked only for a site already visited.
                site={
                  visitedHosts.has(iconHostOf(`https://${inDirectory.domain}`))
                    ? `https://${inDirectory.domain}`
                    : undefined
                }
                size="sm"
              />
            ),
            id: `directory:${inDirectory.slug}`,
            name: withoutWww(inDirectory.domain),
            openWith: withKeys(`https://${inDirectory.domain}/`),
            run: () => {
              open.openSite(`https://${inDirectory.domain}/`);
            },
          } satisfies OmniRow,
        ]
      : [];
  if (inDirectory) {
    listedSites.add(withoutWww(inDirectory.domain));
  }
  const engineSiteRows = wantsSuggestions
    ? (suggestions.data?.sites ?? [])
        .filter((suggested) => !listedSites.has(siteOf(suggested.url)))
        .slice(0, 1)
        .map(
          (suggested): OmniRow => ({
            detail: shownAddress(suggested.url),
            fill: suggested.url,
            icon: siteIcon(suggested.url),
            id: `engine-site:${suggested.url}`,
            name: suggested.title || shownAddress(suggested.url),
            openWith: withKeys(suggested.url),
            run: () => {
              open.openSite(suggested.url);
            },
          }),
        )
    : [];
  const suggestionRows = wantsSuggestions
    ? shownWith(
        (suggestions.data?.searches ?? []).filter(
          (suggestion) =>
            suggestion.toLowerCase() !== whole.toLowerCase() &&
            !searchedNames.has(suggestion.toLowerCase()),
        ),
        PER_KIND_SHOWN,
        (suggestion) => isLearned(`suggestion:${suggestion}`),
      ).map((suggestion): OmniRow => {
        // What the engine suggests is a search unless it is plainly an
        // address.
        const suggested = typedAddress(suggestion);
        const suggestedSite =
          suggested?.kind === "page" && !suggested.doubt
            ? suggested
            : undefined;
        return {
          fill: suggestion,
          icon: suggestedSite ? (
            siteIcon(suggestedSite.url)
          ) : (
            <MagnifyingGlassIcon className="size-4" />
          ),
          id: `suggestion:${suggestion}`,
          name: suggestion,
          openWith: withKeys(suggestedSite?.url ?? webSearchUrl(suggestion)),
          run: () => {
            open.openSite(suggestedSite?.url ?? webSearchUrl(suggestion));
          },
        };
      })
    : [];
  // The app's own places the words name, under the web's rows.
  const appRows = appPlaceRows(words, {
    chatTitles: shell?.chatTitles,
    isBookmarked,
    isChatOpen: open.isChatOpen,
    isLearned,
    lastTalkedOf,
    openAddress,
    openAddressWith,
    endingOfChat,
    projectOfChat,
    showChat: open.showChat,
  });
  // The web first, as a browser lists it: what Enter does and a site to go
  // to, then bookmarks, pages visited, searches made and the engine's
  // searches, and the app's own places last, so a full list leaves those out.
  const rows = [
    first,
    ...directoryRows,
    ...engineSiteRows,
    // A name whose ending no site has.
    ...(site?.doubt === "host" ? [searchRow] : []),
    ...markRows,
    ...foundRows,
    ...searchedRows,
    ...suggestionRows,
    ...appRows,
  ];
  // What was picked for these letters before lists right under the first
  // row, wherever it was and however full the list, and never takes Enter.
  const learnedAt = rows.findIndex((row) => row.id === learned);
  if (learnedAt > 1) {
    rows.splice(1, 0, ...rows.splice(learnedAt, 1));
  }
  return { completion, rows: rows.slice(0, ROWS_SHOWN) };
}

/**
 * The app's own places whose names start with the words, or a word of them
 * does: a built-in page (Files and each part of Settings among them), and a
 * chat by its title, the newest talked in first, each but those kept as
 * bookmarks, which have rows of their own. Two letters at least, so a single letter typed on the way to a
 * site's address offers none. A chat open in a tab goes to that tab, as
 * its row in ⌘K does, whatever key is held.
 */
function appPlaceRows(
  words: string,
  {
    chatTitles,
    endingOfChat,
    isBookmarked,
    isChatOpen,
    isLearned,
    lastTalkedOf,
    openAddress,
    openAddressWith,
    projectOfChat,
    showChat,
  }: {
    chatTitles: ReadonlyMap<ChatId, string> | undefined;
    /** What a chat's row ends with: the day it was last talked in. */
    endingOfChat: (id: string) => ReactNode;
    isBookmarked: (address: string) => boolean;
    isChatOpen: (chat: ChatId) => boolean;
    openAddressWith: (address: string, ask: OpenAsk) => void;
    showChat: (chat: ChatId) => boolean;
    /** Whether a row is the one picked for these words before, listed past the limits. */
    isLearned: (id: string) => boolean;
    /** When a chat was last talked in, which orders the chats. */
    lastTalkedOf: (id: string) => string | number | undefined;
    openAddress: (address: string) => void;
    /** The name of the project a chat is filed under, which its row says. */
    projectOfChat: (id: string) => string | undefined;
  },
): OmniRow[] {
  const lower = words.toLowerCase();
  if (lower.length < 2) {
    return [];
  }
  const named = (name: string) => {
    const lowered = name.toLowerCase();
    return (
      lowered.startsWith(lower) ||
      lowered.split(/[\s\-_./]+/).some((word) => word.startsWith(lower))
    );
  };
  const place = (
    id: string,
    name: string,
    address: string,
    icon: ReactNode,
    detail?: string,
    ending?: ReactNode,
  ): OmniRow => ({
    detail,
    ending,
    icon,
    id: `place:${id}`,
    name,
    run: () => {
      openAddress(address);
    },
  });
  // A part of Settings by its own name, or by Settings' and then its own.
  const pageNamed = (page: BuiltInPage) => {
    if (page.part === undefined) {
      return named(page.title);
    }
    const part = SETTINGS_SECTIONS[page.part];
    return (
      named(part) ||
      (lower.startsWith("settings ") &&
        `settings ${part.toLowerCase()}`.startsWith(lower))
    );
  };
  const builtInRows = builtInPages()
    .filter((page) => pageNamed(page) && !isBookmarked(page.address))
    .map((page) =>
      place(
        page.part === undefined ? page.name : `${page.name}/${page.part}`,
        page.title,
        page.address,
        <AppMark app={page.name} className="size-4" />,
      ),
    );
  const lastTalked = (id: string) => {
    const at = lastTalkedOf(id);
    return at === undefined ? 0 : new Date(at).getTime();
  };
  const chatRows = [...(chatTitles ?? [])]
    .filter(([id, title]) => named(title) && !isBookmarked(chatAddressOf(id)))
    .toSorted(([a], [b]) => lastTalked(b) - lastTalked(a))
    .map(
      ([id, title]): OmniRow => ({
        ...place(
          id,
          title,
          chatAddressOf(id),
          <AppMark app="chat" className="size-4" />,
          projectOfChat(id),
          endingOfChat(id),
        ),
        ...(isChatOpen(id)
          ? {}
          : {
              openWith: (ask: OpenAsk) => {
                openAddressWith(chatAddressOf(id), ask);
              },
            }),
        run: () => {
          if (!showChat(id)) {
            openAddress(chatAddressOf(id));
          }
        },
      }),
    );
  return [
    ...shownWith(
      unique(builtInRows, (row) => row.id),
      PER_KIND_SHOWN,
      (row) => isLearned(row.id),
    ),
    ...shownWith(chatRows, CHATS_SHOWN, (row) => isLearned(row.id)),
  ];
}

/**
 * The first `limit` of a kind's rows, and after them the one picked for the
 * words before when the limit would leave it out.
 */
function shownWith<T>(
  items: readonly T[],
  limit: number,
  isLearned: (item: T) => boolean,
): T[] {
  const kept = items.slice(limit).find(isLearned);
  return [...items.slice(0, limit), ...(kept === undefined ? [] : [kept])];
}

/**
 * The bookmarks of the app's own places, files and folders whose names have
 * every word typed. A page's is found among the pages (`pageRows`).
 */
function matchBookmarks(
  words: string,
  bookmarks: readonly Bookmark[],
): Bookmark[] {
  const terms = words.toLowerCase().split(/\s+/);
  return inOrder(bookmarks).filter((bookmark) => {
    const title = bookmark.title.toLowerCase();
    return (
      targetOfAddress(bookmark.url)?.kind !== "page" &&
      terms.every((term) => title.includes(term))
    );
  });
}

/** How long ago a page was last visited, at the end of its row. */
function visitTime(at: number | undefined) {
  return at === undefined ? undefined : (
    <RelativeTime
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
      date={new Date(at)}
      tooltip={false}
    />
  );
}

/**
 * A place kept as a bookmark as a row, worn as the bar wears it: its mark
 * and its name, after it the folder a file or a folder is in.
 */
function bookmarkRow(
  bookmark: Bookmark,
  { openAddress }: { openAddress: (address: string) => void },
): OmniRow {
  const target = targetOfAddress(bookmark.url);
  return {
    detail: whereOfAddress(bookmark.url),
    icon: <AddressMark address={bookmark.url} className="size-4" />,
    id: `bookmark:${bookmark.id}`,
    // A path is looked for first, and the words stay if nothing is there.
    ...(target?.kind === "path" ? { leavesItself: true } : {}),
    name: bookmarkName(bookmark),
    run: () => {
      openAddress(bookmark.url);
    },
  };
}

/** The row that opens a path; a file it names by an extension takes that file's icon. */
function pathRow(name: string, run: () => void, fileName?: string) {
  return {
    icon:
      fileName === undefined ? (
        <FileSystemFolderGlyph className="h-3 w-auto" />
      ) : (
        <FileTypeIcon className="size-4" fileName={fileName} />
      ),
    id: "path",
    leavesItself: true,
    name,
    run,
  } satisfies OmniRow;
}

/**
 * The rows under a path that led nowhere: the closest folder above it that
 * opens, and the words as a search, in case they were meant for the web.
 */
function missedRows(
  missed: MissedPath,
  typed: string,
  open: { openFolder: (host: string) => void; openSite: (url: string) => void },
): { completion: string; rows: OmniRow[] } {
  const nearest = missed.kind === "missing" ? missed.nearest : undefined;
  return {
    completion: "",
    rows: [
      ...(nearest === undefined
        ? []
        : [
            {
              detail: "Closest folder",
              icon: <FileSystemFolderGlyph className="h-3 w-auto" />,
              id: "nearest",
              name: displayHostPath(nearest, window.api.homeDir),
              run: () => {
                open.openFolder(nearest);
              },
            } satisfies OmniRow,
          ]),
      {
        icon: <MagnifyingGlassIcon className="size-4" />,
        id: "search",
        name: webSearchLabel(typed),
        run: () => {
          open.openSite(webSearchUrl(typed));
        },
      },
    ],
  };
}
