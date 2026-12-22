import { isSetupUp } from "@/electron-main/lib/setup-state";
import { matchesAccelerator } from "@/electron-main/menus/match-accelerator";
import { runShortcutAheadOfPage } from "@/electron-main/menus/shortcuts";
import { quitFromAppMenu } from "@/electron-main/tray/tray-up";
import { commandWindow } from "@/electron-main/windows/window-command";
import {
  isDeveloperMode,
  showsBookmarksBar,
  toggleBookmarksBar,
} from "@/electron-main/stores/workspace/preferences";
import { CODE_EDITOR_FOCUS_CHANNEL } from "@/shared/constants";
import {
  type ClosedMenuEntry,
  MENU_ACTIONS,
  type MenuActionId,
} from "@/shared/menu-actions";
import { OS_CONVENTIONS, osOf } from "@/shared/os-conventions";
import {
  type PageChordOwner,
  resolveAccelerator,
  resolveInPage,
} from "@/shared/shortcuts";
import {
  CODE_EDITOR_SHORTCUTS,
  WINDOW_MENU_SHORTCUTS,
  WINDOW_SHORTCUT_ALIASES,
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import {
  BrowserWindow,
  type Input,
  type MenuItemConstructorOptions,
  type WebContents,
  webContents as allWebContents,
} from "electron";

import { pressMenuBarKey } from "./menu-bar";
import { createOtherWindowViewMenu } from "./other-window";
import { menuSymbol } from "./symbol";
import {
  createDevToolsMenu,
  createEditMenu,
  createHelpMenu,
  createWindowMenu,
  withAppMenu,
} from "./utils";

const IS_MAC = process.platform === "darwin";

/**
 * One chord of the window's own: the keys, what the menu calls it, and what
 * it does. The same row draws the menu item and answers the key, so a chord
 * cannot be in one place and not the other; the keys and the label come from
 * the shared table, which is what the renderer's tooltips read too.
 */
interface WindowChord {
  accelerator: string;
  /** The shared table's row, for a chord that has one. */
  id?: WindowShortcutId;
  /** Who answers it pressed in a page, from its table row. */
  inPage: PageChordOwner;
  label: string;
  /** Answered by the window the chord was pressed in. */
  run: (window: BrowserWindow) => void;
  /** The SF Symbol its menu row shows on a Mac (`menuSymbol`). */
  symbol?: string;
  /** Drawn in the menu, or an accelerator alone behind a row already there. */
  visible?: boolean;
}

/**
 * Each chord's SF Symbol, written for every one so that no row of the
 * window's menus goes without while the rows around it have one.
 */
const CHORD_SYMBOLS: Record<WindowShortcutId, string> = {
  allTabs: "rectangle.stack",
  back: "chevron.backward",
  bookmarkAllTabs: "star.square.on.square",
  bookmarkTab: "star",
  closeGroup: "xmark.square.fill",
  closeSplit: "xmark.rectangle",
  closeTab: "xmark.square",
  chooseModel: "cpu",
  dictate: "mic",
  commandMenu: "command",
  fileInfo: "info.circle",
  findInPage: "doc.text.magnifyingglass",
  findNext: "chevron.down",
  findPrevious: "chevron.up",
  focusLeftSide: "rectangle.lefthalf.filled",
  focusRightSide: "rectangle.righthalf.filled",
  forward: "chevron.forward",
  newTabInSplit: "rectangle.split.2x1",
  newChat: "square.and.pencil",
  newTab: "plus.square.on.square",
  nextChat: "arrow.down",
  nextTab: "chevron.right",
  openShortcutGuide: "keyboard",
  previousChat: "arrow.up",
  previousTab: "chevron.left",
  printPage: "printer",
  reloadPage: "arrow.clockwise",
  reopenTab: "arrow.uturn.backward",
  savePage: "square.and.arrow.down",
  search: "magnifyingglass",
  searchChats: "text.magnifyingglass",
  showActivity: "clock.arrow.circlepath",
  showBookmarks: "book.closed",
  toggleSidebar: "sidebar.left",
  toggleSidePanel: "sidebar.right",
  viewSource: "chevron.left.forwardslash.chevron.right",
};

/** Sends a command to the window's renderer, which holds the tabs and the tab groups: every chord's id is one. */
const command = (name: WindowShortcutId) => (window: BrowserWindow) => {
  commandWindow(window, name);
};

/** A chord from the shared table, answered by the command of the same name unless told otherwise. */
function chord(
  id: WindowShortcutId,
  run: (window: BrowserWindow) => void = command(id),
): WindowChord {
  const { accelerator, inPage, label } = WINDOW_SHORTCUTS[id];
  return {
    accelerator: resolveAccelerator(accelerator, { isMac: IS_MAC }),
    id,
    inPage: resolveInPage(inPage, { isMac: IS_MAC }),
    label,
    run,
    symbol: CHORD_SYMBOLS[id],
  };
}

const FILE_CHORDS: WindowChord[] = [
  // A new tab group, at the top of the sidebar's list.
  chord("newChat"),
  chord("search", (window) => {
    // The chord reaches the menu when a page guest has the keyboard, since
    // its keys never reach the window's own renderer. The field is the
    // window's, so the window takes the keyboard back before it is asked for.
    window.webContents.focus();
    commandWindow(window, "search");
  }),
];

/** The command menu, in View, where VS Code keeps its palette. */
const COMMAND_MENU_CHORDS: WindowChord[] = [
  chord("commandMenu", (window) => {
    // A chord just passed on to a page that the page left alone comes back
    // here through the menu, and would open the menu it closed.
    if (Date.now() - passedToPageAt < PASS_TO_PAGE_MS) {
      return;
    }
    // As with the field below: a page guest holding the keyboard keeps the
    // menu's input from taking it, so the window takes it back first.
    window.webContents.focus();
    commandWindow(window, "commandMenu");
  }),
  chord("allTabs", (window) => {
    // The window takes the keyboard back for the menu's input, as above.
    window.webContents.focus();
    commandWindow(window, "allTabs");
  }),
];

/** The Chat menu's rows for the composer on the side with the keyboard, grayed where none is. */
const COMPOSER_CHORDS: WindowChord[] = [
  // The renderer opens that composer's model picker.
  chord("chooseModel"),
  // The renderer starts or stops dictation in that composer.
  chord("dictate"),
];

/** Edit's Find submenu, as Safari has it. */
const FIND_CHORDS: WindowChord[] = [
  // The renderer opens the find of the surface the keyboard is in (a chat,
  // a file, a page), and does nothing when none is on screen.
  chord("findInPage"),
  chord("findNext"),
  chord("findPrevious"),
  // The side panel's search over every chat, which the window brings up and
  // gives the keyboard; like the field above, taken back from a page guest first.
  chord("searchChats", (window) => {
    window.webContents.focus();
    commandWindow(window, "searchChats");
  }),
];

/** The page the person is looking at; nothing when none is. */
const PRINT_CHORDS: WindowChord[] = [chord("printPage")];

/**
 * Save Page As… in the menu alone, left out of `WINDOW_CHORDS` as Info is,
 * so ⌘S in a text editor stays the editor's.
 */
const SAVE_PAGE_CHORDS: WindowChord[] = [chord("savePage")];

/**
 * View Page Source in the menu alone, left out of `WINDOW_CHORDS` as Save
 * Page As… is, so Ctrl+U in a text editor stays the editor's underline.
 */
const SOURCE_CHORDS: WindowChord[] = [chord("viewSource")];

/**
 * Info in the menu alone, left out of `WINDOW_CHORDS`: the menu is offered only
 * the keys web content left unhandled, so ⌘I stays italic in an editor, and it
 * is what a focused page guest reaches.
 */
const FILE_INFO_CHORDS: WindowChord[] = [
  {
    ...chord("fileInfo"),
    label: OS_CONVENTIONS[osOf(process.platform)].files.infoLabel,
  },
];

/**
 * Cmd+W closes the tab on screen and never the window, which has tabs the
 * user may be keeping; Shift+Cmd+W closes the tab group on screen, as it
 * closes a browser's window, and the window has its own chord, a role below.
 */
const TAB_CHORDS: WindowChord[] = [
  chord("newTab"),
  chord("closeTab"),
  chord("closeGroup"),
  chord("reopenTab"),
];

/**
 * The shortcut guide, drawn in the Help menu (`createHelpMenu`) and answered
 * here ahead of the page like every window chord. The guide's search field is
 * the window's, so a page guest holding the keyboard gives it back first.
 */
const SHORTCUT_GUIDE_CHORD = chord("openShortcutGuide", (window) => {
  window.webContents.focus();
  commandWindow(window, "openShortcutGuide");
});

/** The sidebar of tab groups put away and brought back, on the usual sidebar chord, and the side panel at the right edge. */
const SIDEBAR_CHORD = chord("toggleSidebar");
const SIDE_PANEL_CHORD = chord("toggleSidePanel");
const VIEW_CHORDS: WindowChord[] = [
  SIDEBAR_CHORD,
  SIDE_PANEL_CHORD,
  // The page in front of the user, never the window: reloading the window
  // takes every browser guest down with its document. The window decides
  // which page that is (page-chords.ts).
  chord("reloadPage"),
];

/**
 * Down and up the sidebar from the tab group on screen, in the order the
 * list shows, on the keys each system steps between conversations with
 * (`window-shortcuts.ts`).
 */
const CHAT_CHORDS: WindowChord[] = [chord("nextChat"), chord("previousChat")];

/**
 * A sidebar row by its place (`groupByPlace`): Control and a number on a
 * Mac, Alt and one elsewhere. Hidden rows, as the tabs' by place are.
 */
const GROUP_SWITCH_CHORDS: WindowChord[] = Array.from(
  { length: 9 },
  (_, index) => ({
    accelerator: IS_MAC ? `Control+${index + 1}` : `Alt+${index + 1}`,
    inPage: resolveInPage(WINDOW_MENU_SHORTCUTS.groupByPlace.inPage, {
      isMac: IS_MAC,
    }),
    label: `Tab Group ${index + 1}`,
    run: (window: BrowserWindow) => {
      commandWindow(window, { index: index + 1, type: "selectGroup" });
    },
    visible: false,
  }),
);

/**
 * The chords a tab group's tabs answer to: next and previous by Ctrl+Tab
 * (and by this system's own second chord, below), a tab by place with Cmd+1
 * through Cmd+8, and the last with Cmd+9, as browsers do.
 * Those nine are hidden rows, left out of the menu as Chrome leaves them out
 * of its own, which a focused page guest still reaches.
 */
const TAB_SWITCH_CHORDS: WindowChord[] = [
  chord("nextTab"),
  chord("previousTab"),
  ...Array.from({ length: 9 }, (_, index) => ({
    ...(index === 8
      ? resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.lastTab)
      : {
          accelerator: `CmdOrCtrl+${index + 1}`,
          inPage: resolveInPage(WINDOW_MENU_SHORTCUTS.tabByPlace.inPage, {
            isMac: IS_MAC,
          }),
          label: `Tab ${index + 1}`,
        }),
    run: (window: BrowserWindow) => {
      commandWindow(window, { index: index + 1, type: "selectTab" });
    },
    visible: false,
  })),
];

