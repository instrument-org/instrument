import { logger } from "@/electron-main/lib/electron-logger";
import { isQuitApproved, requestQuitByPerson } from "@/electron-main/lib/quit";
import { followHost } from "@/electron-main/lib/follow-host";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { countScheduledHere } from "@/electron-main/schedules/scheduled-here";
import { getMachineState } from "@/electron-main/stores/machine/state";
import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
} from "@/electron-main/stores/workspace/preferences";
import {
  getAppWindows,
  openAppNewChat,
  openAppNewScheduledChat,
  openAppScreen,
} from "@/electron-main/windows/app-window";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import {
  isHeldOffScreen,
  keepsOffScreen,
  showHeldWindows,
} from "@/electron-main/windows/on-screen";
import { OS_CONVENTIONS, osOf } from "@/shared/os-conventions";
import { APP_FLAVOR, APP_NAME } from "@instrument-org/shared";
import {
  type Chat,
  type ChatId,
  type DeviceId,
} from "@instrument-org/workspace/electron";
import {
  app,
  BrowserWindow,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
  nativeImage,
  nativeTheme,
  Notification,
  Tray,
} from "electron";

import askBlack from "../../../resources/menu-bar/ask-black.png?asset";
import askBlack2x from "../../../resources/menu-bar/ask-black@2x.png?asset";
import askWhite from "../../../resources/menu-bar/ask-white.png?asset";
import askWhite2x from "../../../resources/menu-bar/ask-white@2x.png?asset";
import clockBlack from "../../../resources/menu-bar/clock-black.png?asset";
import clockBlack2x from "../../../resources/menu-bar/clock-black@2x.png?asset";
import clockWhite from "../../../resources/menu-bar/clock-white.png?asset";
import clockWhite2x from "../../../resources/menu-bar/clock-white@2x.png?asset";
import idleBlack from "../../../resources/menu-bar/idle-black.png?asset";
import idleBlack2x from "../../../resources/menu-bar/idle-black@2x.png?asset";
import idleWhite from "../../../resources/menu-bar/idle-white.png?asset";
import idleWhite2x from "../../../resources/menu-bar/idle-white@2x.png?asset";
import workingBlack from "../../../resources/menu-bar/working-black.png?asset";
import workingBlack2x from "../../../resources/menu-bar/working-black@2x.png?asset";
import workingWhite from "../../../resources/menu-bar/working-white.png?asset";
import workingWhite2x from "../../../resources/menu-bar/working-white@2x.png?asset";

import { keepsRunning, mayRunInBackground } from "./keeps-running";
import { opensAtLogin, setOpensAtLogin } from "./login-item";
import { trayGuidOf } from "./tray-guid";
import { trayHostPresent, watchTrayHost } from "./tray-host";
import {
  isTrayUp,
  setAppMenuQuit,
  setTrayHostCheck,
  setTrayHostShowing,
  setTrayUp,
} from "./tray-up";
import {
  type TrayIcon,
  type TraySchedules,
  type TraySection,
  trayView,
} from "./tray-view";

const log = logger.scope("tray");
const IS_MAC = process.platform === "darwin";
const IS_LINUX = process.platform === "linux";
const { trayQuit } = OS_CONVENTIONS[osOf(process.platform)];

/**
 * How long the Dock icon waits to go once the last window is gone: macOS
 * ignores a hide within a second of the last one, and a window that closes as
 * another opens should not flash the icon.
 */
const DOCK_HIDE_DELAY_MS = 1100;

/** How often a menu set ahead (Linux) is brought up to the time. */
const CLOCK_MS = 60_000;

const ICONS = {
  black: {
    ask: [askBlack, askBlack2x],
    idle: [idleBlack, idleBlack2x],
    working: [workingBlack, workingBlack2x],
  },
  white: {
    ask: [askWhite, askWhite2x],
    idle: [idleWhite, idleWhite2x],
    working: [workingWhite, workingWhite2x],
  },
} as const;

let tray: Tray | null = null;
let following: AbortController | null = null;
let hostWatch: ReturnType<typeof watchTrayHost> | null = null;
/** Reads the clock again for a menu set ahead, whose rows say when a chat runs next. */
let clockWatch: NodeJS.Timeout | undefined;
let chats: readonly Chat[] = [];
let shownMenu = "";
let shownIcon: TrayIcon | undefined;
let dockHide: NodeJS.Timeout | undefined;
let reveal: ((id: ChatId) => void) | undefined;
let here: DeviceId | undefined;

