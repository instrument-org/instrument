import { systemDisplayLocale } from "@/electron-main/lib/system-country";
import { logger } from "@/electron-main/lib/electron-logger";
import { isQuitApproved, requestQuitByPerson } from "@/electron-main/lib/quit";
import { followHost } from "@/electron-main/lib/follow-host";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { onHostStoppedForGood } from "@/electron-main/lib/workspace-host-runs";
import { whenStartSettled } from "@/electron-main/lib/workspace-run";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { countScheduledHere } from "@/electron-main/schedules/scheduled-here";
import { getMachineState } from "@/electron-main/stores/machine/state";
import {
  getAppWindows,
  openAppNewScheduledChat,
  openAppScreen,
} from "@/electron-main/windows/app-window";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import {
  isHeldOffScreen,
  keepsOffScreen,
  showHeldWindows,
} from "@/electron-main/windows/on-screen";
import { type ChatNeed } from "@/shared/chat-need";
import { SCREENS } from "@/shared/instrument-screens";
import { OS_CONVENTIONS, osOf } from "@/shared/os-conventions";
import { APP_FLAVOR, APP_NAME } from "@instrument-org/shared";
import { type TrayChat } from "@instrument-org/workspace/chats";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type ChatId } from "@instrument-org/workspace/schemas";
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

import idleBlack from "../../../resources/menu-bar/idle-black.png?asset";
import idleBlack2x from "../../../resources/menu-bar/idle-black@2x.png?asset";
import idleWhite from "../../../resources/menu-bar/idle-white.png?asset";
import idleWhite2x from "../../../resources/menu-bar/idle-white@2x.png?asset";
import workingBlack from "../../../resources/menu-bar/working-black.png?asset";
import workingBlack2x from "../../../resources/menu-bar/working-black@2x.png?asset";
import workingWhite from "../../../resources/menu-bar/working-white.png?asset";
import workingWhite2x from "../../../resources/menu-bar/working-white@2x.png?asset";

import { createDockIcon } from "./dock-icon";
import { keepsRunning, onMayRunInBackgroundChange } from "./keeps-running";
import { createMenuAhead } from "./menu-ahead";
import { menuDot } from "./menu-dot";
import { trayGuidOf } from "./tray-guid";
import { trayHostPresent, watchTrayHost } from "./tray-host";
import {
  isTrayUp,
  isWorkingBehindIcon,
  setAppMenuQuit,
  setTrayHostCheck,
  setTrayHostShowing,
  setTrayUp,
} from "./tray-up";
import {
  chatsAfterRunEnded,
  type TrayIcon,
  type TraySchedules,
  type TraySection,
  trayView,
} from "./tray-view";

const log = logger.scope("tray");
const IS_MAC = process.platform === "darwin";
const IS_LINUX = process.platform === "linux";
const { trayQuit } = OS_CONVENTIONS[osOf(process.platform)];

/** How often a menu set ahead is brought up to the time. */
const CLOCK_MS = 60_000;

const ICONS = {
  black: {
    idle: [idleBlack, idleBlack2x],
    working: [workingBlack, workingBlack2x],
  },
  white: {
    idle: [idleWhite, idleWhite2x],
    working: [workingWhite, workingWhite2x],
  },
} as const;

let tray: Tray | null = null;
let following: AbortController | null = null;
let hostWatch: ReturnType<typeof watchTrayHost> | null = null;
/** Reads the clock again for a menu set ahead, whose rows say when a chat runs next. */
let clockWatch: NodeJS.Timeout | undefined;
let chats: readonly TrayChat[] = [];
let shownIcon: TrayIcon | undefined;
let reveal: ((id: ChatId) => void) | undefined;
let here: DeviceId | undefined;

/** The names of the other computers scheduled chats run on, as each is read. */
const computerNames = new Map<DeviceId, string>();

/** Whether the person has more than this computer, as last read. */
let hasOtherComputers = false;
let otherComputersReadAt = Number.NEGATIVE_INFINITY;

/** How often the menu asks again whether there is another computer. */
const OTHER_COMPUTERS_MS = 60_000;

/** Windows Quit put away to keep running, which Open Instrument brings back as they were. */
const hiddenByQuit = new Set<BrowserWindow>();

/** The notices put up here, each kept reachable until it goes so its events stay alive. */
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
 * The icon for a state, in the one color the bar it sits in needs. On a Mac
 * it is a template image, which the system tints for the menu bar. Black or
 * white on a Windows taskbar by its theme; white on a Linux top bar. Loaded by path rather than by file name, since
 * the bundler renames assets.
 */