/**
 * Back and forward go to the window, focused page or not: it steps the page
 * holding the keyboard the way the surface showing that page walks it, which
 * runs out into the tab's history at either end, and the tab otherwise.
 */
const HISTORY_CHORDS: WindowChord[] = [chord("back"), chord("forward")];

/** The tab groups closed to History, as a browser's History menu shows all of it. */
const ACTIVITY_CHORDS: WindowChord[] = [chord("showActivity")];

/**
 * Chrome's Bookmarks menu: its manager, the Bookmarks page, which the
 * window brings up and gives the keyboard (taken back from a page guest
 * first); then the star at the end of the address field of the tab the
 * keyboard is in, and every tab of the group on screen into a new folder,
 * whose dialog is the window's too.
 */
const BOOKMARK_MANAGER_CHORDS: WindowChord[] = [
  chord("showBookmarks", (window) => {
    window.webContents.focus();
    commandWindow(window, "showBookmarks");
  }),
];
/**
 * Bookmark This Tab in the menu alone, left out of `WINDOW_CHORDS` as Info
 * is: the menu is offered only the keys web content left unhandled, so ⌘D in
 * a Files listing stays Duplicate and in a code editor selects the next match.
 */
const BOOKMARK_TAB_CHORDS: WindowChord[] = [chord("bookmarkTab")];
const BOOKMARK_CHORDS: WindowChord[] = [
  chord("bookmarkAllTabs", (window) => {
    window.webContents.focus();
    commandWindow(window, "bookmarkAllTabs");
  }),
];

