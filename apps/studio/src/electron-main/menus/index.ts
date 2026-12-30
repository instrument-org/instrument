import { whenChatListRead } from "@/electron-main/lib/launch-list-read";
import { offerNewWindowTask } from "@/electron-main/lib/new-window-task";
import { isSetupUp } from "@/electron-main/lib/setup-state";
import { askToSkipSetup, canSkipSetup } from "@/electron-main/lib/skip-setup";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  askWindow,
  canMergeWindows,
  canReopenClosedAppWindow,
  getAppWindow,
  getAppWindows,
  isAppWindow,
  mergeAllWindows,
  openAppNewScheduledChat,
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
import { createAppWindowMenu } from "./app-window";
import { createOtherWindowMenu } from "./other-window";
import { createMenuRebuilder } from "./rebuild-menu";
import {
  isMenuItemAnswered,
  menuActionsOf,
  onCommandsAnswered,
  recentlyClosedOf,
} from "./surface-answers";
import { drawMenuSymbols } from "./symbol";
import { setMenuUpdateReady } from "./utils";

const applicationMenu = createMenuRebuilder({
  apply: (template: MenuItemConstructorOptions[]) => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    publisher.publish("menu.updated", null);
  },
  read: readApplicationMenu,
});

export function createApplicationMenu(): void {
  applicationMenu.now();
  // Drawing the rows' symbols holds the main thread long enough to put off
  // the first window's page, so they come once that shows its list.
  void whenChatListRead().then(() => {
    drawMenuSymbols();
    applicationMenu.soon();
  });

  app.on("browser-window-focus", () => {
    applicationMenu.soon();
  });
  app.on("browser-window-blur", () => {
    applicationMenu.soon();
  });

  void publisher.subscribe("window.focus-changed", () => {
    applicationMenu.soon();
  });

  void publisher.subscribe("preferences.updated", () => {
    applicationMenu.soon();
  });

  void publisher.subscribe("setup.updated", () => {
    applicationMenu.soon();
  });

  // Find, Print, Info and the rest gray out where the focused window's side
  // with the keyboard has nothing to act on.
  onCommandsAnswered((webContentsId) => {
    const window = BrowserWindow.getFocusedWindow() ?? getAppWindow();
    if (window?.webContents.id === webContentsId) {
      applicationMenu.soon();
    }
  });

  // Only when what it offers changes: a window's title changes as its tabs do.
  let offered = "";
  void publisher.subscribe("windows.changed", () => {
    const now = JSON.stringify([canMergeWindows(), canReopenClosedAppWindow()]);
    if (now !== offered) {
      offered = now;
      applicationMenu.soon();
    }
  });

  // The Dock lists the windows itself; what it adds is one more.
  app.dock?.setMenu(
    Menu.buildFromTemplate([
      {
        click: () => {
          openNewAppWindow();
        },
        label: "New Window",
      },
    ]),
  );
  offerNewWindowTask();

  void publisher.subscribe("updates.status", ({ status }) => {
    if (setMenuUpdateReady(status.type === "downloaded")) {
      applicationMenu.soon();
    }
  });
}

/**
 * The app window's menu while it or nothing is focused: with no window
 * focused on macOS, the menu bar still belongs to the app. While setup is up
 * the app behind it is out of reach, so the menu is the minimal one.
 */
function readApplicationMenu(): {
  key: string;
  made: MenuItemConstructorOptions[];
} {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const openWindows = getAppWindows().toSorted((a, b) => a.id - b.id);
  const recentlyClosed = recentlyClosedOf(focusedWindow ?? getAppWindow());
  const template: MenuItemConstructorOptions[] = [
    ...((focusedWindow && !isAppWindow(focusedWindow)) || isSetupUp()
      ? createOtherWindowMenu({
          skipSetup: canSkipSetup()
            ? () => {
                void askToSkipSetup();
              }
            : undefined,
        })
      : createAppWindowMenu({
          canMerge: canMergeWindows(),
          canReopenClosed: canReopenClosedAppWindow(),
          // The window in front when none is focused, as one held off
          // screen is: its items show what it would act on.
          isAnswered: (id) =>
            isMenuItemAnswered(focusedWindow ?? getAppWindow(), id),
          mergeAll: mergeAllWindows,
          offered: menuActionsOf(focusedWindow ?? getAppWindow()),
          openHelp: () => {
            openAppScreen(SCREENS.help.href);
          },
          openWindows: openWindows.map((window) => ({
            focus: () => {
              window.show();
              window.focus();
            },
            isFocused: window === focusedWindow,
            title: window.getTitle(),
          })),
          recentlyClosed,
          reopenEntry: (entry) => {
            const window = focusedWindow ?? getAppWindow();
            if (window) {
              askWindow(window, { entry, type: "reopenClosed" });
            }
          },
          openNew: openNewAppWindow,
          openNewScheduledChat: openAppNewScheduledChat,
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

  return {
    // The rows as they read, and what their clicks act on. An icon goes with
    // its row's label, and is an image that says nothing here but that it
    // is there.
    key: JSON.stringify(
      [
        template,
        focusedWindow?.id,
        openWindows.map(({ id }) => id),
        recentlyClosed,
      ],
      (name, value: unknown) => (name === "icon" ? true : value),
    ),
    made: template,
  };
}
