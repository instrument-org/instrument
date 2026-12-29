import { SHORTCUT_ENTRIES, type ShortcutAccelerator } from "@/shared/shortcuts";
import {
  WINDOW_MENU_SHORTCUTS,
  WINDOW_SHORTCUTS,
  type WindowMenuShortcutId,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";

export type ShortcutGuideGroup =
  | "Developer"
  | "Files"
  | "General"
  | "Pages"
  | "Tab Groups"
  | "Tabs"
  | "View";

/** The order the guide draws its sections in. */
export const SHORTCUT_GUIDE_GROUPS: ShortcutGuideGroup[] = [
  "General",
  "Tab Groups",
  "Files",
  "Tabs",
  "Pages",
  "View",
  "Developer",
];

export interface ShortcutGuideEntry {
  accelerator: ShortcutAccelerator;
  group: ShortcutGuideGroup;
  id: string;
  label: string;
  /** Bound on a Mac and Linux only. */
  noChordOnWindows?: true;
}

/**
 * Where each of the window's chords sits in the guide. Typed against both
 * tables, so a chord added to either one does not build until it is placed.
 */
const WINDOW_GROUPS: Record<
  WindowMenuShortcutId | WindowShortcutId,
  ShortcutGuideGroup
> = {
  actualSize: "View",
  allTabs: "Tab Groups",
  back: "Pages",
  bookmarkAllTabs: "Pages",
  archiveChat: "General",
  bookmarkTab: "Pages",
  closeGroup: "Tab Groups",
  closeSplit: "Tabs",
  closeTab: "Tabs",
  closeWindow: "General",
  chooseModel: "General",
  commandMenu: "General",
  dictate: "General",
  fileInfo: "Files",
  findInPage: "General",
  findNext: "General",
  findPrevious: "General",
  focusLeftSide: "Tabs",
  focusRightSide: "Tabs",
  forward: "Pages",
  groupByPlace: "Tab Groups",
  hardReload: "Pages",
  lastTab: "Tabs",
  markUnread: "General",
  newChat: "General",
  newTab: "Tabs",
  newTabInSplit: "Tabs",
  newWindow: "General",
  nextChat: "Tab Groups",
  nextTab: "Tabs",
  openShortcutGuide: "General",
  previousChat: "Tab Groups",
  previousTab: "Tabs",
  printPage: "Pages",
  quit: "General",
  reloadPage: "Pages",
  reopenTab: "Tabs",
  savePage: "Pages",
  search: "General",
  searchChats: "General",
  showActivity: "General",
  showBookmarks: "General",
  tabByPlace: "Tabs",
  toggleFullScreen: "View",
  toggleSidebar: "Tab Groups",
  toggleSidePanel: "View",
  viewSource: "Pages",
  zoomIn: "View",
  zoomOut: "View",
};

const WINDOW_CHORDS: Record<
  WindowMenuShortcutId | WindowShortcutId,
  { accelerator: ShortcutAccelerator; label: string; noChordOnWindows?: true }
> = { ...WINDOW_SHORTCUTS, ...WINDOW_MENU_SHORTCUTS };

/**
 * The composer's own chord: pastes the clipboard's text into the words as
 * they are, however long, where a long paste would otherwise fold into a
 * token or become an attachment. Answered by the prompt editor, not a menu or
 * the window.
 */
const PASTE_AS_TEXT = {
  accelerator: "CmdOrCtrl+Shift+V",
  label: "Paste as Text",
} as const;

/**
 * Stops a running chat, as its Stop button does, while the keyboard is in
 * that chat and nothing in it (a menu, a field, a find) takes Escape first.
 * Answered by the chat (`task/chat.tsx`), not a menu or the window.
 */
export const STOP_CHAT = {
  accelerator: "Escape",
  label: "Stop Chat",
} as const;

/**
 * Searches the web for the words in a new tab's box, where Return sends them.
 * Answered by the new tab (`new-chat-view.tsx`), not a menu or the window.
 */
const NEW_TAB_SEARCH = {
  accelerator: "CmdOrCtrl+Enter",
  label: "Search the Web from New Tab",
} as const;

/**
 * The arrow keys through a chat's messages: Up from the empty box goes to
 * the last message, and Down from the last back to the box. Answered by the
 * box and the transcript (`message-keys.tsx`), not a menu or the window.
 */
const MESSAGE_KEYS: ShortcutGuideEntry[] = [
  {
    accelerator: "Up",
    group: "General",
    id: "previousMessage",
    label: "Previous Message",
  },
  {
    accelerator: "Down",
    group: "General",
    id: "nextMessage",
    label: "Next Message",
  },
];

/**
 * The keys of the preview beside a folder's List, which the folder answers while it
 * has the keyboard (`computer-page.tsx`), not a menu or the window.
 */
const LIST_KEYS: ShortcutGuideEntry[] = [
  {
    accelerator: "Right",
    group: "Files",
    id: "pageForward",
    label: "Forward in Page",
  },
  {
    accelerator: "Left",
    group: "Files",
    id: "pageBack",
    label: "Back in Page",
  },
  {
    accelerator: "Space",
    group: "Files",
    id: "pageScroll",
    label: "Scroll File",
  },
  {
    accelerator: "Escape",
    group: "Files",
    id: "pageClose",
    label: "Close Page Dialog",
  },
];

/**
 * What a picture holding the keyboard does with the window's zoom chords and
 * the arrows (`use-image-panzoom.ts`).
 */
const PICTURE_KEYS: ShortcutGuideEntry[] = [
  {
    accelerator: WINDOW_MENU_SHORTCUTS.zoomIn.accelerator,
    group: "Files",
    id: "pictureZoomIn",
    label: "Zoom In on Picture",
  },
  {
    accelerator: WINDOW_MENU_SHORTCUTS.zoomOut.accelerator,
    group: "Files",
    id: "pictureZoomOut",
    label: "Zoom Out of Picture",
  },
  {
    accelerator: WINDOW_MENU_SHORTCUTS.actualSize.accelerator,
    group: "Files",
    id: "pictureFit",
    label: "Fit Picture",
  },
  {
    accelerator: "↑↓←→",
    group: "Files",
    id: "picturePan",
    label: "Move Around Zoomed Picture",
  },
];

/**
 * Every chord the app window answers to, read off the tables the menus and
 * key binders are built from, so the guide cannot list a chord the window
 * lacks or miss one it has. Key order carries no meaning; the guide orders
 * rows itself.
 */
export const SHORTCUT_GUIDE_ENTRIES: ShortcutGuideEntry[] = [
  { ...PASTE_AS_TEXT, group: "General", id: "pasteAsText" },
  { ...STOP_CHAT, group: "General", id: "stopChat" },
  { ...NEW_TAB_SEARCH, group: "Tabs", id: "newTabSearch" },
  ...MESSAGE_KEYS,
  ...LIST_KEYS,
  ...PICTURE_KEYS,
  ...Object.entries(WINDOW_CHORDS).map(
    ([id, { accelerator, label, noChordOnWindows }]) => ({
      accelerator,
      ...(noChordOnWindows && { noChordOnWindows }),
      // `Object.entries` widens the keys to `string`; they are the tables' ids.
      group: WINDOW_GROUPS[id as WindowMenuShortcutId | WindowShortcutId],
      id,
      label,
    }),
  ),
  ...SHORTCUT_ENTRIES.map(({ descriptor, id }) => ({
    accelerator: descriptor.accelerator,
    group: descriptor.group,
    id,
    label: descriptor.label,
  })),
];