/** A new tab on the other side of the group, made where it has one side, the side with the keyboard closed, and the keyboard to either side. */
const SIDE_CHORDS: WindowChord[] = [
  chord("newTabInSplit"),
  chord("closeSplit"),
  chord("focusLeftSide"),
  chord("focusRightSide"),
];

/**
 * This system's second chords for a command (`WINDOW_SHORTCUT_ALIASES`),
 * answered like the rest and drawn in the menu only as hidden rows, which a
 * focused page guest still reaches.
 */
function aliasChords(...ids: WindowShortcutId[]): WindowChord[] {
  return WINDOW_SHORTCUT_ALIASES.flatMap(({ accelerator, id }) => {
    const own = IS_MAC ? accelerator.darwin : accelerator.default;
    return own && ids.includes(id)
      ? [{ ...chord(id), accelerator: own, visible: false }]
      : [];
  });
}

const TAB_ALIAS_CHORDS = aliasChords("closeTab");
const TAB_SWITCH_ALIAS_CHORDS = aliasChords("nextTab", "previousTab");
const VIEW_ALIAS_CHORDS = aliasChords("reloadPage", "toggleSidebar");

/**
 * ⌘← and ⌘→ for Back and Forward in the menu alone, left out of
 * `WINDOW_CHORDS` as Info is: the menu is offered only the keys web content
 * left unhandled, so in a text field they still move the caret, as in Safari
 * and Chrome.
 */
const HISTORY_ALIAS_CHORDS = aliasChords("back", "forward");
const FIND_ALIAS_CHORDS = aliasChords("findNext", "findPrevious");

