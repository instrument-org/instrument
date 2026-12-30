import { type InPage, type ShortcutAccelerator } from "@/shared/shortcuts";

/**
 * The app window's chords, one table for the menu that draws them, the key
 * binder that answers them, and the tooltips that show them: a chord written
 * in one place cannot disagree with itself in another. A chord here is
 * answered by the window's renderer over the command stream; the app menu's
 * and the Developer menu's own chords, which the main process answers, are
 * `shortcuts.ts`.
 */
export interface WindowShortcut {
  accelerator: ShortcutAccelerator;
  /** Who answers it in a page; a second chord (`WINDOW_SHORTCUT_ALIASES`) goes with its command. */
  inPage: InPage;
  label: string;
}

/**
 * The app first on a Mac, where these are Option and Command chords; the
 * page first elsewhere, where Alt+Shift and an arrow move a line in editors.
 */
const APP_ON_MAC = { darwin: "app", default: "page" } as const;

/**
 * Down and up the sidebar's tab groups: Option and Command with the arrow on
 * a Mac, where Option and an arrow alone moves the caret. Elsewhere Alt+Shift and the
 * arrow, which chat apps there step through unread conversations with: GNOME
 * takes Ctrl+Alt and an arrow to switch workspaces, and Alt and ↑ is the
 * parent folder in Files, as in File Explorer.
 */
const chatChord = (arrow: "Down" | "Up") => ({
  darwin: `Alt+CmdOrCtrl+${arrow}`,
  default: `Alt+Shift+${arrow}`,
});

/**
 * The keyboard to the left or right side of a tab group: Option and Command
 * with the arrow on a Mac, as a terminal steps between its split panes, the
 * group chords' arrows turned sideways; Alt+Shift and the arrow elsewhere,
 * beside them.
 */
const sideChord = (arrow: "Left" | "Right") => ({
  darwin: `Alt+CmdOrCtrl+${arrow}`,
  default: `Alt+Shift+${arrow}`,
});

/**
 * Back and forward: Command and a bracket on a Mac, as Safari has them; Alt
 * and an arrow elsewhere, as every browser and File Explorer have them there.
 */
const historyChord = (bracket: "[" | "]", arrow: "Left" | "Right") => ({
  darwin: `CmdOrCtrl+${bracket}`,
  default: `Alt+${arrow}`,
});

/** How long after a page took the Command Menu's chord pressing it again opens the Command Menu. */
export const PRESS_AGAIN_MS = 3000;