/** The names of the other computers scheduled chats run on, as each is read. */
const computerNames = new Map<DeviceId, string>();

/** Windows Quit put away to keep running, which Open Instrument brings back as they were. */
const hiddenByQuit = new Set<BrowserWindow>();

/** The still-running notice, kept reachable until it goes so its events stay alive. */
const liveNotices = new Set<Notification>();

/**
 * Whether the icon goes in the menu bar. An instance an agent drives off
 * screen keeps it out of the person's menu bar, as it keeps its windows off
 * their screen, unless the run asks for it (`STUDIO_DRIVE_TRAY=1`); its menu
 * is still there, held for the script like any menu it pops up.
 */
function showsIcon() {
  return !keepsOffScreen() || process.env.STUDIO_DRIVE_TRAY === "1";
}

/**
 * The icon for a state, in the color the bar it sits in needs. On a Mac the
 * plain icon is a template image, which the system tints for the menu bar;
 * one with a colored dot cannot be, so its glyph is black or white by the
 * system's appearance. Black or white on a Windows taskbar by its theme;
 * white on a Linux top bar. Loaded by path rather than by file name, since
 * the bundler renames assets.
 */
function iconFor(state: TrayIcon): NativeImage {
  const template = IS_MAC && state === "idle";
  const white =
    IS_LINUX ||
    (process.platform === "win32" &&
      nativeTheme.shouldUseDarkColorsForSystemIntegratedUI) ||
    (IS_MAC && !template && nativeTheme.shouldUseDarkColors);
  const [oneX, twoX] = ICONS[white ? "white" : "black"][state];
  const image = nativeImage.createFromPath(oneX);
  image.addRepresentation({
    buffer: nativeImage.createFromPath(twoX).toPNG(),
    scaleFactor: 2,
  });
  image.setTemplateImage(template);
  return image;
}

/**
 * The clock a scheduled chat shows in the app, for its rows in the menu: a
 * template image on a Mac, which the menu tints for light and dark, and
 * black or white elsewhere by the theme.
 */
function clockIcon(): NativeImage {
  const [oneX, twoX] =
    !IS_MAC && nativeTheme.shouldUseDarkColors
      ? [clockWhite, clockWhite2x]
      : [clockBlack, clockBlack2x];
  const image = nativeImage.createFromPath(oneX);
  image.addRepresentation({
    buffer: nativeImage.createFromPath(twoX).toPNG(),
    scaleFactor: 2,
  });
  image.setTemplateImage(IS_MAC);
  return image;
}

/** A section's name: a header where the Mac draws one, a dimmed row elsewhere. */
function heading(label: string): MenuItemConstructorOptions {
  const macMajor = Number(process.getSystemVersion().split(".")[0]);
  return IS_MAC && macMajor >= 14
    ? { label, type: "header" }
    : { enabled: false, label };
}

function sectionRows(section: TraySection): MenuItemConstructorOptions[] {
  return [
    heading(section.label),
    ...section.chats.map(
      (chat): MenuItemConstructorOptions => ({
        click: () => {
          comeBack();
          reveal?.(chat.id);
          comeForward();
        },
        // Only the Mac draws a second line under a menu row; elsewhere a
        // scheduled chat's next run follows its title on the row itself.
        label:
          !IS_MAC && section.label === "Scheduled" && chat.line !== undefined
            ? `${chat.title} · ${chat.line}`
            : chat.title,
        ...(IS_MAC && chat.line !== undefined && { sublabel: chat.line }),
        ...(section.label === "Scheduled" && { icon: clockIcon() }),
      }),
    ),
    ...(section.label === "Scheduled"
      ? [
          {
            click: () => {
              comeBack();
              openAppScreen("/chat-list?place=scheduled");
              comeForward();
            },
            label: IS_MAC ? "All Scheduled Chats…" : "All Scheduled Chats",
          },
        ]
      : section.more > 0
        ? [
            {
              click: openInstrument,
              label: `${section.more.toString()} more…`,
            },
          ]
        : []),
  ];
}