const WINDOW_CHORDS = [
  ...FILE_CHORDS,
  ...COMMAND_MENU_CHORDS,
  ...COMPOSER_CHORDS,
  ...FIND_CHORDS,
  ...FIND_ALIAS_CHORDS,
  ...PRINT_CHORDS,
  ...VIEW_CHORDS,
  ...VIEW_ALIAS_CHORDS,
  ...TAB_CHORDS,
  ...TAB_ALIAS_CHORDS,
  ...CHAT_CHORDS,
  ...GROUP_SWITCH_CHORDS,
  ...TAB_SWITCH_CHORDS,
  ...TAB_SWITCH_ALIAS_CHORDS,
  ...HISTORY_CHORDS,
  ...ACTIVITY_CHORDS,
  ...BOOKMARK_MANAGER_CHORDS,
  ...BOOKMARK_CHORDS,
  ...SIDE_CHORDS,
  SHORTCUT_GUIDE_CHORD,
];

/**
 * Runs the window's chords from the raw key event, ahead of the page: a menu
 * accelerator is offered only the
 * keys web content left unhandled, and the composer's editor has the keyboard
 * almost all of the time. The menu keeps the same chords for display, and
 * for a focused browser guest, whose keys never pass through here. A code
 * editor holding the keyboard is given the chords that are its keys too
 * (`CODE_EDITOR_SHORTCUTS`) the same way: they go on to the page, and the
 * menu answers whatever the editor leaves alone.
 */
export function bindAppWindowChords(webContents: WebContents) {
  // The renderer's last word on whether a code editor has the keyboard. A
  // page loaded afresh has none.
  let codeEditorFocused = false;
  webContents.ipc.on(CODE_EDITOR_FOCUS_CHANNEL, (_event, focused: unknown) => {
    codeEditorFocused = focused === true;
  });
  webContents.on("did-navigate", () => {
    codeEditorFocused = false;
  });
  webContents.on("before-input-event", (event, input) => {
    // Setup is drawn over the app, which none of these may reach behind it.
    if (isSetupUp()) {
      return;
    }
    const window = BrowserWindow.fromWebContents(webContents);
    if (window && pressMenuBarKey(window, webContents.id, input)) {
      event.preventDefault();
      return;
    }
    if (input.type !== "keyDown") {
      return;
    }
    const pressed = WINDOW_CHORDS.find(({ accelerator }) =>
      matchesAccelerator(input, accelerator, { isMac: IS_MAC }),
    );
    if (
      !pressed ||
      (codeEditorFocused &&
        pressed.id !== undefined &&
        CODE_EDITOR_SHORTCUTS.has(pressed.id))
    ) {
      return;
    }
    event.preventDefault();
    if (window) {
      runPressed(window, pressed, input);
    }
  });
}

/**
 * Runs a chord pressed in the window or a page in it. Close Tab held down
 * goes on closing tabs as a browser's does, but only the tabs of the group
 * its first press closed one in, and never that group's last, so a held key
 * cannot run on from a dialog or a tab into the group and the window behind.
 */
function runPressed(window: BrowserWindow, pressed: WindowChord, input: Input) {
  if (input.isAutoRepeat && pressed.id === "closeTab") {
    commandWindow(window, { type: "closeTabHeld" });
  } else {
    pressed.run(window);
  }
}

/** What the menu's File rows do with windows, from the menu built last, for New Window pressed in a page. */
let latestWindowActions: undefined | WindowMenuActions;

/**
 * Every chord the window answers, for a page with the keyboard to be checked
 * against: each is taken from the page or left to it by its table row's
 * `inPage`, so no list here decides it.
 */
const GUEST_CHORDS: WindowChord[] = [
  ...WINDOW_CHORDS,
  ...SAVE_PAGE_CHORDS,
  ...SOURCE_CHORDS,
  ...FILE_INFO_CHORDS,
  ...BOOKMARK_TAB_CHORDS,
  ...HISTORY_ALIAS_CHORDS,
  {
    ...resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.newWindow),
    run: () => {
      latestWindowActions?.openNew();
    },
  },
  {
    ...resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.closeWindow),
    run: (window) => {
      window.close();
    },
  },
  ...(process.platform === "win32" &&
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- `as const` makes the table's flag a literal; the check follows the table
  WINDOW_MENU_SHORTCUTS.quit.noChordOnWindows
    ? []
    : [
        {
          ...resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.quit),
          run: quitFromAppMenu,
        },
      ]),
];

/**
 * Runs a chord a page with the keyboard was sent, ahead of the page, when its
 * table row's `inPage` takes it from pages, as Chrome keeps its tab and window
 * chords; the app menu's own rows are checked the same way
 * (`runShortcutAheadOfPage`). The menu would answer only the keys the page
 * left unhandled, and a page parked off screen hands none on. A page in full
 * screen is offered every `app` chord first, and the menu answers what it
 * leaves. Returns the chord's label when one was taken, and whether it put up
 * something of the window's to type into.
 */
