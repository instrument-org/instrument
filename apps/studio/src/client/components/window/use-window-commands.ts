import { type GettingStartedGroups } from "@/shared/getting-started";
import { type ChatId } from "@instrument-org/workspace/client";
import {
  commandMenuAllTabsAtom,
  commandMenuOpenAtom,
  commandMenuTabActionsAtom,
  openCommandMenuOnAllTabs,
  toggleCommandMenu,
} from "@/client/atoms/command-menu";
import { openSettings } from "@/client/atoms/settings-modal";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { openClearBrowsingData } from "@/client/atoms/clear-browsing-data-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { requestCapture } from "@/client/components/captures/capture-store";
import { openShortcutGuide } from "@/client/atoms/shortcut-guide-modal";
import { helpMenuReport } from "@/client/lib/problem-reports";
import {
  closeHoldsForLink,
  isWindowHeld,
  modalBackStackAtom,
  windowHoldsAtom,
} from "@/client/atoms/tab-navigation-block";
import { appZoomAfter, zoomAtom } from "@/client/atoms/zoom";
import { requestBookmarkTab } from "@/client/components/window/bookmark-star";
import { requestBookmarkAllTabs } from "./bookmark-all-tabs";
import { openExtensionPopup } from "./browser-extension-buttons";
import {
  holdPageKey,
  holdGroupChord,
  interruptHeldHints,
} from "@/client/components/window/held-chord-hints";
import { SCREEN_ROUTES } from "@/shared/window/window-href";
import {
  findAgainForKeyboard,
  openFindForKeyboard,
} from "@/client/lib/find-targets";
import { stepForKeyboard, stepSurfaceAt } from "@/client/lib/history-surfaces";
import {
  commandsAnswered,
  commandTarget,
  onAnswersChange,
  sideUnder,
} from "@/client/lib/keyboard-place";
import { stepPage } from "@/client/lib/browser-pool";
import { pageOfGuest } from "@/client/lib/page-keyboard";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { toast } from "@/client/lib/toast";
import { PRESS_AGAIN_MS, WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { runPageChord } from "@/client/lib/page-chords";
import { runMenuAction } from "./menu-action-runs";
import { isBackspaceBackPress } from "@/client/components/extend/file-system-keys";
import { commandKeyHeld, currentOs, isLinux } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type GroupTabLanding, type TabsModel } from "@/shared/tabs";
import { safe } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import { MENU_BAR_FIRST, menuBarOpenAtom } from "@/client/atoms/menu-bar";
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

/** How long the window waits before listening again to a stream that dropped. */
const RECONNECT_DELAY_MS = 1000;

/** A command a chord or a menu item sends this window, by its name. */
export type ChordCommand = Extract<
  RPCOutput["window"]["events"]["command"] extends AsyncIterable<infer C>
    ? C
    : never,
  string
>;

/** The window's own handling of a chord's command, while it listens for them. */
let commandRunner: ((command: ChordCommand) => void) | undefined;

/** The window's own handling of a swipe, while it listens for commands. */
let swipeRunner: ((swipe: Swipe) => void) | undefined;

/** A swipe through history, with the pointer at `at` in the window's CSS px. */
type Swipe = {
  at: { x: number; y: number };
  direction: "back" | "forward";
};

/** Steps what is under the pointer, for a swipe the window followed itself. */
export function runSwipe(swipe: Swipe) {
  swipeRunner?.(swipe);
}

/**
 * The group Close Tab's chord, held down, may go on closing tabs in: set by a
 * press that closed a tab there, cleared by one that closed anything else (a
 * dialog, a grown draft, the group itself).
 */
let closesHeldIn: string | undefined;

/**
 * Runs a command as its chord would in this window, for the command menu,
 * which has already put itself away: what a dialog holding the window keeps
 * from a chord is not kept from a pick there.
 */
export function runWindowCommand(command: ChordCommand) {
  commandRunner?.(command);
}

/**
 * The chords that still run while a dialog is open: they change what the
 * window shows around the dialog, never which tab is up, so they cannot move
 * the user out from under it. Every other chord waits for the dialog to close.
 */