function buildMenu(summary: string, sections: TraySection[]): Menu {
  return Menu.buildFromTemplate([
    { enabled: false, label: summary },
    ...(sections.length > 0
      ? [{ type: "separator" } as const, ...sections.flatMap(sectionRows)]
      : []),
    { type: "separator" },
    {
      click: () => {
        comeBack();
        openAppNewChat();
        comeForward();
      },
      label: "New Chat",
    },
    ...(getWorkspaceFeatures().scheduled_chats
      ? [
          {
            click: () => {
              comeBack();
              openAppNewScheduledChat();
              comeForward();
            },
            label: IS_MAC ? "New Scheduled Chat…" : "New Scheduled Chat",
          },
        ]
      : []),
    { click: openInstrument, label: `Open ${APP_NAME}` },
    {
      click: () => {
        comeBack();
        openAppScreen("/settings");
        comeForward();
      },
      label: IS_MAC ? "Settings…" : "Settings",
    },
    { type: "separator" },
    {
      click: () => {
        // A question the quit asks comes up in front, as it would from the
        // app menu.
        comeForward();
        void requestQuitByPerson();
      },
      label: `Quit ${APP_NAME}`,
    },
  ]);
}

/**
 * What the menu reads of scheduled chats while they are switched on: this
 * computer, the names of the others as they come in, and the time now.
 */
function schedules(): TraySchedules | undefined {
  if (here === undefined || !getWorkspaceFeatures().scheduled_chats) {
    return undefined;
  }
  return {
    here,
    nameOf: (device) => computerNames.get(device) || undefined,
    now: Date.now(),
  };
}

/** How many chats this computer runs on a schedule, while scheduled chats are switched on. */
function scheduledHere(): number {
  return here !== undefined && schedules() !== undefined
    ? countScheduledHere(chats, here, Date.now())
    : 0;
}

/** The menu for the chats as they stand. */
function currentMenu(): Menu {
  const { sections, summary } = trayView(chats, schedules());
  return buildMenu(summary, sections);
}

/**
 * Opens the menu from the icon. In an instance held off screen it is held
 * for the script, as any menu the app pops up there is.
 */
function openMenu() {
  if (keepsOffScreen()) {
    currentMenu().popup();
    return;
  }
  tray?.popUpContextMenu(currentMenu());
}

/**
 * Brings the icon up to the chats as they stand, and on Linux the menu too.
 * Elsewhere the menu is built as it opens (`openMenu`).
 */
function refresh() {
  if (!tray || tray.isDestroyed()) {
    return;
  }
  const { icon, sections, summary } = trayView(chats, schedules());
  if (icon !== shownIcon) {
    shownIcon = icon;
    tray.setImage(iconFor(icon));
  }
  if (!IS_LINUX) {
    return;
  }
  // Rebuilt only when a row would change: a scheduled chat's says when it runs
  // next, and the others show no step.
  const menu = JSON.stringify([
    summary,
    sections.map((each) => ({
      ...each,
      chats: each.chats.map(({ id, line, title }) =>
        each.label === "Scheduled" ? { id, line, title } : { id, title },
      ),
    })),
  ]);
  if (menu !== shownMenu) {
    shownMenu = menu;
    tray.setContextMenu(buildMenu(summary, sections));
  }
}

/**
 * Follows the chat list for the icon and the menu, whole again on each run
 * of the workspace's host process, until `signal` stops it.
 */
function followChats(signal: AbortSignal) {
  followHost(
    (host, opened) =>
      host.internal.tray.liveChatList(undefined, { signal: opened }),
    {
      each: (list) => {
        chats = list;
        readComputerNames();
        refresh();
      },
      signal,
      what: "the chats for the menu bar icon",
    },
  );
}

/** Reads the name of each other computer a scheduled chat runs on, once. */
function readComputerNames() {
  for (const chat of chats) {
    const device = chat.schedule?.runsOn;
    if (device === undefined || device === here || computerNames.has(device)) {
      continue;
    }
    // Empty while it is read, so it is read once.
    computerNames.set(device, "");
    hostClient()
      .internal.tray.computerName({ device })
      .then(
        (name) => {
          computerNames.set(device, name);
          refresh();
        },
        (error: unknown) => {
          computerNames.delete(device);
          log.warn(`Could not read the name of ${device}`, error);
        },
      );
  }
}

function showTray() {
  if (following) {
    return;
  }
  setTrayUp(true);
  following = new AbortController();
  followChats(following.signal);
  if (!IS_LINUX) {
    makeIcon();
    return;
  }
  // Made only once the desktop has a host to show it in (`watchTrayHost`).
  setTrayHostShowing(false);
  const watch = watchTrayHost({
    isPresent: () => trayHostPresent(),
    onFound: makeIcon,
    setShowing: setTrayHostShowing,
  });
  hostWatch = watch;
  setTrayHostCheck(watch.check);
  clockWatch = setInterval(refresh, CLOCK_MS);
  clockWatch.unref();
  void watch.check();
}