export function runGuestChordAheadOfPage(
  window: BrowserWindow,
  input: Input,
  { pageFullScreen }: { pageFullScreen: boolean },
): undefined | { handsKeyboardToWindow: boolean; label: string } {
  if (input.type !== "keyDown" || isSetupUp()) {
    return undefined;
  }
  const pressed = GUEST_CHORDS.find(
    ({ accelerator, inPage }) =>
      (inPage === "app-always" || (inPage === "app" && !pageFullScreen)) &&
      matchesAccelerator(input, accelerator, { isMac: IS_MAC }),
  );
  if (!pressed) {
    const label = runShortcutAheadOfPage(window, input, { pageFullScreen });
    return label === undefined
      ? undefined
      : { handsKeyboardToWindow: false, label };
  }
  runPressed(window, pressed, input);
  return {
    handsKeyboardToWindow:
      pressed.id !== undefined && KEYBOARD_TO_WINDOW.has(pressed.id),
    label: pressed.label,
  };
}

/**
 * The chord a page with the keyboard was sent whose table row offers it to
 * the page first and the window after (`page-then-app`), as its label and a
 * run of it in a window; `unused-page-chords.ts` runs it once the page says
 * it had no use for the key. A page in full screen keeps it.
 */
export function pageThenAppChord(
  input: Input,
  { pageFullScreen }: { pageFullScreen: boolean },
): undefined | { label: string; run: (window: BrowserWindow) => void } {
  if (
    input.type !== "keyDown" ||
    input.isAutoRepeat ||
    pageFullScreen ||
    isSetupUp()
  ) {
    return undefined;
  }
  const pressed = GUEST_CHORDS.find(
    ({ accelerator, inPage }) =>
      inPage === "page-then-app" &&
      matchesAccelerator(input, accelerator, { isMac: IS_MAC }),
  );
  return pressed
    ? {
        label: pressed.label,
        run: (window) => {
          runPressed(window, pressed, input);
        },
      }
    : undefined;
}

/** The chords that put up a box of the window's to type in. */
const KEYBOARD_TO_WINDOW = new Set<WindowShortcutId>([
  "newChat",
  "newTab",
  "newTabInSplit",
]);

const COMMAND_MENU_ACCELERATOR = resolveAccelerator(
  WINDOW_SHORTCUTS.commandMenu.accelerator,
  { isMac: IS_MAC },
);
/** How long a Command Menu chord passed on to a page is the page's alone. */
const PASS_TO_PAGE_MS = 500;
/** Pages whose next Command Menu chord is their own, by guest contents id. */
const passingToPage = new Set<number>();
let passedToPageAt = 0;

/**
 * Opens the Command Menu for its chord pressed in a page, ahead of the page,
 * since many sites keep a menu of their own on the same keys. The menu
 * names the page and passes the chord on to it when pressed again
 * (`passCommandMenuChordToPage`). True when the chord was the menu's.
 */
export function runGuestCommandMenuChord(
  window: BrowserWindow,
  guest: WebContents,
  input: Input,
): boolean {
  if (
    input.type !== "keyDown" ||
    isSetupUp() ||
    !matchesAccelerator(input, COMMAND_MENU_ACCELERATOR, { isMac: IS_MAC })
  ) {
    return false;
  }
  if (passingToPage.delete(guest.id)) {
    return false;
  }
  if (!input.isAutoRepeat) {
    window.webContents.focus();
    commandWindow(window, {
      host: URL.parse(guest.getURL())?.hostname.replace(/^www\./, "") ?? "",
      pageId: guest.id,
      type: "commandMenuOverPage",
    });
  }
  return true;
}

/** Presses the Command Menu chord in a page, for the page's own use of it. */
export function passCommandMenuChordToPage(pageId: number) {
  const guest = allWebContents.fromId(pageId);
  if (!guest || guest.isDestroyed()) {
    return;
  }
  passingToPage.add(pageId);
  passedToPageAt = Date.now();
  // Taken back by the page's next key event; this lets it go should that
  // event never come.
  setTimeout(() => {
    passingToPage.delete(pageId);
  }, PASS_TO_PAGE_MS);
  guest.focus();
  const modifiers: ("control" | "meta")[] = [IS_MAC ? "meta" : "control"];
  guest.sendInputEvent({ keyCode: "K", modifiers, type: "keyDown" });
  guest.sendInputEvent({ keyCode: "K", modifiers, type: "keyUp" });
}

/** An app window as the Window menu lists it. */
type OpenWindowRow = {
  focus: () => void;
  isFocused: boolean;
  title: string;
};