function iconFor(state: TrayIcon): NativeImage {
  const white =
    IS_LINUX ||
    (process.platform === "win32" &&
      nativeTheme.shouldUseDarkColorsForSystemIntegratedUI);
  const [oneX, twoX] = ICONS[white ? "white" : "black"][state];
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

/** A row's dot, or the clear image that lines a row without one up with it, in the menu's theme. */
function dotFor(need: ChatNeed | undefined): NativeImage {
  return menuDot(need, nativeTheme.shouldUseDarkColors);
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
        // scheduled chat's line follows its title on the row itself.
        label:
          !IS_MAC && section.label === "Scheduled" && chat.line !== undefined
            ? `${chat.title} · ${chat.line}`
            : chat.title,
        ...(IS_MAC && chat.line !== undefined && { sublabel: chat.line }),
        ...(chat.dot && { icon: dotFor(chat.dot) }),
      }),
    ),
    ...(section.label === "Scheduled"
      ? [
          {
            click: () => {
              comeBack();
              openAppScreen(SCREENS.scheduled.href);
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

function buildMenu(sections: TraySection[]): Menu {
  const rows: MenuItemConstructorOptions[] = [
    ...(sections.length > 0
      ? [...sections.flatMap(sectionRows), { type: "separator" } as const]
      : []),
    {
      click: () => {
        comeBack();
        openAppNewScheduledChat();
        comeForward();
      },
      label: IS_MAC ? "New Scheduled Chat…" : "New Scheduled Chat",
    },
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
  ];
  const hasDots = sections.some(({ chats: listed }) =>
    listed.some(({ dot }) => dot !== undefined),
  );
  return Menu.buildFromTemplate(
    hasDots
      ? rows.map((row) =>
          row.type === undefined ? { icon: dotFor(undefined), ...row } : row,
        )
      : rows,
  );
}

/**
 * What the menu reads of scheduled chats: the names of the computers they run
 * on as they come in, and the time now.
 */
function schedules(): TraySchedules | undefined {
  if (here === undefined) {
    return undefined;
  }
  return {
    locale: systemDisplayLocale(),
    nameOf: (device) =>
      device === here
        ? hasOtherComputers
          ? OS_CONVENTIONS[osOf(process.platform)].thisComputer
          : undefined
        : computerNames.get(device) || undefined,
    now: Date.now(),
  };
}

/** How many chats this computer runs on a schedule. */
function scheduledHere(): number {
  return here !== undefined ? countScheduledHere(chats, here, Date.now()) : 0;
}

/**
 * Whether the icon has its menu set ahead, for the system to open. Linux
 * shows no other kind. On a Mac, a menu the app opens itself (`openMenu`)
 * closes again when the pointer moves a few points up or down during the
 * press, and takes the next press with it. One held off screen is for the
 * script, so the app opens it.
 */
function setsMenuAhead() {
  return IS_LINUX || (IS_MAC && !keepsOffScreen());
}

/** The menu set ahead (`setsMenuAhead`). The Dock icon stays while it is open (`dockIcon`). */
const menuAhead = createMenuAhead({
  onOpenChange: (isOpen) => {
    dockIcon?.setMenuOpen(isOpen);
  },
  read: () => {
    const { sections } = trayView(chats, schedules());
    return {
      build: () => buildMenu(sections),
      // Off the Mac only a scheduled chat's row has its line (`sectionRows`).
      shows: JSON.stringify([
        nativeTheme.shouldUseDarkColors,
        sections.map((each) => ({
          ...each,
          chats: each.chats.map(({ dot, id, line, title }) =>
            IS_MAC || each.label === "Scheduled"
              ? { dot, id, line, title }
              : { dot, id, title },
          ),
        })),
      ]),
    };
  },
  set: (menu) => {
    tray?.setContextMenu(menu);
  },
  waitsWhileOpen: IS_MAC,
});

/**
 * Opens the menu from the icon, built as it opens. In an instance held off
 * screen it is held for the script, as any menu the app pops up there is.
 */
function openMenu() {
  const menu = buildMenu(trayView(chats, schedules()).sections);
  if (keepsOffScreen()) {
    menu.popup();
    return;
  }
  tray?.popUpContextMenu(menu);
}

/**
 * Brings the icon up to the chats as they stand, and the menu too where it
 * is set ahead (`setsMenuAhead`). Elsewhere it is built as it opens.
 */
function refresh() {
  if (!tray || tray.isDestroyed()) {
    return;
  }
  const { icon } = trayView(chats, schedules());
  if (icon !== shownIcon) {
    shownIcon = icon;
    tray.setImage(iconFor(icon));
  }
  if (setsMenuAhead()) {
    menuAhead.refresh();
  }
}

/**
 * Follows the chats the menu can show (`internal.tray.view`) for the icon
 * and the menu, whole again on each run of the workspace's host process,
 * until `signal` stops it.
 */
function followChats(signal: AbortSignal) {
  followHost(
    (host, opened) => host.internal.tray.view(undefined, { signal: opened }),
    {
      each: (list) => {
        chats = list;
        readComputerNames();
        readHasOtherComputers();
        refresh();
      },
      // Where no run follows, the icon stays idle rather than working.
      lost: () => {
        chats = chatsAfterRunEnded(chats);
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

/** Reads whether there is another computer, for a menu with something scheduled, once in a while. */
function readHasOtherComputers() {
  const now = performance.now();
  if (
    now - otherComputersReadAt < OTHER_COMPUTERS_MS ||
    !chats.some(({ schedule }) => schedule)
  ) {
    return;
  }
  otherComputersReadAt = now;
  hostClient()
    .internal.tray.hasOtherComputers()
    .then(
      (has) => {
        if (has !== hasOtherComputers) {
          hasOtherComputers = has;
          refresh();
        }
      },
      (error: unknown) => {
        log.warn("Could not read whether there is another computer", error);
      },
    );
}

function showTray() {
  if (following) {
    return;
  }
  setTrayUp(true);
  following = new AbortController();
  followChats(following.signal);
  if (setsMenuAhead()) {
    clockWatch = setInterval(refresh, CLOCK_MS);
    clockWatch.unref();
  }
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
  menuAhead.reset();
  // Either click opens the menu, as other tray menus on Windows do.
  if (!setsMenuAhead()) {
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
  menuAhead.reset();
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

/**
 * On a Mac with the icon up, the Dock icon is there only while a window is:
 * with every window gone the app is its menu bar icon. Hidden with the rest
 * of the app (Cmd+H), the windows are still up.
 */
const dockIcon =
  IS_MAC && app.dock
    ? createDockIcon({
        dock: app.dock,
        isNeeded: () => !isTrayUp() || anyWindowUp() || app.isHidden(),
      })
    : undefined;

/**
 * Takes the Dock icon away at a launch whose windows wait off screen (one
 * at login, or a restart to update with none up) while the menu bar icon is
 * up: once the workspace's start has settled, since the start puts that icon
 * up and the windows are restored while it goes on. Never at any other
 * launch, whose windows are on their way up.
 */
export async function settleDock(): Promise<void> {
  await whenStartSettled();
  dockIcon?.sync();
}

/**
 * Says once, the first time a close or a quit leaves the app running with
 * no window, that it is still running and how to quit it, so nobody takes
 * it for gone.
 */
function noteStillRunning() {
  if (
    !isWorkingBehindIcon() ||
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
 * Says, once the workspace's host process stops for good with no window
 * up, that this computer's scheduled chats can't run until the app
 * restarts: the notice that offers the restart is in the windows.
 */
function noteChatsStopped() {
  if (scheduledHere() === 0 || anyWindowUp() || !Notification.isSupported()) {
    return;
  }
  // Its sibling notice's title (`chatsStoppedNotice`).
  const title = `${APP_NAME} needs to restart`;
  const body = `${APP_NAME} ran into a problem and can’t run your scheduled chats until it restarts.`;
  if (keepsOffScreen()) {
    log.info(`Notice held off screen: ${title}. ${body}`);
    return;
  }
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
export function comeBack() {
  dockIcon?.show();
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
 * that stops it. A quit once the icon is off, or chats can't run until the
 * app restarts.
 */
function quitOrKeepRunning() {
  if (!isWorkingBehindIcon()) {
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
  dockIcon?.sync();
}

/**
 * Puts the icon up while the app keeps running (`keepsRunning`), and takes
 * it away once it does not, bringing back the windows Quit put away. With
 * no window up the icon stays until one comes up (`watchWindow`): it is
 * then the only way back to the app and to its Quit, and the last scheduled
 * chat can go with every window closed, as a one-off's run ends or
 * another computer stops it.
 */
function applyKeepsRunning() {
  if (keepsRunning()) {
    showTray();
    return;
  }
  if (isTrayUp() && !anyWindowUp() && !(IS_MAC && app.isHidden())) {
    return;
  }
  hideTray();
  // Windows Quit put away come back rather than stay out of reach.
  if (hiddenByQuit.size > 0) {
    openInstrument();
  }
  dockIcon?.show();
}

/**
 * Follows a window's comings and goings for the Dock icon, the notice and
 * an icon kept up only until a window came up (`applyKeepsRunning`).
 */
function watchWindow(window: BrowserWindow) {
  const changed = () => {
    // A closed window is destroyed by the time it says so.
    if (window.isDestroyed() || window.isVisible()) {
      hiddenByQuit.delete(window);
    }
    if (isTrayUp() && !keepsRunning()) {
      applyKeepsRunning();
    }
    dockIcon?.sync();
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
 * chats at work and the scheduled ones, brings the app back and quits it,
 * and keeps the app running with its windows gone: Cmd+Q on a Mac puts them
 * away, and closing the last one leaves the app running everywhere. Up
 * while Keep running is on and this computer has a scheduled chat to run
 * (`keepsRunning`), following both, so turning the setting off or the last
 * scheduled chat going takes the icon away, once a window is up, and brings
 * back what Quit put away (`applyKeepsRunning`). Called once the workspace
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
  const changed = () => {
    applyKeepsRunning();
    dockIcon?.sync();
  };
  getMachinePreferences().onDidChange("keepRunning", changed);
  onMayRunInBackgroundChange(changed);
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
  onHostStoppedForGood(noteChatsStopped);
  applyKeepsRunning();
}