export const WINDOW_SHORTCUTS = {
  // Mail's own key on a Mac, and Unarchive on a chat that is archived; beside
  // Mark as Unread's elsewhere. In the menu alone (`CHAT_MARK_CHORDS`).
  archiveChat: {
    accelerator: { darwin: "Control+Command+A", default: "Alt+Shift+A" },
    inPage: "page",
    label: "Archive",
  },
  // Every tab group, listed in the command menu: the Command Menu's own chord
  // with Shift. Ahead of a code editor too, where it is Delete Line.
  allTabs: {
    accelerator: "Shift+CmdOrCtrl+K",
    inPage: "app",
    label: "All Tabs",
  },
  back: {
    accelerator: historyChord("[", "Left"),
    inPage: "page",
    label: "Back",
  },
  // Every tab of the group on screen, into a new folder: Chrome's own key.
  bookmarkAllTabs: {
    accelerator: "Shift+CmdOrCtrl+D",
    inPage: "page",
    label: "Bookmark All Tabs…",
  },
  // A browser's own key for the star at the end of its address field.
  bookmarkTab: {
    accelerator: "CmdOrCtrl+D",
    inPage: "page",
    label: "Bookmark This Tab…",
  },
  // The side with the keyboard closed whole, where the group has two: Close
  // Tab's chord with Option on a Mac, the system's Close All, and with
  // Alt+Shift elsewhere, beside New Tab in Split's.
  closeSplit: {
    accelerator: { darwin: "Alt+CmdOrCtrl+W", default: "Alt+Shift+W" },
    inPage: APP_ON_MAC,
    label: "Close Split",
  },
  // A tab group is this app's window: ⌘N makes one, so the chord a browser
  // closes its window with closes one.
  closeGroup: {
    accelerator: "Shift+CmdOrCtrl+W",
    inPage: "app",
    label: "Close Tab Group",
  },
  closeTab: { accelerator: "CmdOrCtrl+W", inPage: "app", label: "Close Tab" },
  // The system's file manager's own key: Get Info's on a Mac, and Properties'
  // in File Explorer, GNOME's Files and Dolphin.
  fileInfo: {
    accelerator: { darwin: "CmdOrCtrl+I", default: "Alt+Enter" },
    inPage: { darwin: "page-then-app", default: "page" },
    label: "Info",
  },
  // The model picker of the composer the keyboard is in, or of the one last
  // typed in on that side.
  chooseModel: {
    accelerator: "Shift+CmdOrCtrl+M",
    inPage: "page",
    label: "Choose Model",
  },
  // Starts and stops dictation in the composer the keyboard is in, or the
  // one last typed in on that side. Control, Shift and D on a Mac, as
  // ChatGPT has it; elsewhere that is Bookmark All Tabs, so Ctrl+Shift+Space.
  dictate: {
    accelerator: { darwin: "Control+Shift+D", default: "Ctrl+Shift+Space" },
    inPage: "page",
    label: "Dictate",
  },
  commandMenu: {
    accelerator: "CmdOrCtrl+K",
    inPage: "page-then-again",
    label: "Command Menu",
  },
  // The search of the surface the keyboard is in: a chat, a file, a page.
  findInPage: { accelerator: "CmdOrCtrl+F", inPage: "page", label: "Find" },
  findNext: { accelerator: "CmdOrCtrl+G", inPage: "page", label: "Find Next" },
  findPrevious: {
    accelerator: "Shift+CmdOrCtrl+G",
    inPage: "page",
    label: "Find Previous",
  },
  // The keyboard to a side of the tab group on screen, which a press on it
  // gives too.
  focusLeftSide: {
    accelerator: sideChord("Left"),
    inPage: APP_ON_MAC,
    label: "Focus Left Side",
  },
  focusRightSide: {
    accelerator: sideChord("Right"),
    inPage: APP_ON_MAC,
    label: "Focus Right Side",
  },
  forward: {
    accelerator: historyChord("]", "Right"),
    inPage: "page",
    label: "Forward",
  },
  // A browser's own key for reloading a page past its cache.
  hardReload: {
    accelerator: "Shift+CmdOrCtrl+R",
    inPage: "page",
    label: "Hard Reload",
  },
  // Mail's own key on a Mac, and Mark as Read on a chat that is unread.
  // Elsewhere Ctrl+U is the page's source and many Linux desktops type a
  // character by its code with Ctrl+Shift+U, so Alt+Shift, as the tab group
  // chords have there. In the menu alone (`CHAT_MARK_CHORDS`).
  markUnread: {
    accelerator: { darwin: "Shift+CmdOrCtrl+U", default: "Alt+Shift+U" },
    inPage: "page",
    label: "Mark as Unread",
  },
  newChat: {
    accelerator: "CmdOrCtrl+N",
    inPage: "app",
    label: "New Tab Group",
  },
  newTab: { accelerator: "CmdOrCtrl+T", inPage: "app", label: "New Tab" },
  // A new tab on the other side of the group on screen, made where it has
  // one side: Chrome's split chord, Option and Command and N on a Mac, and
  // Alt+Shift+N elsewhere, beside the side chords.
  newTabInSplit: {
    accelerator: { darwin: "Alt+CmdOrCtrl+N", default: "Alt+Shift+N" },
    inPage: APP_ON_MAC,
    label: "New Tab in Split",
  },
  nextChat: {
    accelerator: chatChord("Down"),
    inPage: APP_ON_MAC,
    label: "Next Tab Group",
  },
  nextTab: {
    accelerator: "Ctrl+Tab",
    inPage: "app-always",
    label: "Show Next Tab",
  },
  previousChat: {
    accelerator: chatChord("Up"),
    inPage: APP_ON_MAC,
    label: "Previous Tab Group",
  },
  previousTab: {
    accelerator: "Ctrl+Shift+Tab",
    inPage: "app-always",
    label: "Show Previous Tab",
  },
  // Slack's and Google Docs' key for their shortcut list; a code editor's
  // Toggle Comment too (`CODE_EDITOR_SHORTCUTS`).
  openShortcutGuide: {
    accelerator: "CmdOrCtrl+/",
    inPage: "page",
    label: "Keyboard Shortcuts",
  },
  printPage: { accelerator: "CmdOrCtrl+P", inPage: "page", label: "Print…" },
  // A browser's own key for it, in the menu alone, so a text editor's ⌘S
  // is the editor's (`SAVE_PAGE_CHORDS`).
  savePage: {
    accelerator: "CmdOrCtrl+S",
    inPage: "page",
    label: "Save Page As…",
  },
  reloadPage: {
    accelerator: "CmdOrCtrl+R",
    inPage: "page",
    label: "Reload Page",
  },
  reopenTab: {
    accelerator: "Shift+CmdOrCtrl+T",
    inPage: "app",
    label: "Reopen Closed Tab",
  },
  search: {
    accelerator: "CmdOrCtrl+L",
    inPage: "page",
    label: "Open Location…",
  },
  // Find with Shift, as a code editor searches every file: the side panel's
  // search over every chat, where Find is the one chat on screen.
  searchChats: {
    accelerator: "Shift+CmdOrCtrl+F",
    inPage: "page",
    label: "Search Chats",
  },
  // The Bookmarks page: Chrome's Bookmark Manager key, Option and Command
  // and B on a Mac, and Ctrl+Shift+O elsewhere.
  showBookmarks: {
    accelerator: { darwin: "Alt+CmdOrCtrl+B", default: "Ctrl+Shift+O" },
    inPage: "page",
    label: "Bookmark Manager",
  },
  // Show All History's key: ⌘Y in Safari and Chrome on a Mac, and Ctrl+H in
  // browsers elsewhere.
  showActivity: {
    accelerator: { darwin: "CmdOrCtrl+Y", default: "Ctrl+H" },
    inPage: "page",
    label: "Show History",
  },
  toggleSidebar: {
    accelerator: "CmdOrCtrl+B",
    inPage: "page-then-app",
    label: "Toggle Sidebar",
  },
  // Chrome's key for a page's source, in a tab of its own; in the menu
  // alone, so a text editor's Ctrl+U stays the editor's (`SOURCE_CHORDS`).
  viewSource: {
    accelerator: { darwin: "Alt+CmdOrCtrl+U", default: "Ctrl+U" },
    inPage: "page",
    label: "View Page Source",
  },
  // The right-hand twin of the sidebar's chord, with Shift, as a code editor
  // pairs its two sidebars. A browser's key for its bookmarks bar, which here
  // is a View menu item with no chord, since it is set once and left.
  toggleSidePanel: {
    accelerator: "Shift+CmdOrCtrl+B",
    inPage: "page",
    label: "Toggle Side Panel",
  },
} as const satisfies Record<string, WindowShortcut>;