/** What the menu does with the windows themselves, which the windows' own module answers. */
export interface WindowMenuActions {
  canMerge: boolean;
  canReopenClosed: boolean;
  /** Whether scheduled chats are on, which adds New Scheduled Chat… under New Tab Group. */
  hasScheduledChats: boolean;
  /** Whether the focused window has something to act on for a chord's item (`isMenuItemAnswered`); the rest are gray. */
  isAnswered: (id: WindowShortcutId | undefined) => boolean;
  mergeAll: () => void;
  /** Help › Instrument Help: the app's Help page, in the window in front. */
  openHelp: () => void;
  /** The app windows open, in the order they opened, for the Window menu where the system lists none. */
  openWindows: readonly OpenWindowRow[];
  /** What the focused window closed lately, newest first, for History › Recently Closed. */
  recentlyClosed: readonly ClosedMenuEntry[];
  /** One entry of the focused window's closed list back, by its id. */
  reopenEntry: (id: string) => void;
  /** The command menu's actions the focused window offers now, by id, with the names it gives them (`MENU_ACTIONS`); the rest are gray. */
  offered: ReadonlyMap<MenuActionId, string>;
  openNew: () => void;
  /** A new window, with a new tab group up in it. */
  openNewWithChat: () => void;
  /** A new tab group with the start of a schedule in its box. */
  openNewScheduledChat: () => void;
  /** ⇧⌘T with no window focused: whatever closed last over every window. */
  reopenClosed: () => void;
  /** File › Reopen Closed Window: the window closed last. */
  reopenClosedWindow: () => void;
}

/**
 * The app window's menu: the other windows' menu, but with the
 * chords a browser has, and the ones the tab groups have.
 */