const MODAL_SAFE_COMMANDS = new Set([
  "clearBrowsingData",
  "findInPage",
  "findNext",
  "findPrevious",
  "hardReload",
  "openSettings",
  "openShortcutGuide",
  "reloadPage",
  "takeCapture",
  "toggleSidebar",
  "zoomIn",
  "zoomOut",
  "zoomReset",
]);

/**
 * What the main process asks of the window: back and forward from a trackpad
 * swipe, a thumb button or the History menu, the tab chords (close, new,
 * reopen, next and previous, one by number), the caret into the field, a
 * screen a link from outside the app named, a file it named that is not
 * there, and a file handed to the app.
 * On a Mac and on Windows the thumb buttons reach the page as mouse events
 * and never as the window's app-command, so they are answered here; on
 * Linux they arrive through the main process. Chromium
 * walks the renderer's own history on the same mouseup unless the page
 * consumes it, and that history is not the tab's: left alone, back moved the
 * tab one step and the renderer one step, and the second undid the first.
 * Back and forward from the main process go to the page holding the keyboard
 * first, which steps the way a thumb press over it does, then to the view
 * with a history of its own the keyboard is in (a chat's pane), and then to
 * the window. A thumb press goes where it is pressed: a view's own steps
 * over that view, the window's over the window's own chrome. A swipe goes
 * where the pointer is in the same way, and as a press does, gives the side
 * of a split it is over the keyboard.
 */