export type WindowShortcutId = keyof typeof WINDOW_SHORTCUTS;

/**
 * The window's chords that are a code editor's own keys too, on every
 * system: Back and Forward are its indent and outdent on a Mac and its step
 * over a syntax node elsewhere, and Next and Previous Chat add a cursor above
 * or below on a Mac and copy the line elsewhere, Focus Left and Right Side
 * select over a syntax node off the Mac, Find Next and Previous
 * step its own search, and Keyboard Shortcuts toggles a comment. While a
 * code editor holds
 * the keyboard these reach it first, and the menu answers only a press it
 * leaves alone. Find is its too, and the window already hands that to the
 * editor's own search.
 */
export const CODE_EDITOR_SHORTCUTS: ReadonlySet<WindowShortcutId> = new Set([
  "back",
  "findNext",
  "findPrevious",
  "focusLeftSide",
  "focusRightSide",
  "forward",
  "nextChat",
  "openShortcutGuide",
  "previousChat",
]);

/**
 * Second chords for a few of the window's commands, answered and left out of
 * the menu and the guide: each system's other way to the same thing, the
 * Mac's Safari tab chords, the Finder's Show Sidebar, Safari's and Chrome's
 * ⌘← and ⌘→ for Back and Forward, and the Ctrl+PageDown, F5 and Ctrl+F4 that
 * browsers on Windows and Linux have. A side a chord is missing from has
 * none.
 */