export function createAppWindowMenu(
  windows: WindowMenuActions,
): MenuItemConstructorOptions[] {
  latestWindowActions = windows;
  const fileMenu: MenuItemConstructorOptions = {
    label: "File",
    // Opening, closing, saving and printing, in the order Safari and Chrome
    // keep them.
    submenu: [
      ...menuItems(FILE_CHORDS.slice(0, 1), windows),
      ...(windows.hasScheduledChats
        ? [
            {
              click: () => {
                windows.openNewScheduledChat();
              },
              label: "New Scheduled Chat…",
            },
          ]
        : []),
      ...menuItems(TAB_CHORDS.slice(0, 1), windows),
      {
        ...resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.newWindow),
        ...menuSymbol("macwindow.badge.plus"),
        click: () => {
          windows.openNew();
        },
      },
      ...menuItems(FILE_CHORDS.slice(1), windows),
      { type: "separator" },
      ...menuItems(TAB_CHORDS.slice(1, 3), windows),
      ...menuItems(TAB_ALIAS_CHORDS, windows),
      {
        ...resolvedMenuShortcut(WINDOW_MENU_SHORTCUTS.closeWindow),
        role: "close" as const,
      },
      ...menuItems(TAB_CHORDS.slice(3), windows),
      {
        click: () => {
          windows.reopenClosedWindow();
        },
        enabled: windows.canReopenClosed,
        label: "Reopen Closed Window",
        ...menuSymbol("arrow.uturn.backward.square"),
      },
      { type: "separator" },
      ...menuItems(SAVE_PAGE_CHORDS, windows),
      // The system's share menu, which only a Mac has.
      ...(IS_MAC
        ? [
            {
              click: () => {
                const window = BrowserWindow.getFocusedWindow();
                if (window) {
                  commandWindow(window, "sharePage");
                }
              },
              label: "Share…",
              ...(windows.isAnswered("savePage") ? {} : { enabled: false }),
              ...menuSymbol("square.and.arrow.up"),
            },
          ]
        : []),
      ...menuItems(FILE_INFO_CHORDS, windows),
      { type: "separator" },
      ...menuItems(PRINT_CHORDS, windows),
    ],
  };

  // The chat on the side with the keyboard: what it is sent with, stopping
  // it, and what its own menu does to it, as the command menu offers them.
  const action = (id: MenuActionId, symbol: string) =>
    actionRow(id, symbol, windows);
  const chatMenu: MenuItemConstructorOptions = {
    label: "Chat",
    submenu: [
      ...menuItems(COMPOSER_CHORDS, windows),
      { type: "separator" },
      {
        ...action("stop-chat", "stop.circle"),
        // Shown beside it, as the chat's own key, but left to the page,
        // where Escape first closes whatever is open over the chat.
        accelerator: "Escape",
        registerAccelerator: false,
      },
      action("stop-all-chats", "stop.circle.fill"),
      { type: "separator" },
      action("rename", "pencil"),
      action("project", "folder"),
      {
        label: "Copy",
        submenu: [
          action("copy-work-folder-path", "folder"),
          action("copy-for-agent", "doc.on.clipboard"),
        ],
        ...menuSymbol("doc.on.doc"),
      },
      { type: "separator" },
      action("delete", "trash"),
    ],
  };

  // Chrome's Tab menu: going between the tab group's tabs and taking one out
  // into a window of its own. Opening, closing and reopening one are in File,
  // where Chrome has them.
  const tabMenu: MenuItemConstructorOptions = {
    label: "Tab",
    submenu: [
      ...menuItems(TAB_SWITCH_CHORDS, windows),
      ...menuItems(TAB_SWITCH_ALIAS_CHORDS, windows),
      { type: "separator" },
      action("duplicate-tab", "plus.square.on.square"),
      action("move-tab-to-group", "rectangle.stack"),
      {
        click: () => {
          const window = BrowserWindow.getFocusedWindow();
          if (window) {
            commandWindow(window, "moveTabToNewWindow");
          }
        },
        label: "Move Tab to New Window",
        ...menuSymbol("macwindow.on.rectangle"),
      },
      action("close-other-tabs", "xmark.square"),
      { type: "separator" },
      ...menuItems(SIDE_CHORDS.slice(0, 2), windows),
      action("move-to-other-side", "arrow.left.arrow.right"),
      ...menuItems(SIDE_CHORDS.slice(2), windows),
      { type: "separator" },
      action("pin-tab-group", "pin"),
      action("duplicate-tab-group", "square.on.square"),
      action("close-other-tab-groups", "xmark.square.fill"),
    ],
  };

  // Where a browser keeps it: the dialog clears the in-app browser's
  // history, cookies, and cache.
  const historyMenu: MenuItemConstructorOptions = {
    label: "History",
    submenu: [
      ...menuItems(HISTORY_CHORDS, windows),
      ...menuItems(HISTORY_ALIAS_CHORDS, windows),
      { type: "separator" },
      ...menuItems(ACTIVITY_CHORDS, windows),
      // The list the sidebar's reopen menu shows, where Safari and Chrome
      // keep theirs.
      {
        label: "Recently Closed",
        submenu:
          windows.recentlyClosed.length === 0
            ? [{ enabled: false, label: "No Closed Tabs" }]
            : windows.recentlyClosed.map(({ id, label }) => ({
                click: () => {
                  windows.reopenEntry(id);
                },
                label,
              })),
        ...menuSymbol("clock.arrow.circlepath"),
      },
      { type: "separator" },
      {
        click: () => {
          // A focused page guest holds the keyboard, and the dialog is the
          // window's, so the window takes the keyboard back first.
          const window = BrowserWindow.getFocusedWindow();
          window?.webContents.focus();
          if (window) {
            commandWindow(window, "clearBrowsingData");
          }
        },
        label: "Clear Browsing Data…",
        ...menuSymbol("trash"),
      },
    ],
  };

  // Chrome's Bookmarks menu, after History where Chrome has it.
  const bookmarksMenu: MenuItemConstructorOptions = {
    label: "Bookmarks",
    submenu: [
      ...menuItems(BOOKMARK_MANAGER_CHORDS, windows),
      { type: "separator" },
      ...menuItems(BOOKMARK_TAB_CHORDS, windows),
      ...menuItems(BOOKMARK_CHORDS, windows),
    ],
  };

  // The other windows' View menu with the sidebar's chord at its head, and the
  // places and the steps down and up the sidebar's tab groups under it, less
  // its reload roles, which would reload the window and every page in it
  // (Reload Page above takes Cmd+R; the Developer menu reloads the app). Its
  // zoom chords go to the window, which decides whether they mean a page.
  const shared = createOtherWindowViewMenu({
    zoom: (type) => {
      const window = BrowserWindow.getFocusedWindow();
      if (window) {
        commandWindow(window, type);
      }
    },
  });
  const viewMenu: MenuItemConstructorOptions = {
    ...shared,
    submenu: [
      // Named for what each will do, as the command menu names them.
      {
        ...menuItem(SIDEBAR_CHORD, windows),
        label:
          windows.offered.get("toggle-sidebar") ??
          MENU_ACTIONS["toggle-sidebar"].label,
      },
      {
        ...menuItem(SIDE_PANEL_CHORD, windows),
        label:
          windows.offered.get("toggle-side-panel") ??
          MENU_ACTIONS["toggle-side-panel"].label,
      },
      // A preference the main process keeps for every window at once, so no
      // window is asked; the window's report of its label is what rebuilds
      // the menu when the bar is turned on or off elsewhere.
      {
        click: () => {
          toggleBookmarksBar();
          const value = showsBookmarksBar() ? "On" : "Off";
          // The action log is the workspace's, which the window's chords
          // load ahead of, so it is loaded here.
          void import("@/electron-main/lib/actions").then(
            ({ recordPersonAction }) =>
              recordPersonAction({
                kind: "setting",
                name: "Show bookmarks bar",
                value,
              }),
          );
        },
        label: showsBookmarksBar()
          ? "Hide Bookmarks Bar"
          : "Show Bookmarks Bar",
        ...menuSymbol("book"),
      },
      { type: "separator" },
      ...menuItems(COMMAND_MENU_CHORDS, windows),
      { type: "separator" },
      ...menuItems(CHAT_CHORDS, windows),
      ...menuItems(GROUP_SWITCH_CHORDS, windows),
      { type: "separator" },
      ...menuItems(VIEW_CHORDS.slice(2), windows),
      ...menuItems(VIEW_ALIAS_CHORDS, windows),
      ...menuItems(SOURCE_CHORDS, windows),
      { type: "separator" },
      ...(Array.isArray(shared.submenu)
        ? shared.submenu.filter(
            (item) => item.role !== "reload" && item.role !== "forceReload",
          )
        : []),
    ],
  };

  return withAppMenu([
    fileMenu,
    createEditMenu([
      { type: "separator" },
      {
        label: "Find",
        submenu: [
          ...menuItems(FIND_CHORDS.slice(0, -1), windows),
          ...menuItems(FIND_ALIAS_CHORDS, windows),
          { type: "separator" },
          ...menuItems(FIND_CHORDS.slice(-1), windows),
        ],
        ...menuSymbol("magnifyingglass"),
      },
    ]),
    viewMenu,
    chatMenu,
    historyMenu,
    bookmarksMenu,
    tabMenu,
    ...createWindowMenu(
      [
        {
          click: () => {
            windows.mergeAll();
          },
          enabled: windows.canMerge,
          label: "Merge All Windows",
          ...menuSymbol("rectangle.stack"),
        },
      ],
      windows.openWindows,
    ),
    createHelpMenu({
      openHelp: windows.openHelp,
      reportProblem: () => {
        const window = BrowserWindow.getFocusedWindow();
        window?.webContents.focus();
        if (window) {
          commandWindow(window, "reportProblem");
        }
      },
      shortcutGuide: menuItem(SHORTCUT_GUIDE_CHORD, windows),
    }),
    ...(isDeveloperMode() ? createDevToolsMenu({ windowCommands: true }) : []),
  ]);
}