/** Puts the icon up, once. */
function makeIcon() {
  if (!following || !showsIcon() || (tray && !tray.isDestroyed())) {
    return;
  }
  const guid = trayGuidOf(process.platform, APP_FLAVOR);
  tray =
    guid === undefined
      ? new Tray(iconFor("idle"))
      : new Tray(iconFor("idle"), guid);
  tray.setToolTip(app.getName());
  shownIcon = "idle";
  shownMenu = "";
  // On macOS and Windows the menu is built as it opens, so it is never
  // stale and never changes under the pointer; either click opens it, as
  // other tray menus on Windows do. Linux shows only a menu set ahead
  // (`refresh`).
  if (!IS_LINUX) {
    tray.on("click", openMenu);
    tray.on("right-click", openMenu);
  }
  refresh();
}

function hideTray() {
  following?.abort();
  following = null;
  hostWatch?.stop();
  hostWatch = null;
  clearInterval(clockWatch);
  clockWatch = undefined;
  setTrayHostCheck(undefined);
  setTrayHostShowing(true);
  tray?.destroy();
  tray = null;
  setTrayUp(false);
}

/**
 * Whether a window of the app's is up for the person: shown, or minimized
 * in the Dock or the taskbar. One held off screen counts only in an instance
 * an agent drives, whose windows are all held; one held at a launch from
 * login waits for Open Instrument.
 */
function anyWindowUp() {
  return getAppWindows().some(
    (window) =>
      window.isVisible() ||
      window.isMinimized() ||
      (keepsOffScreen() && isHeldOffScreen(window)),
  );
}

function showDock() {
  clearTimeout(dockHide);
  dockHide = undefined;
  if (IS_MAC && !app.dock?.isVisible()) {
    void app.dock?.show();
  }
}

/**
 * On a Mac with the icon up, the Dock icon is there only while a window is:
 * with every window gone the app is its menu bar icon. Hidden with the rest
 * of the app (Cmd+H), the windows are still up.
 */
function syncDock() {
  if (!IS_MAC) {
    return;
  }
  if (!isTrayUp()) {
    showDock();
    return;
  }
  if (anyWindowUp() || app.isHidden()) {
    showDock();
    return;
  }
  dockHide ??= setTimeout(() => {
    dockHide = undefined;
    if (isTrayUp() && !anyWindowUp() && !app.isHidden()) {
      app.dock?.hide();
    }
  }, DOCK_HIDE_DELAY_MS);
}

/**
 * Takes the Dock icon away at a launch whose windows wait off screen (one
 * at login, or a restart to update with none up) while the menu bar icon is
 * up. Never at any other launch, whose windows are on their way up.
 */
export function settleDock() {
  syncDock();
}

/**
 * Says once, the first time a close or a quit leaves the app running with
 * no window, that it is still running and how to quit it, so nobody takes
 * it for gone.
 */
function noteStillRunning() {
  if (
    !isTrayUp() ||
    anyWindowUp() ||
    (IS_MAC && app.isHidden()) ||
    isQuitApproved()
  ) {
    return;
  }
  log.info("Running behind the icon with no window");
  const scheduled = scheduledHere();
  // Said once more the first time something is scheduled here, which is
  // what keeping the app running is for.
  const shown =
    scheduled > 0
      ? "stillRunningScheduledNoticeShown"
      : "stillRunningNoticeShown";
  if (!Notification.isSupported() || getMachineState().get(shown) === true) {
    return;
  }
  const title = `${APP_NAME} is still running`;
  const body =
    scheduled > 0
      ? `${scheduled.toString()} ${scheduled === 1 ? "scheduled chat runs" : "scheduled chats run"} while it’s open. ${trayQuit}`
      : trayQuit;
  // An instance an agent drives logs the notice rather than putting it, or
  // the system's question about notifications, on the person's screen.
  if (keepsOffScreen()) {
    log.info(`Notice held off screen: ${title}. ${body}`);
    return;
  }
  getMachineState().set("stillRunningNoticeShown", true);
  getMachineState().set(shown, true);
  const notice = new Notification({ body, title });
  liveNotices.add(notice);
  const forget = () => {
    liveNotices.delete(notice);
  };
  notice.on("click", () => {
    forget();
    openInstrument();
  });
  notice.on("close", forget);
  notice.show();
}