export const WINDOW_SHORTCUT_ALIASES: {
  accelerator: { darwin?: string; default?: string };
  id: WindowShortcutId;
}[] = [
  {
    accelerator: { darwin: "CmdOrCtrl+Shift+]", default: "Ctrl+PageDown" },
    id: "nextTab",
  },
  {
    accelerator: { darwin: "CmdOrCtrl+Shift+[", default: "Ctrl+PageUp" },
    id: "previousTab",
  },
  { accelerator: { default: "F5" }, id: "reloadPage" },
  { accelerator: { darwin: "Control+Command+S" }, id: "toggleSidebar" },
  { accelerator: { darwin: "CmdOrCtrl+Left" }, id: "back" },
  { accelerator: { darwin: "CmdOrCtrl+Right" }, id: "forward" },
  { accelerator: { default: "F3" }, id: "findNext" },
  { accelerator: { default: "Shift+F3" }, id: "findPrevious" },
  { accelerator: { default: "Ctrl+F4" }, id: "closeTab" },
];

/**
 * The window's chords that its menu answers without the renderer: a tab by
 * its place, closing the window, quitting, zoom, and full screen. The menus
 * read their keys from here, and the shortcut guide lists them.
 */
export const WINDOW_MENU_SHORTCUTS = {
  actualSize: {
    accelerator: "CmdOrCtrl+0",
    inPage: "page",
    label: "Actual Size",
  },
  // Close Tab Group's chord with Control on a Mac, since that one takes
  // Shift+Cmd+W; elsewhere the system's own Alt+F4.
  closeWindow: {
    accelerator: { darwin: "Control+Shift+Command+W", default: "Alt+F4" },
    inPage: "app",
    label: "Close Window",
  },
  // Stands for nine chords, one per sidebar row, which the menu spells out
  // itself: Control on a Mac, beside Command's tabs, and Alt elsewhere, where
  // Ctrl is the tab key. macOS gives Control and a number to Spaces only for
  // someone who turned those shortcuts on.
  groupByPlace: {
    accelerator: { darwin: "Control+1…9", default: "Alt+1…9" },
    inPage: "app",
    label: "Tab Group 1 to 9",
  },
  lastTab: {
    accelerator: "CmdOrCtrl+9",
    inPage: "app-always",
    label: "Last Tab",
  },
  // Cmd+N is a new tab group, so a window takes Shift, as it does in a
  // code editor and in Notion.
  newWindow: {
    accelerator: "Shift+CmdOrCtrl+N",
    inPage: "app",
    label: "New Window",
  },
  // No chord on Windows, as Electron's quit role leaves it: Alt+F4 is how an
  // app closes there, and Ctrl+Q sits beside Ctrl+W and Tab.
  quit: {
    accelerator: "CmdOrCtrl+Q",
    inPage: "app-always",
    label: "Quit",
    noChordOnWindows: true,
  },
  // Stands for eight chords, one per tab, which the menu spells out itself;
  // written the way the guide reads it.
  tabByPlace: {
    accelerator: "CmdOrCtrl+1…8",
    inPage: "app-always",
    label: "Tab 1 to 8",
  },
  toggleFullScreen: {
    accelerator: { darwin: "Control+Command+F", default: "F11" },
    inPage: "page",
    label: "Toggle Full Screen",
  },
  // Ctrl+= off the Mac, the key pressed there, where the plus sign takes
  // Shift; the Mac writes the chord as ⌘+.
  zoomIn: {
    accelerator: { darwin: "CmdOrCtrl+Plus", default: "CmdOrCtrl+=" },
    inPage: "page",
    label: "Zoom In",
  },
  zoomOut: { accelerator: "CmdOrCtrl+-", inPage: "page", label: "Zoom Out" },
} as const satisfies Record<
  string,
  {
    accelerator: ShortcutAccelerator;
    inPage: InPage;
    label: string;
    noChordOnWindows?: true;
  }
>;

export type WindowMenuShortcutId = keyof typeof WINDOW_MENU_SHORTCUTS;