/**
 * A row that runs the command menu's action of that id in the focused
 * window, gray while the window does not offer it, under the window's name
 * for it where that changes with the thing (`MENU_ACTIONS`). The window
 * takes the keyboard back first, since some open a dialog or a field of its
 * own and a page guest may hold it.
 */
function actionRow(
  id: MenuActionId,
  symbol: string,
  windows: WindowMenuActions,
): MenuItemConstructorOptions {
  const own: { label: string; takesWindowLabel?: true } = MENU_ACTIONS[id];
  const offered = windows.offered.get(id);
  return {
    click: () => {
      const window = BrowserWindow.getFocusedWindow();
      if (window) {
        window.webContents.focus();
        commandWindow(window, { id, type: "menuAction" });
      }
    },
    label: (own.takesWindowLabel ? offered : undefined) ?? own.label,
    ...(offered === undefined ? { enabled: false } : {}),
    ...menuSymbol(symbol),
  };
}

function resolvedMenuShortcut({
  accelerator,
  inPage,
  label,
}: (typeof WINDOW_MENU_SHORTCUTS)[keyof typeof WINDOW_MENU_SHORTCUTS]) {
  return {
    accelerator: resolveAccelerator(accelerator, { isMac: IS_MAC }),
    inPage: resolveInPage(inPage, { isMac: IS_MAC }),
    label,
  };
}

/**
 * What a chord does with no window focused, as a browser's do: New Tab Group
 * opens a window with a new tab group in it, New Tab a window, and Reopen Closed
 * Tab the window closed last. The rest do nothing then.
 */
function noWindowAction(
  id: WindowShortcutId | undefined,
  windows: WindowMenuActions,
): (() => void) | undefined {
  switch (id) {
    case "newChat": {
      return windows.openNewWithChat;
    }
    case "newTab": {
      return windows.openNew;
    }
    case "reopenTab": {
      return windows.canReopenClosed ? windows.reopenClosed : undefined;
    }
    default: {
      return undefined;
    }
  }
}

/**
 * A chord's menu row, answered by the focused window. This menu is up with
 * no window focused too (menus/index.ts), where the app window may be
 * minimized or held off screen, and a chord there would act on a window
 * nobody can see (Cmd+W on its last tab closes it), so only the chords with
 * a `noWindowAction` answer then, each by opening a window.
 */
function menuItems(
  chords: WindowChord[],
  windows: WindowMenuActions,
): MenuItemConstructorOptions[] {
  return chords.map((each) => menuItem(each, windows));
}

function menuItem(
  { accelerator, id, label, run, symbol, visible }: WindowChord,
  windows: WindowMenuActions,
): MenuItemConstructorOptions {
  return {
    accelerator,
    click: () => {
      const window = BrowserWindow.getFocusedWindow();
      if (window) {
        run(window);
      } else {
        noWindowAction(id, windows)?.();
      }
    },
    label,
    ...(windows.isAnswered(id) ? {} : { enabled: false }),
    ...(visible === false ? { visible } : symbol ? menuSymbol(symbol) : {}),
  };
}