/**
 * Puts back what the person left on screen before bringing the app back:
 * the Dock icon, windows waiting off screen since a launch from login, and
 * the windows Quit put away, the one in front last. Whether any came back.
 * An instance an agent drives keeps its windows off screen.
 */
function comeBack() {
  showDock();
  if (keepsOffScreen()) {
    return false;
  }
  if (showHeldWindows()) {
    return true;
  }
  const hidden = [...hiddenByQuit].filter((window) => !window.isDestroyed());
  hiddenByQuit.clear();
  for (const window of hidden) {
    window.show();
  }
  hidden.at(-1)?.focus();
  return hidden.length > 0;
}

/** Makes the app the one in front on a Mac, which a menu bar icon's menu does not. */
function comeForward() {
  if (IS_MAC && !keepsOffScreen()) {
    app.focus({ steal: true });
  }
}

/**
 * Brings the app back from its icon: the windows it put away as they were,
 * or the window in front, or a new one.
 */
function openInstrument() {
  if (!comeBack()) {
    ensureForegroundWindowVisible();
  }
  comeForward();
}

/**
 * What Cmd+Q does on a Mac with the icon up: the windows go away as they are
 * and the work keeps going behind the menu bar icon, whose Quit is the one
 * that stops it. A quit once the icon is off.
 */
function quitOrKeepRunning() {
  if (!isTrayUp()) {
    void requestQuitByPerson();
    return;
  }
  // The one in front last, so it comes back on top.
  for (const window of getAppWindows().toReversed()) {
    if (window.isVisible() || window.isMinimized()) {
      hiddenByQuit.add(window);
      window.hide();
    }
  }
  syncDock();
}

/** Follows a window's comings and goings for the Dock icon and the notice. */
function watchWindow(window: BrowserWindow) {
  const changed = () => {
    // A closed window is destroyed by the time it says so.
    if (window.isDestroyed() || window.isVisible()) {
      hiddenByQuit.delete(window);
    }
    syncDock();
  };
  const gone = () => {
    changed();
    noteStillRunning();
  };
  window.on("show", changed);
  window.on("hide", gone);
  window.on("closed", gone);
}

/**
 * Starts the menu bar icon (the tray icon off the Mac), which lists the
 * chats that need the person and those at work, starts a new chat, brings
 * the app back and quits it, and keeps the app running with its windows
 * gone: Cmd+Q on a Mac puts them away, and closing the last one leaves the
 * app running everywhere. Follows the setting and the Scheduled Chats
 * feature it comes with, so turning either off takes the icon away and brings back what Quit put away. Called once the workspace
 * has started, since the menu reads its chats.
 */
export function startTray({
  deviceId,
  revealChat,
}: {
  deviceId: DeviceId;
  revealChat: (id: ChatId) => void;
}) {
  here = deviceId;
  reveal = revealChat;
  setAppMenuQuit(
    IS_MAC
      ? quitOrKeepRunning
      : () => {
          void requestQuitByPerson();
        },
  );
  const apply = () => {
    if (keepsRunning()) {
      showTray();
    } else {
      hideTray();
      // Windows Quit put away come back rather than stay out of reach.
      if (hiddenByQuit.size > 0) {
        openInstrument();
      }
      showDock();
    }
  };
  const changed = () => {
    apply();
    syncDock();
  };
  getMachinePreferences().onDidChange("keepRunning", changed);
  let mayRun = mayRunInBackground();
  getWorkspacePreferences().onDidChange("features", () => {
    const may = mayRunInBackground();
    if (may === mayRun) {
      return;
    }
    mayRun = may;
    // Its switch goes with the feature, so what it set would be left with
    // nothing in the app to undo it.
    if (!may && opensAtLogin()) {
      setOpensAtLogin(false).catch((error: unknown) => {
        log.warn("Could not stop opening at login", error);
      });
    }
    changed();
  });
  nativeTheme.on("updated", () => {
    shownIcon = undefined;
    refresh();
  });
  for (const window of BrowserWindow.getAllWindows()) {
    watchWindow(window);
  }
  app.on("browser-window-created", (_event, window) => {
    watchWindow(window);
  });
  apply();
}
