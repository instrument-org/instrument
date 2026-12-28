/**
 * The app menu's own chords and the Developer menu's, as data. One entry feeds
 * the native menu (which projects it into a menu item) and the accelerator
 * binder in the main process, so the two cannot drift. The window's own
 * chords are `window-shortcuts.ts`.
 *
 * Descriptors are serializable on purpose, so a renderer can show a chord;
 * actions live beside the process that can perform them
 * (`electron-main/menus/shortcuts.ts`).
 */

/** Electron-shaped accelerator, or one per platform where the chords differ. */
export type ShortcutAccelerator = string | { darwin: string; default: string };

/**
 * Who answers a chord pressed while a web page has the keyboard. `page`: the
 * page first, and the menu what it leaves, as Chrome leaves ⌘B to an editor.
 * `app`: the app ahead of the page, except a page in full screen, which is
 * offered it first. `app-always`: the app, full screen too. `page-then-again`:
 * the page first, the menu what it leaves, and the app when the page took it
 * and it is pressed again (the Command Menu, `command-menu-in-page.ts`).
 * `page-then-app`: the page first, and the app as well when the page
 * swallowed it outside anything typed in and nothing on the page changed, as
 * Notion keeps ⌘B everywhere (`unused-page-chords.ts`).
 */
export type PageChordOwner =
  | "app"
  | "app-always"
  | "page"
  | "page-then-again"
  | "page-then-app";

/** A chord's owner in a page, or one per platform where they differ. */
export type InPage =
  | PageChordOwner
  | { darwin: PageChordOwner; default: PageChordOwner };

export interface ShortcutDescriptor {
  /** The chord the menu shows. */
  accelerator: ShortcutAccelerator;
  /**
   * The Developer group only appears in the menu in developer mode, so its
   * chords are only bound there.
   */
  group: "Developer" | "General";
  inPage: InPage;
  label: string;
}

export type ShortcutId = keyof typeof SHORTCUTS;

export const SHORTCUTS = {
  captureWindow: {
    accelerator: "CmdOrCtrl+Shift+2",
    group: "Developer",
    inPage: "page",
    label: "Capture Window",
  },
  reloadApp: {
    accelerator: "CmdOrCtrl+Shift+R",
    group: "Developer",
    inPage: "page",
    label: "Reload App",
  },
  settings: {
    accelerator: "CmdOrCtrl+,",
    group: "General",
    inPage: "app",
    label: "Settings…",
  },
  // Notion's chord for switching between light and dark.
  toggleTheme: {
    accelerator: "CmdOrCtrl+Shift+L",
    group: "Developer",
    inPage: "page",
    label: "Toggle Theme",
  },
} satisfies Record<string, ShortcutDescriptor>;

/**
 * The table as a list, for the consumers that walk every entry rather than
 * naming one. Key order is lint-sorted and carries no meaning.
 */
export const SHORTCUT_ENTRIES: {
  descriptor: ShortcutDescriptor;
  id: ShortcutId;
}[] = Object.entries(SHORTCUTS).map(([id, descriptor]) => ({
  descriptor,
  // `Object.entries` widens the keys to `string`; they are this table's ids.
  id: id as ShortcutId,
}));

export function resolveInPage(
  inPage: InPage,
  { isMac }: { isMac: boolean },
): PageChordOwner {
  if (typeof inPage === "string") {
    return inPage;
  }
  return isMac ? inPage.darwin : inPage.default;
}

export function resolveAccelerator(
  accelerator: ShortcutAccelerator,
  { isMac }: { isMac: boolean },
): string {
  if (typeof accelerator === "string") {
    return accelerator;
  }
  return isMac ? accelerator.darwin : accelerator.default;
}
