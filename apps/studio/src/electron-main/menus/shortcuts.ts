import {
  matchesAccelerator,
  parseAccelerator,
} from "@/electron-main/menus/match-accelerator";
import { appWindowIdOf } from "@/electron-main/windows/app-window-ids";
import { commandWindow } from "@/electron-main/windows/window-command";
import {
  getWorkspacePreferences,
  isDeveloperMode,
} from "@/electron-main/stores/workspace/preferences";
import {
  resolveAccelerator,
  resolveInPage,
  SHORTCUT_ENTRIES,
  type ShortcutAccelerator,
  type ShortcutDescriptor,
  type ShortcutId,
  SHORTCUTS,
} from "@/shared/shortcuts";
import {
  type BaseWindow,
  BrowserWindow,
  type Input,
  type MenuItemConstructorOptions,
  nativeTheme,
  type WebContents,
} from "electron";

const IS_MAC = process.platform === "darwin";

type ShortcutAction = (context: {
  /**
   * The window the chord fired against, which the native menu hands us as the
   * `BaseWindow` it might be (a menu accelerator can reach any window, not just
   * the ones we build web contents for).
   */
  focusedWindow?: BaseWindow;
}) => void;

/**
 * What each shortcut in the shared table does in the main process, so adding
 * a descriptor forces a decision here rather than silently landing a dead
 * chord.
 */
const SHORTCUT_ACTIONS: Record<ShortcutId, ShortcutAction> = {
  // The window takes its own picture, so it can hide the thumbnail first.
  captureWindow: ({ focusedWindow }) => {
    if (
      focusedWindow instanceof BrowserWindow &&
      appWindowIdOf(focusedWindow.webContents.id) !== undefined
    ) {
      commandWindow(focusedWindow, "takeCapture");
    }
  },
  reloadApp: ({ focusedWindow }) => {
    if (focusedWindow instanceof BrowserWindow) {
      focusedWindow.webContents.reload();
    }
  },
  settings: ({ focusedWindow }) => {
    const window =
      focusedWindow instanceof BrowserWindow
        ? focusedWindow
        : BrowserWindow.getAllWindows().find(
            (each) =>
              appWindowIdOf(each.webContents.id) !== undefined &&
              each.isVisible(),
          );
    if (window) {
      commandWindow(window, "openSettings");
    }
  },
  toggleTheme: () => {
    getWorkspacePreferences().set(
      "theme",
      nativeTheme.shouldUseDarkColors ? "light" : "dark",
    );
  },
};

/**
 * Runs the app's own chords from the raw key event, ahead of the page.
 *
 * A menu accelerator is a fallback, not a binding: Electron offers the native
 * menu only the key events web content left unhandled, so a chord that reaches
 * the app solely through its menu item is at the mercy of whatever has focus --
 * and in Studio that is the prompt editor almost all of the time. Every chord
 * the app owns is bound here so it fires on the key rather than on the page
 * declining it, and `preventDefault` suppresses the matching menu accelerator so
 * it still fires exactly once.
 *
 * The menu keeps its accelerators for display, and for the one case this can't
 * see: a focused browser guest is its own webContents, whose unhandled keys
 * reach the native menu without passing through here.
 *
 * `group` binds one group of the table alone, for a window whose other chords
 * are its own.
 */
export function bindShortcutAccelerators(
  webContents: WebContents,
  { group }: { group?: ShortcutDescriptor["group"] } = {},
) {
  const bound = SHORTCUT_ENTRIES.flatMap(({ descriptor, id }) => {
    const run = SHORTCUT_ACTIONS[id];
    if (group && descriptor.group !== group) {
      return [];
    }
    const chord = resolveMenuAccelerator(descriptor.accelerator);
    return parseAccelerator(chord, { isMac: IS_MAC })
      ? [{ chord, descriptor, run }]
      : [];
  });
  webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") {
      return;
    }
    const shortcut = bound.find(
      ({ chord, descriptor }) =>
        // The Developer group only appears in the menu in developer mode, so
        // its chords are only bound there.
        (descriptor.group !== "Developer" || isDeveloperMode()) &&
        matchesAccelerator(input, chord, { isMac: IS_MAC }),
    );
    if (!shortcut) {
      return;
    }
    event.preventDefault();
    shortcut.run({
      focusedWindow: BrowserWindow.fromWebContents(webContents) ?? undefined,
    });
  });
}

/**
 * Runs a chord a page with the keyboard was sent ahead of the page, when its
 * row's `inPage` takes it from pages: the menu would answer only the keys the
 * page left unhandled. Returns the chord's label when one was taken.
 */
export function runShortcutAheadOfPage(
  window: BrowserWindow,
  input: Input,
  { pageFullScreen }: { pageFullScreen: boolean },
): string | undefined {
  const pressed = SHORTCUT_ENTRIES.find(({ descriptor }) => {
    const inPage = resolveInPage(descriptor.inPage, { isMac: IS_MAC });
    return (
      (inPage === "app-always" || (inPage === "app" && !pageFullScreen)) &&
      matchesAccelerator(
        input,
        resolveMenuAccelerator(descriptor.accelerator),
        {
          isMac: IS_MAC,
        },
      )
    );
  });
  if (!pressed) {
    return undefined;
  }
  SHORTCUT_ACTIONS[pressed.id]({ focusedWindow: window });
  return pressed.descriptor.label;
}

/** Projects one table entry into a native menu item. */
export function shortcutMenuItem(id: ShortcutId): MenuItemConstructorOptions {
  const { accelerator, label } = SHORTCUTS[id];
  const run = SHORTCUT_ACTIONS[id];
  return {
    accelerator: resolveMenuAccelerator(accelerator),
    click: (_menuItem, focusedWindow) => {
      run({ focusedWindow });
    },
    label,
  };
}

function resolveMenuAccelerator(accelerator: ShortcutAccelerator) {
  return resolveAccelerator(accelerator, { isMac: IS_MAC });
}
