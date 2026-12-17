import { offerNewWindowTask } from "@/electron-main/lib/new-window-task";
import { isSetupUp } from "@/electron-main/lib/setup-state";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  askWindow,
  canMergeWindows,
  canReopenClosedAppWindow,
  getAppWindow,
  getAppWindows,
  isAppWindow,
  isPrivateWindow,
  mergeAllWindows,
  openAppScreen,
  openNewAppWindow,
  reopenClosedAppWindow,
  reopenLastClosedWindow,
} from "@/electron-main/windows/app-window";
import {
  app,
  BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
} from "electron";

import { SCREENS } from "@/shared/instrument-screens";
import { type WindowShortcutId } from "@/shared/window-shortcuts";
import { createAppWindowMenu } from "./app-window";
import { createOtherWindowMenu } from "./other-window";
import {
  isMenuItemAnswered,
  menuActionsOf,
  onCommandsAnswered,
  recentlyClosedOf,
} from "./surface-answers";
import { setMenuUpdateReady } from "./utils";

export function createApplicationMenu(): void {
  updateApplicationMenu();

  app.on("browser-window-focus", () => {
    updateApplicationMenu();
  });
  app.on("browser-window-blur", () => {
    updateApplicationMenu();
  });

  void publisher.subscribe("window.focus-changed", () => {
    updateApplicationMenu();
  });

  void publisher.subscribe("preferences.updated", () => {
    updateApplicationMenu();
  });

  void publisher.subscribe("setup.updated", () => {
    updateApplicationMenu();
  });

  // Find, Print, Info and the rest gray out where the focused window's side
  // with the keyboard has nothing to act on.
  onCommandsAnswered((webContentsId) => {
    const window = BrowserWindow.getFocusedWindow() ?? getAppWindow();
    if (window?.webContents.id === webContentsId) {
      updateApplicationMenu();
    }
  });

  // Only when what it offers changes: a window's title changes as its tabs do.
  let offered = "";
  void publisher.subscribe("windows.changed", () => {
    const now = JSON.stringify([canMergeWindows(), canReopenClosedAppWindow()]);
    if (now !== offered) {
      offered = now;
      updateApplicationMenu();
    }
  });

  // The Dock lists the windows itself; what it adds is one more, of
  // either kind.
  app.dock?.setMenu(
    Menu.buildFromTemplate([
      {
        click: () => {
          openNewAppWindow();
        },
        label: "New Window",
      },
      {
        click: () => {
          openNewAppWindow([], { isPrivate: true });
        },
        label: "New Private Window",
      },
    ]),
  );
  offerNewWindowTask();

  void publisher.subscribe("updates.status", ({ status }) => {
    if (setMenuUpdateReady(status.type === "downloaded")) {
      updateApplicationMenu();
    }
  });
}

/**
 * What a private window offers none of, as an Incognito window shows no
 * history: History's page and the search over every chat.
 */
const NOT_IN_PRIVATE: ReadonlySet<WindowShortcutId | undefined> = new Set([
  "searchChats",
  "showActivity",
]);

/**
 * The app window's menu while it or nothing is focused: with no window
 * focused on macOS, the menu bar still belongs to the app. While setup is up
 * the app behind it is out of reach, so the menu is the minimal one.
 */
function updateApplicationMenu(): void {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  // A private window brings nothing back, as an Incognito window has no tab
  // restore.
  const isPrivateFocused =
    focusedWindow !== null && isPrivateWindow(focusedWindow);
  const template: MenuItemConstructorOptions[] = [
    ...((focusedWindow && !isAppWindow(focusedWindow)) || isSetupUp()
      ? createOtherWindowMenu()
      : createAppWindowMenu({
          canMerge: canMergeWindows(),
          canReopenClosed: !isPrivateFocused && canReopenClosedAppWindow(),
          // The window in front when none is focused, as one held off
          // screen is: its items show what it would act on.
          isAnswered: (id) =>
            !(isPrivateFocused && NOT_IN_PRIVATE.has(id)) &&
            isMenuItemAnswered(focusedWindow ?? getAppWindow(), id),
          mergeAll: mergeAllWindows,
          offered: menuActionsOf(focusedWindow ?? getAppWindow()),
          openHelp: () => {
            openAppScreen(SCREENS.help.href);
          },
          openWindows: getAppWindows()
            .toSorted((a, b) => a.id - b.id)
            .map((window) => ({
              focus: () => {
                window.show();
                window.focus();
              },
              isFocused: window === focusedWindow,
              title: window.getTitle(),
            })),
          recentlyClosed: recentlyClosedOf(focusedWindow ?? getAppWindow()),
          reopenEntry: (entry) => {
            const window = focusedWindow ?? getAppWindow();
            if (window) {
              askWindow(window, { entry, type: "reopenClosed" });
            }
          },
          openNew: () => {
            openNewAppWindow();
          },
          openNewPrivate: () => {
            openNewAppWindow([], { isPrivate: true });
          },
          openNewWithChat: () => {
            const window = openNewAppWindow();
            if (window) {
              askWindow(window, { type: "openNewChat" });
            }
          },
          // Not the function itself: a menu click passes it the menu item.
          reopenClosed: () => {
            reopenClosedAppWindow();
          },
          reopenClosedWindow: () => {
            reopenLastClosedWindow();
          },
        })),
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  publisher.publish("menu.updated", null);
}