export function useWindowCommands(
  handlers: {
    /** The tab's own history, behind whatever the tab up walks first (a site's page): the only history a thumb or a menu reaches. */
    back: () => void;
    /**
     * Closes the tab up, and says the group a held key may go on closing tabs
     * in. Given that group (`heldIn`), it closes the next tab there, never
     * the group's last, and nothing once another group is up.
     */
    closeTab: (heldIn?: string) => string | undefined;
    forward: () => void;
    /** The keyboard to one side of the tab group on screen, where it has that side. */
    focusSide: (side: 0 | 1) => void;
    /** A draft of a new chat, at the corner. */
    newChat: () => void;
    /** A draft of a new chat with the words a link from outside brought, under the project it named. */
    newChatFromLink: (words: string, projectId?: string) => void;
    /** A link in a guide in a tab here was followed: open its address beside the guide. */
    guideOpen: (tabId: string, url: string) => void;
    /** A guide in a tab here asked for a step (`useGuideCommands`). */
    guideStart: (ask: {
      chat?: ChatId;
      draft?: string;
      isAgain: boolean;
      requestId: string;
      tabId: string;
      waitingElsewhere: string[];
      words: string;
    }) => void;
    /** A guide was started over: take its requests out of the boxes of these drafts. */
    guideTakeOut: (drafts: string[]) => void;
    newTab: () => void;
    /** How many files a link from outside named past the most one link opens: said. */
    notOpened: (count: number) => void;
    /** A hosted page a link from outside named that could not be opened: said, by its host. */
    pageNotOpened: (host: string, why: "noAnswer" | "notKept") => void;
    /** A link from outside that is not one this build knows: said, in fixed words. `unknownNoun`: it is in the app's scheme and leads with a noun this build has no reading of. `shape`: the link without its words, for a report. */
    linkNotOpened: (unknownNoun: boolean, shape: string) => void;
    /** A check for updates a link asked for, run as the person's own; `version` is the release the link names. */
    checkForUpdates: (version?: string) => void;
    /** A file handed to the app from outside it: a double click, Open With, or a launch naming it; or a link naming it, with the place in its page the link named. */
    openFile: (hostPath: string, place?: string) => void;
    /** A screen by its route, from outside the app, so in no tab yet. */
    openScreen: (href: string) => void;
    /** What a link opened, where such links are listed: all that the one group for links then shows. */
    openOutsideLink: (ask: LinksAsk) => void;
    /** Puts up what a link or files from outside the app asked for (`put`), bringing it in as such. */
    fromOutside: (put: () => void) => void;
    /** Files, folders and pages from outside the app, as one new tab group of a tab each, the first up, with any a link put on a side there, or into the group with the name a link gave. */
    openGroup: (ask: GroupAsk) => void;
    /** The tab up to a window of its own. */
    moveTabToNewWindow: () => void;
    /** A new tab on the other side of the group on screen, made where it has one side. */
    newTabInSplit: () => void;
    /** The side with the keyboard of the group on screen closed whole, where the group has two. */
    closeSplit: () => void;
    /** The tab group on screen closed, as its row's Close Tab Group does. */
    closeGroup: () => void;
    /** A tab group's tab another window let go over this one, into a group here by where it landed. */
    receiveGroupTab: (key: string, landing: GroupTabLanding) => void;
    reopenTab: () => void;
    /** A tab, side or group on this window's closed list, by its entry, reopened; for an agent (`byAgent`), with what is in front left as it is. */
    reopenClosed: (entry: string, options?: ReopenAsked) => void;
    /** The caret into the window's field, wherever it was. */
    search: () => void;
    /** The inbox's search, over every chat, brought up with the caret in it. */
    searchChats: () => void;
    /** Activity, in the tab showing it or one of its own. */
    showActivity: () => void;
    /** The Bookmarks page, in the tab showing it or one of its own. */
    showBookmarks: () => void;
    /** The next or previous chat of the inbox, as listed. */
    selectChat: (direction: -1 | 1) => void;
    /** A sidebar row by its place, 1 to 9. */
    selectGroup: (index: number) => void;
    /** Brings up the tab here showing what another window asked for; false where none does. */
    showTab: (href: string) => boolean;
    /** A chat a phone started here, or the group it was given with no window open, into a tab group behind the one up. */
    listChat: (chat: ChatId, group?: string) => void;
    /** Getting started's groups into its project's well (`listGettingStarted` in `tab-groups.ts`). */
    listGettingStarted: (groups: GettingStartedGroups) => void;
    selectRelative: (direction: -1 | 1) => void;
    selectTab: (index: number) => void;
    /** The inbox column put away or brought back. */
    toggleSidebar: () => void;
    /** The side panel of the group up opened or closed. */
    toggleSidePanel: () => void;
  },
  {
    isReady,
  }: {
    /** Whether the window can show what was asked of it while it was opening. */
    isReady: boolean;
  },
) {
  // The stream is opened once, and never again as the tab up changes, or what
  // arrives while it opens again would be lost; what a chord means is read at the moment it
  // fires, off whatever tab is up then.
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  const queryClient = useQueryClient();
  useEffect(() => {
    const isThumb = (event: MouseEvent) =>
      event.button === 3 || event.button === 4;
    // Consumed at every stage, on the way down, so neither Chromium's own
    // navigation nor a click handler under the pointer sees the press.
    const swallow = (event: MouseEvent) => {
      if (isThumb(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (!isThumb(event)) {
        return;
      }
      swallow(event);
      const direction = event.button === 3 ? "back" : "forward";
      // A press over a view with a history of its own steps that view, as
      // one over a page steps the page.
      const over = event.target instanceof Element ? event.target : null;
      if (heldByModal(direction, over) || stepSurfaceAt(over, direction)) {
        return;
      }
      if (event.button === 3) {
        latest.current.back();
      } else {
        latest.current.forward();
      }
    };
    // The chords for the field and the command menu, taken before anything on
    // the page reads them: the native menu is only offered the keys web
    // content left alone, and the composer's editor takes these for itself.
    // The menu items stay for the case this cannot see, a focused page guest,
    // whose keys never reach here.
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        commandKeyHeld(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "l" &&
        // Under a hold (a dialog, setup) the field is behind it; the key is
        // left to what is on top, which may have a search of its own.
        !isWindowHeld()
      ) {
        event.preventDefault();
        latest.current.search();
      }
      if (
        commandKeyHeld(event) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        openOrCloseCommandMenu();
      }
      if (
        commandKeyHeld(event) &&
        !event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "a"
      ) {
        event.preventDefault();
        openOrCloseAllTabs();
      }
    };
    // Backspace at the rows goes back a folder where the file manager's does,
    // after the rows have had it: one that was taking back a typed name is theirs.
    const onBackspace = (event: KeyboardEvent) => {
      if (
        isBackspaceBackPress(event, currentOs()) &&
        !event.defaultPrevented &&
        event.target instanceof Element &&
        event.target.closest("[data-file-system-listing]") &&
        !isWindowHeld()
      ) {
        event.preventDefault();
        latest.current.back();
      }
    };
    window.addEventListener("keydown", onBackspace);
    window.addEventListener("keydown", onKeyDown, { capture: true });
    if (!isLinux()) {
      window.addEventListener("mousedown", swallow, { capture: true });
      window.addEventListener("mouseup", onMouseUp, { capture: true });
      window.addEventListener("auxclick", swallow, { capture: true });
    }
    // A chord's command, from the menu bar or from the command menu (`runWindowCommand`).
    const runCommand = (command: ChordCommand) => {
      switch (command) {
        case "commandMenu": {
          openOrCloseCommandMenu();
          break;
        }
        case "allTabs": {
          openOrCloseAllTabs();
          break;
        }
        case "moveTabToNewWindow": {
          latest.current.moveTabToNewWindow();
          break;
        }
        case "toggleBookmarksBar": {
          // The main process answers this one itself.
          break;
        }
        case "back": {
          if (!runPageChord("back") && !stepForKeyboard("back")) {
            latest.current.back();
          }
          break;
        }
        case "bookmarkTab": {
          // The star of the tab the keyboard is in; nothing where no
          // address is shown.
          requestBookmarkTab();
          break;
        }
        case "bookmarkAllTabs": {
          requestBookmarkAllTabs();
          break;
        }
        case "showBookmarks": {
          latest.current.showBookmarks();
          break;
        }
        case "newTabInSplit": {
          latest.current.newTabInSplit();
          break;
        }
        case "closeSplit": {
          latest.current.closeSplit();
          break;
        }
        case "closeGroup": {
          latest.current.closeGroup();
          break;
        }
        case "closeTab": {
          closesHeldIn = latest.current.closeTab();
          break;
        }
        case "chooseModel": {
          // The model picker of the composer on the side with the keyboard.
          commandTarget("chooseModel")?.chooseModel?.();
          break;
        }
        case "dictate": {
          // Dictation in the composer on the side with the keyboard.
          commandTarget("dictate")?.dictate?.();
          break;
        }
        case "fileInfo": {
          // The file or folder selected in the tab up; nothing elsewhere.
          commandTarget("fileInfo")?.fileInfo?.();
          break;
        }
        case "findInPage": {
          // The search of the surface the keyboard is in; with none on
          // screen there is nothing to search.
          openFindForKeyboard();
          break;
        }
        case "findNext":
        case "findPrevious": {
          findAgainForKeyboard(command === "findNext");
          break;
        }
        case "forward": {
          if (!runPageChord("forward") && !stepForKeyboard("forward")) {
            latest.current.forward();
          }
          break;
        }
        case "focusLeftSide":
        case "focusRightSide": {
          latest.current.focusSide(command === "focusLeftSide" ? 0 : 1);
          break;
        }
        case "newChat": {
          latest.current.newChat();
          break;
        }
        case "newTab": {
          latest.current.newTab();
          break;
        }
        case "nextChat": {
          latest.current.selectChat(1);
          break;
        }
        case "nextTab": {
          latest.current.selectRelative(1);
          break;
        }
        case "openSettings": {
          openSettings();
          break;
        }
        case "clearBrowsingData": {
          openClearBrowsingData();
          break;
        }
        case "openShortcutGuide": {
          openShortcutGuide();
          break;
        }
        case "reportProblem": {
          openReportDialog(helpMenuReport());
          break;
        }
        case "previousChat": {
          latest.current.selectChat(-1);
          break;
        }
        case "previousTab": {
          latest.current.selectRelative(-1);
          break;
        }
        case "printPage": {
          // The page up on the side with the keyboard; else, with no tab
          // group on screen, the page holding the keyboard or on screen.
          const print = commandTarget("printPage")?.printPage;
          if (print) {
            print();
          } else {
            runPageChord("printPage");
          }
          break;
        }
        case "reloadPage": {
          // The page, chat or built-in page up on the side with the
          // keyboard; else, with no tab group on screen, the page holding
          // the keyboard or on screen.
          const reload = commandTarget("reloadPage")?.reloadPage;
          if (reload) {
            reload();
          } else {
            runPageChord("reloadPage");
          }
          break;
        }
        case "hardReload": {
          commandTarget("savePage")?.hardReload?.();
          break;
        }
        case "savePage": {
          commandTarget("savePage")?.savePage?.();
          break;
        }
        case "sharePage": {
          commandTarget("savePage")?.sharePage?.();
          break;
        }
        case "archiveChat": {
          // The chat in front, which the menu's row archives too.
          runMenuAction("archive-chat");
          break;
        }
        case "markUnread": {
          // The chat in front, which the menu's row marks too.
          runMenuAction("mark-unread");
          break;
        }
        case "viewSource": {
          commandTarget("savePage")?.viewSource?.();
          break;
        }
        case "reopenTab": {
          latest.current.reopenTab();
          break;
        }
        case "search": {
          latest.current.search();
          break;
        }
        case "searchChats": {
          latest.current.searchChats();
          break;
        }
        // A tab of the group up, as the developer band's button opens them.
        case "openDebugPages": {
          openBuiltInPage(SCREEN_ROUTES.debug);
          break;
        }
        case "takeCapture": {
          requestCapture();
          break;
        }
        case "showActivity": {
          latest.current.showActivity();
          break;
        }
        case "toggleSidebar": {
          latest.current.toggleSidebar();
          break;
        }
        case "toggleSidePanel": {
          latest.current.toggleSidePanel();
          break;
        }
        case "zoomIn":
        case "zoomOut":
        case "zoomReset": {
          // The page, picture or document up on the side with the
          // keyboard; else, with no tab group on screen, the page holding
          // the keyboard; else the app's own zoom. A chat, Markdown or a
          // list zooms the app, in a split too.
          const zoom = commandTarget("zoom")?.zoom;
          if (zoom) {
            zoom(command);
          } else if (!runPageChord(command)) {
            getDefaultStore().set(zoomAtom, (z) => appZoomAfter(command, z));
          }
          break;
        }
      }
    };
    const swipe = ({ at, direction }: Swipe) => {
      const over = document.elementFromPoint(at.x, at.y);
      if (heldByModal(direction, over)) {
        return;
      }
      const page = over && pageOfGuest(over);
      const side = over && sideUnder(over, page);
      if (side && !side.hasAttribute("data-keyboard")) {
        // Rendered before the step, which reads the side with the keyboard.
        flushSync(() => {
          latest.current.focusSide(side.dataset.groupSide === "0" ? 0 : 1);
        });
      }
      if (page) {
        stepPage(page, direction);
      } else if (!stepSurfaceAt(over, direction)) {
        runCommand(direction);
      }
    };
    commandRunner = runCommand;
    swipeRunner = swipe;
    const controller = new AbortController();
    const listen = async () => {
      try {
        const commands = await rpcClient.window.events.command.call(undefined, {
          signal: controller.signal,
        });
        for await (const command of commands) {
          if (typeof command === "object" && command.type === "pageKey") {
            holdPageKey(command.key);
            continue;
          }
          if (
            typeof command === "object" &&
            command.type === "commandMenuHint"
          ) {
            interruptHeldHints();
            showCommandMenuHint(command.isShown);
            continue;
          }
          // A chord the main process answered is a key the window never
          // saw, which puts a held modifier's numbers away all the same,
          // save a group chord's under the group numbers.
          if (typeof command === "object" && command.type === "selectGroup") {
            holdGroupChord();
          } else {
            interruptHeldHints();
          }
          if (typeof command === "object") {
            if (
              command.type === "selectTab" ||
              command.type === "selectGroup"
            ) {
              // A tab or group by its place is a tab chord too, held under a dialog.
              if (!isWindowHeld()) {
                if (command.type === "selectTab") {
                  latest.current.selectTab(command.index);
                } else {
                  latest.current.selectGroup(command.index);
                }
              }
            } else if (command.type === "swipe") {
              swipe(command);
            } else if (command.type === "closeTabHeld") {
              if (!isWindowHeld() && closesHeldIn !== undefined) {
                closesHeldIn = latest.current.closeTab(closesHeldIn);
              }
            } else if (command.type === "menuAction") {
              // As a pick in the command menu, which no dialog is open over.
              if (!isWindowHeld()) {
                runMenuAction(command.id);
              }
            } else if (command.type === "openMenuBar") {
              const store = getDefaultStore();
              store.set(
                menuBarOpenAtom,
                command.toggle && store.get(menuBarOpenAtom) !== ""
                  ? ""
                  : command.menu === undefined
                    ? MENU_BAR_FIRST
                    : String(command.menu),
              );
            } else if (command.type === "openExtensionPopup") {
              openExtensionPopup(command.extensionId);
            } else if (command.type === "receiveGroupTab") {
              latest.current.receiveGroupTab(command.key, command.landing);
            } else if (command.type === "listChat") {
              latest.current.listChat(command.chat, command.group);
              // Main keeps the chat until it hears this.
              void safe(
                rpcClient.window.phoneChatListed.call({ chat: command.chat }),
              );
            } else if (command.type === "listGettingStarted") {
              // The projects are read again first: Make again can bring back
              // a deleted project, and a new chat's box that mounts while
              // the window still lists it as deleted takes it off its draft.
              void (async () => {
                await safe(
                  queryClient.fetchQuery({
                    ...rpcClient.workspace.projects.list.queryOptions(),
                    staleTime: 0,
                  }),
                );
                latest.current.listGettingStarted(command);
                // Main keeps the ask until it hears this.
                void safe(
                  rpcClient.window.gettingStartedListed.call({
                    id: command.id,
                  }),
                );
              })();
            } else if (command.type === "showTab") {
              // Said back either way: main brings this window forward only
              // on a yes, and the asking window opens it itself on a no.
              void safe(
                rpcClient.window.tabShown.call({
                  requestId: command.requestId,
                  shown: latest.current.showTab(command.href),
                }),
              );
            } else if (command.type === "guideStart") {
              latest.current.guideStart(command);
            } else if (command.type === "guideOpen") {
              latest.current.guideOpen(command.tabId, command.url);
            } else if (command.type === "guideTakeOut") {
              latest.current.guideTakeOut(command.drafts);
            } else {
              answer(latest.current, command);
            }
            continue;
          }
          if (command === "commandMenu") {
            openOrCloseCommandMenu();
            continue;
          }
          if (command === "allTabs") {
            openOrCloseAllTabs();
            continue;
          }
          if (command === "moveTabToNewWindow") {
            latest.current.moveTabToNewWindow();
            continue;
          }
          if (
            (command === "back" || command === "forward") &&
            heldByModal(command)
          ) {
            continue;
          }
          const holds = getDefaultStore().get(windowHoldsAtom);
          if (!MODAL_SAFE_COMMANDS.has(command) && holds.length > 0) {
            if (command === "closeTab") {
              closesHeldIn = undefined;
            }
            // The tab chords stay the window's: Cmd+W closes the innermost
            // hold (a grown draft or chat shrinks), and Cmd+T puts every hold
            // away and opens the window's new tab, as it would with none up.
            // A hold that cannot be left (a delete under way) keeps both. A
            // hold answering a chord of its own runs that instead.
            const holdAnswer = holds
              .at(-1)
              ?.answers?.find((each) => each.chord === command);
            if (holdAnswer) {
              holdAnswer.run();
            } else if (command === "closeTab") {
              holds.at(-1)?.close?.();
            } else if (
              command === "newTab" &&
              holds.every((hold) => hold.close)
            ) {
              let dismissed = true;
              for (const hold of holds.toReversed()) {
                if (hold.close?.() === false) {
                  dismissed = false;
                  break;
                }
              }
              if (dismissed) {
                latest.current.newTab();
              }
            }
            continue;
          }
          runCommand(command);
        }
      } catch {
        // Ended below: a window closing and a dropped transport look alike.
      }
      // The stream ends for good only when the window goes, which aborts it.
      // Anything else (a hot reload, a transport reset) is listened to again
      // after a pause, so the chords never stay unwired.
      if (!controller.signal.aborted) {
        setTimeout(() => {
          if (!controller.signal.aborted) {
            void listen();
          }
        }, RECONNECT_DELAY_MS);
      }
    };
    void listen();
    return () => {
      controller.abort();
      if (commandRunner === runCommand) {
        commandRunner = undefined;
      }
      if (swipeRunner === swipe) {
        swipeRunner = undefined;
      }
      window.removeEventListener("keydown", onBackspace);
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("mousedown", swallow, { capture: true });
      window.removeEventListener("mouseup", onMouseUp, { capture: true });
      window.removeEventListener("auxclick", swallow, { capture: true });
    };
  }, [queryClient]);
  // The menu bar grays Find, Print, Info and the rest where nothing on the
  // side with the keyboard acts on them: said whenever that may have
  // changed (a tab or side coming up, a surface mounting), never per key.
  useEffect(() => {
    let said = "";
    return onAnswersChange(() => {
      const answered = commandsAnswered();
      const now = answered.join(",");
      if (now !== said) {
        said = now;
        void safe(rpcClient.window.noteCommandsAnswered.call({ answered }));
      }
    });
  }, []);
  // What links and files from outside asked for while this window was
  // opening: the command stream could not carry them to a renderer not yet
  // listening, so they are asked for once the window can show them.
  useEffect(() => {
    if (!isReady) {
      return;
    }
    void (async () => {
      const [, asks] = await safe(rpcClient.window.takePending.call());
      for (const ask of asks ?? []) {
        answer(latest.current, ask);
      }
    })();
  }, [isReady]);
}

/**
 * The command menu's chord: closes the menu when it is up, and opens it only
 * when no other dialog is, since the menu is a dialog of its own and two
 * would stack. Over All Tabs it lists the actions of the tab picked there,
 * and pressed again the tab groups.
 */
function openOrCloseCommandMenu() {
  const store = getDefaultStore();
  if (store.get(commandMenuOpenAtom) && store.get(commandMenuAllTabsAtom)) {
    store.set(commandMenuTabActionsAtom, !store.get(commandMenuTabActionsAtom));
  } else if (store.get(commandMenuOpenAtom) || !isWindowHeld(store)) {
    toggleCommandMenu();
  }
}

/** All tabs' chord: the command menu listing every tab group, opened for it where it is not up, and put away where it already lists them. */
function openOrCloseAllTabs() {
  const store = getDefaultStore();
  if (store.get(commandMenuOpenAtom) && store.get(commandMenuAllTabsAtom)) {
    store.set(commandMenuOpenAtom, false);
  } else if (store.get(commandMenuOpenAtom)) {
    store.set(commandMenuOpenAtom, true);
    store.set(commandMenuAllTabsAtom, true);
  } else if (!isWindowHeld(store)) {
    openCommandMenuOnAllTabs();
  }
}

const COMMAND_MENU_HINT = "command-menu-hint";

/** The line over a page that took the command menu's chord, while pressing it again opens the menu (`command-menu-in-page.ts` in main). */
function showCommandMenuHint(isShown: boolean) {
  if (isShown) {
    toast(
      `Press ${formatAcceleratorText(WINDOW_SHORTCUTS.commandMenu.accelerator)} again to open the command menu`,
      { duration: PRESS_AGAIN_MS, id: COMMAND_MENU_HINT },
    );
  } else {
    toast.dismiss(COMMAND_MENU_HINT);
  }
}

/**
 * A new tab group asked for from outside the window: a tab at each address,
 * with `left` and `right` on that side, in the group named `group` where
 * there is one (`AppWindowAsk` in main's `app-window-asks.ts`).
 */
export type GroupAsk = Omit<
  Extract<RPCOutput["window"]["takePending"][number], { type: "openGroup" }>,
  "fromOutside" | "type"
>;

/** What a listed link opens, with what it put on a side. */
export type LinksAsk = Omit<
  Extract<
    RPCOutput["window"]["takePending"][number],
    { type: "openOutsideLink" }
  >,
  "fromOutside" | "type"
>;

type AskHandlers = {
  checkForUpdates: (version?: string) => void;
  fromOutside: (put: () => void) => void;
  linkNotOpened: (unknownNoun: boolean, shape: string) => void;
  notOpened: (count: number) => void;
  pageNotOpened: (host: string, why: "noAnswer" | "notKept") => void;
  newChat: () => void;
  newChatFromLink: (words: string, projectId?: string) => void;
  openFile: (hostPath: string, place?: string) => void;
  openGroup: (ask: GroupAsk) => void;
  openOutsideLink: (ask: LinksAsk) => void;
  openScreen: (href: string) => void;
  reopenClosed: (entry: string, options?: ReopenAsked) => void;
};

/** How a closed entry comes back (`reopenClosed` in `use-reopen-closed.ts`). */
interface ReopenAsked {
  byAgent?: boolean;
  closed?: TabsModel["recentlyClosed"][number];
  isOnScreen?: boolean;
}

/** The asks that open something a person pressed: a link, a file, a notification, New Chat in a menu. */
const OPENED_BY_PERSON: ReadonlySet<
  RPCOutput["window"]["takePending"][number]["type"]
> = new Set([
  "newChat",
  "openFile",
  "openGroup",
  "openNewChat",
  "openOutsideLink",
  "openScreen",
]);

/**
 * Puts up what something outside the window asked for (`put`), through
 * `fromOutside` where a link or files from outside the app asked for it.
 * What a person opened closes the command menu and the like first, so it is
 * not left behind them; what only says something, and a reopened tab, which
 * an agent can ask for, leave them up.
 */
function answer(
  handlers: AskHandlers,
  ask: RPCOutput["window"]["takePending"][number],
) {
  if (OPENED_BY_PERSON.has(ask.type)) {
    closeHoldsForLink();
  }
  if ("fromOutside" in ask && ask.fromOutside === true) {
    handlers.fromOutside(() => {
      put(handlers, ask);
    });
  } else {
    put(handlers, ask);
  }
}

/** Puts up a file, a screen by its route, what a listed link opened, a new tab group of files, files left unopened, a page or a link not opened said, a new chat's words, a new chat, a close on its closed list reopened, or runs a check for updates a link asked for. */
function put(
  handlers: AskHandlers,
  ask: RPCOutput["window"]["takePending"][number],
) {
  switch (ask.type) {
    case "notOpened": {
      handlers.notOpened(ask.count);
      break;
    }
    case "pageNotOpened": {
      handlers.pageNotOpened(ask.host, ask.why);
      break;
    }
    case "linkNotOpened": {
      handlers.linkNotOpened(ask.unknownNoun, ask.shape);
      break;
    }
    case "checkForUpdates": {
      handlers.checkForUpdates(ask.version);
      break;
    }
    case "newChat": {
      handlers.newChatFromLink(ask.words, ask.project);
      break;
    }
    case "openNewChat": {
      handlers.newChat();
      break;
    }
    case "openFile": {
      handlers.openFile(ask.hostPath, ask.place);
      break;
    }
    case "openScreen": {
      handlers.openScreen(ask.href);
      break;
    }
    case "openOutsideLink": {
      handlers.openOutsideLink(ask);
      break;
    }
    case "openGroup": {
      const { fromOutside: _fromOutside, type: _type, ...group } = ask;
      handlers.openGroup(group);
      break;
    }
    case "reopenClosed": {
      handlers.reopenClosed(ask.entry, {
        ...(ask.closed !== undefined && { closed: ask.closed }),
        ...(ask.byAgent === true && {
          byAgent: true,
          ...(ask.isOnScreen !== undefined && { isOnScreen: ask.isOnScreen }),
        }),
      });
      break;
    }
  }
}

/**
 * Whether something holds the window, answering back and forward itself when
 * it does: a page holding the keyboard (in a draft grown over the row) steps
 * first, then the view with a history of its own that the press was over or
 * the keyboard is in, and otherwise the innermost `useModalBack` answers,
 * back or forward. Either way the tab behind stays where it is.
 */
function heldByModal(
  direction: "back" | "forward",
  /** What a thumb press was over, which outranks the keyboard; null for a chord. */
  pressed: Element | null = null,
) {
  const store = getDefaultStore();
  if (!isWindowHeld(store)) {
    return false;
  }
  const stepped =
    runPageChord(direction) ||
    (pressed ? stepSurfaceAt(pressed, direction) : stepForKeyboard(direction));
  if (!stepped) {
    const innermost = store.get(modalBackStackAtom).at(-1);
    if (direction === "back") {
      innermost?.run();
    } else {
      innermost?.forward();
    }
  }
  return true;
}
