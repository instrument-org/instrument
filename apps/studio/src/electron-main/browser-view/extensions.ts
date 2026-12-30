import {
  type ExtensionAccess,
  extensionRecord,
  forgetExtensionRecord,
  updateExtensionRecord,
} from "@/electron-main/stores/workspace/browser-extensions";
import { publisher } from "@/electron-main/rpc/publisher";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import {
  openStepsWindow,
  type StepsWindow,
} from "@/electron-main/windows/steps-window";
import {
  BROWSER_EXTENSIONS_SESSION,
  type BrowserExtension,
  CHROME_WEB_STORE_URL,
  desktopAppSteps,
  type ExtensionElsewhere,
  type ExtensionMenuItem,
} from "@/shared/browser-extensions";
import { APP_NAME } from "@instrument-org/shared";
import { matchesAccelerator } from "@/electron-main/menus/match-accelerator";
import { recordPersonAction } from "@/electron-main/lib/actions";
import { machineStateDevice } from "@/electron-main/lib/launch-device-id";
import { mainStoreFolders } from "@/electron-main/lib/main-place";
import { shouldUseDarkMode } from "@/electron-main/lib/theme-utils";
import { commandWindow } from "@/electron-main/windows/window-command";
import { osOf } from "@/shared/os-conventions";
import { SHORTCUT_GUIDE_ENTRIES } from "@/shared/shortcut-guide";
import { resolveAccelerator } from "@/shared/shortcuts";
import { WINDOW_SHORTCUT_ALIASES } from "@/shared/window-shortcuts";
import { type DeviceId } from "@instrument-org/workspace/device";
import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import {
  BaseWindow,
  BrowserWindow,
  type Extension,
  type Input,
  ipcMain,
  type MenuItem,
  type IpcMainInvokeEvent,
  Menu,
  type NativeImage,
  nativeTheme,
  session,
  type Session,
  type WebContents,
  webContents,
  WebContentsView,
} from "electron";
import {
  ElectronChromeExtensions,
  setSessionPartitionResolver,
} from "electron-chrome-extensions";
import { installChromeWebStore } from "electron-chrome-web-store";
import fs from "node:fs/promises";
import path from "node:path";
import { noop } from "radashi";
import { z } from "zod";

import {
  checkExtensionConnection,
  desktopAppBundleIdOf,
  desktopAppOf,
  type ExtensionConnection,
  openDesktopApp,
} from "./extension-connection";
import {
  ACTION_COMMANDS,
  assignCommands,
  collidesWith,
  type ExtensionCommand,
  reportedCommand,
} from "./extension-commands";
import { answerBookmarkCalls } from "./extension-bookmark-calls";
import { opensInApp } from "./extension-bookmarks";
import { answerDownloadCalls } from "./extension-download-calls";
import { answerHistoryCalls } from "./extension-history-calls";
import { answerIdentityCalls } from "./extension-identity";
import { answerSidePanelCalls } from "./extension-side-panels";
import { knownNotToWork, unsupportedFeatures } from "./extension-support";
import {
  addVersion,
  chooseVersion,
  clearAside,
  describePackage,
  describeVersion,
  type InstalledVersion,
  isFromStore,
  readInstalls,
  removeInstall,
  removeLeftoverData,
  removeOtherVersions,
  writeStorageStandIn,
} from "./extension-installs";
import { buttonIconFor } from "./extension-button-icon";
import { readExtensionIcon, smallIcon } from "./extension-icon";
import { reloadOpenTabsFor } from "./extension-open-tabs";
import {
  accessOf,
  agreedAccess,
  coversOrigins,
  joinAccess,
  newAccessLines,
  permissionLines,
} from "./extension-permissions";
import {
  compareExtensionVersions,
  downloadStorePackage,
  fetchStorePackages,
} from "./extension-store-updates";
import { setExtensionMenuItems } from "./guest-interactions";
import { guests, hostOfGuest } from "./guest-registry";
import { log } from "./log";
import {
  extensionsElsewhere,
  type InstalledExtension,
  writeInstalledExtensions,
} from "./synced-extensions";
import { notePageOpenedTab } from "./workspace-browser";

/** How long a tab an extension asked for may take to mount before the ask fails. */
const TAB_OPEN_TIMEOUT_MS = 10_000;

/** How often the store is asked for newer versions, as often as Chrome asks. */
const UPDATE_CHECK_MS = 5 * 60 * 60 * 1000;

/** How long until a list of the computers' extensions that could not be opened is tried again. */
const OPEN_LIST_RETRY_MS = 60_000;

/** How long an extension's page gets to clear its storage as it is removed. */
const CLEAR_STORAGE_MS = 5000;

let extensions: ElectronChromeExtensions | null = null;

/** The session the extensions run on and where their files are, once they are on. */
let enabled: null | { extensionsDir: string; session: Session } = null;

/** The list of which extensions each of the person's computers has, once it is open, with the device this one writes it as. */
let syncedList: null | { device: DeviceId; store: SyncedStore } = null;

/**
 * The guest a person is looking at: what an extension's popup acts on, and
 * the tab a tab it asks for opens beside.
 */
let currentTab: WebContents | null = null;

/**
 * Whether the app itself is adding, selecting or removing a tab, which the
 * library reports through the same callbacks as an extension's ask.
 */
let isAppActing = false;

/** Each tab's guest registered with the extensions, by the target it shows, so a tab an extension selects can be shown. */
const tabTargets = new WeakMap<WebContents, BrowserTargetId>();

/** Runs the app's own change to the tabs the extensions see. */
function asApp(act: () => void): void {
  const was = isAppActing;
  isAppActing = true;
  try {
    act();
  } finally {
    isAppActing = was;
  }
}

/**
 * Tabs extensions asked for and are waiting on, by the target the tab opens
 * under, each with the window the extensions count it in: an extension's own
 * window (`openWindowAsked`), or the window that hosts it.
 */
const tabsAsked = new Map<
  BrowserTargetId,
  { into?: BaseWindow; take: (tab: WebContents, window: BaseWindow) => void }
>();

/**
 * The windows extensions opened (`chrome.windows.create`), each a hidden
 * window of its own that is never shown, standing for a set of tabs in the
 * group the extension's page was in: what it counts as that window's tabs,
 * by tab guest, with the tab each opened beside.
 */
const extensionWindows = new Map<
  BaseWindow,
  Map<WebContents, { besideId: BrowserTargetId; targetId: BrowserTargetId }>
>();

/** What each extension's desktop app last said of this browser, by extension id. */
const connections = new Map<string, ExtensionConnection | null>();

/** Extensions the person just added or turned on, by id, until each loads. */
const justAllowed = new Set<string>();

/** How long a question about an extension waits before it counts as refused. */
const ASK_TIMEOUT_MS = 5 * 60 * 1000;

/** The last question put to the windows, which the next waits for. */
let lastAsk: Promise<unknown> = Promise.resolve();

/** The questions about an extension waiting on a window's answer, by ask id. */
const installAsks = new Map<string, (allow: boolean) => void>();

/** The versions that would not load since launch, by their folder, which are not tried again. */
const failedPaths = new Set<string>();

/** The extensions that ran since launch, whose stored data Chromium has open. */
const ranSinceLaunch = new Set<string>();

/** The extensions loaded only as a stand-in that clears what they stored, which nothing else is told of. */
const standIns = new Set<string>();

/** The last change to what is installed, which the next waits for. */
let lastChange: Promise<unknown> = Promise.resolve();

/** Runs one change to what is installed or running at a time. */
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const turn = lastChange.then(change);
  lastChange = turn.catch(noop);
  return turn;
}

const OS = osOf(process.platform);

/** The extensions running, by id in the order they loaded, which settles two asking for one key. */
const loadOrder: string[] = [];

/** Every running extension's commands, with the key each runs on. */
let commands: ExtensionCommand[] = [];

const ManifestWordsSchema = z.object({
  description: z.string().catch(""),
  icons: z.record(z.string(), z.string()).catch({}),
});

/** Where a manifest names its options page: `options_ui.page`, or MV2's `options_page`. */
const OptionsPageSchema = z.object({
  options_page: z.string().optional().catch(undefined),
  options_ui: z.object({ page: z.string() }).optional().catch(undefined),
});

/** A running extension's options page, which Chrome's Options item opens. */
function optionsPageOf(extension: Extension): string | null {
  const parsed = OptionsPageSchema.safeParse(extension.manifest);
  const page = parsed.success
    ? (parsed.data.options_ui?.page ?? parsed.data.options_page)
    : undefined;
  return page ? new URL(page, extension.url).href : null;
}

/**
 * Chrome extension support on the in-app browser's session, turned on once
 * before the window is up (`guest-session.ts`), so the window's buttons find
 * it when they ask: the library's APIs over Electron's own, with each tab
 * guest registered as a tab (`registerExtensionTab`) and the one a person
 * looks at as the active one (`selectExtensionTab`); the Chrome Web Store's
 * own install button, asking first (`confirmInstall`) and keeping what it
 * installs in `extensionsDir` beside the profile; loading what is installed
 * and turned on, and keeping it current (`checkForExtensionUpdates`). What
 * the extensions' workers log stays in their DevTools, as in Chrome. The
 * action buttons' icons are served to the window by the `crx:` handler the
 * app session registers as it is made (`lib/app-session.ts`), which finds
 * this session by the name the buttons give it.
 */
export function enableBrowserExtensions(
  guestSession: Session,
  extensionsDir: string,
): void {
  if (enabled) {
    return;
  }
  enabled = { extensionsDir, session: guestSession };
  setSessionPartitionResolver((name) =>
    name === BROWSER_EXTENSIONS_SESSION
      ? guestSession
      : session.fromPartition(name),
  );
  extensions = new ElectronChromeExtensions({
    // A button's picture for the toolbar as the app draws it, light or dark.
    actionIconPath: (extension, iconPath) =>
      buttonIconFor(extension.path, iconPath, shouldUseDarkMode()),
    createTab: (details) => openTabAsked(details),
    createWindow: openWindowAsked,
    grantedPermissions: ({ id }) => extensionRecord(id)?.optional,
    // An extension's `tabs.remove` closes the tab as the person's own close
    // does, as Chrome's does: a page may ask first, and so may a chat whose
    // agent is on it.
    removeTab: (tab) => {
      closeTabAsked(tab);
    },
    // An extension bringing up a tab (`tabs.update` with `active`, as
    // Norton does from its button for its sign-in tab) shows it in its
    // window, as Chrome does.
    selectTab: (tab) => {
      const targetId = tabTargets.get(tab);
      if (isAppActing || !targetId) {
        return;
      }
      log.info(`an extension selected a tab guest=${tab.id}`);
      publisher.publish("browser.show-page", { targetId });
    },
    removeWindow: closeWindowAsked,
    requestPermissions: confirmPermissions,
    session: guestSession,
    takeInstalled: ({ id }) => {
      const installed = extensionRecord(id)?.installed ?? null;
      if (installed) {
        updateExtensionRecord(id, { installed: null });
      }
      return installed;
    },
  });
  nativeTheme.on("updated", () => {
    extensions?.redrawActionIcons();
  });
  guestSession.extensions.on("extension-loaded", (_event, extension) => {
    if (standIns.has(extension.id)) {
      return;
    }
    log.info(
      `extension loaded ${extension.name} ${extension.version} id=${extension.id}`,
    );
    publisher.publish("browser.extensions-changed", null);
    void recheckExtensionConnections();
    reassignCommands(guestSession, [
      ...loadOrder.filter((id) => id !== extension.id),
      extension.id,
    ]);
    // Just added or turned on, so the tabs already open have none of its content
    // scripts; one loaded at launch comes before any tab.
    if (justAllowed.delete(extension.id)) {
      reloadOpenTabsFor(extension).catch((error: unknown) => {
        log.error("open tabs could not be reloaded for an extension", error);
      });
    }
  });
  guestSession.extensions.on("extension-unloaded", (_event, extension) => {
    if (standIns.has(extension.id)) {
      return;
    }
    log.info(`extension unloaded ${extension.name} id=${extension.id}`);
    connections.delete(extension.id);
    closeTabsOf(guestSession, extension.id);
    publisher.publish("browser.extensions-changed", null);
    reassignCommands(
      guestSession,
      loadOrder.filter((id) => id !== extension.id),
    );
  });
  // A worker that stopped may leave its extension idle, which is when an
  // update it was too busy for can load.
  guestSession.serviceWorkers.on("running-status-changed", (details) => {
    if (details.runningStatus === "stopped") {
      applyReadyUpdates();
    }
  });
  extensions.handleApiCall("commands.getAll", ({ extension }) =>
    commands
      .filter((command) => command.extensionId === extension.id)
      .map((command) => reportedCommand(command, OS)),
  );
  answerBookmarkCalls(extensions, guestSession);
  answerDownloadCalls(extensions, guestSession);
  answerHistoryCalls(extensions, guestSession);
  answerIdentityCalls(extensions, guestSession, () => {
    const host =
      currentTab && !currentTab.isDestroyed() ? hostOfGuest(currentTab) : null;
    return (
      (host && BrowserWindow.fromWebContents(host)) ??
      BrowserWindow.getFocusedWindow()
    );
  });
  answerSidePanelCalls(extensions, guestSession);
  setExtensionMenuItems((guest, params) =>
    guest.session === guestSession && !guest.isDestroyed()
      ? (extensions?.getContextMenuItems(guest, params) ?? [])
      : [],
  );
  installChromeWebStore({
    autoUpdate: false,
    beforeInstall: confirmInstall,
    extensionsPath: extensionsDir,
    loadExtensions: false,
    session: guestSession,
  }).catch((error: unknown) => {
    log.error("the Chrome Web Store could not be set up", error);
  });
  answerStorePage(guestSession);
  inTurn(() => loadInstalled(guestSession, extensionsDir)).then(
    () => {
      checkForExtensionUpdates();
      setInterval(checkForExtensionUpdates, UPDATE_CHECK_MS);
    },
    (error: unknown) => {
      log.error("the installed extensions could not be loaded", error);
    },
  );
}

/**
 * Gives the running extensions' commands their keys again, after one loaded
 * or unloaded. A key the app's menu binds stays the app's, so the command
 * has none, as in Chrome, which refuses a key the browser has.
 */
function reassignCommands(guestSession: Session, order: string[]): void {
  loadOrder.splice(0, loadOrder.length, ...order);
  const menuAccelerators = appAccelerators();
  commands = assignCommands(
    loadOrder.flatMap((id) => guestSession.extensions.getExtension(id) ?? []),
    OS,
  ).map((command) =>
    command.accelerator !== null &&
    collidesWith(command.accelerator, menuAccelerators, OS)
      ? { ...command, accelerator: null }
      : command,
  );
}

/**
 * Every chord the app answers itself: its menu's, and the window's own the
 * shortcut guide lists (a chat's box, the fields), with their second chords.
 * The guide's Developer chords count only through the menu, which binds
 * them in developer mode alone.
 */
function appAccelerators(): string[] {
  const isMac = OS === "mac";
  const found = [
    ...SHORTCUT_GUIDE_ENTRIES.flatMap(({ accelerator, group }) =>
      group === "Developer" ? [] : [resolveAccelerator(accelerator, { isMac })],
    ),
    ...WINDOW_SHORTCUT_ALIASES.flatMap(
      ({ accelerator }) =>
        (isMac ? accelerator.darwin : accelerator.default) ?? [],
    ),
  ];
  const walk = (menu: Menu | null | undefined) => {
    for (const item of menu?.items ?? []) {
      if (item.accelerator) {
        found.push(item.accelerator);
      }
      walk(item.submenu);
    }
  };
  walk(Menu.getApplicationMenu());
  return found;
}

/**
 * The extension command a key runs, if any. A chord the app answers is
 * never an extension's (`reassignCommands`), checked again on the press
 * since the menu is built again as the app changes.
 */
function commandForKey(
  input: Pick<Input, "alt" | "code" | "control" | "key" | "meta" | "shift">,
): ExtensionCommand | undefined {
  const command = commands.find(
    ({ accelerator }) =>
      accelerator !== null &&
      matchesAccelerator(input, accelerator, { isMac: OS === "mac" }),
  );
  return command?.accelerator &&
    !collidesWith(command.accelerator, appAccelerators(), OS)
    ? command
    : undefined;
}

/**
 * Runs an extension's command when its key is pressed in `contents`, a page
 * of the in-app browser or a window one opened, ahead of the page, as
 * Chrome's browser-wide keys are.
 */
export function listenForExtensionCommands(contents: WebContents): void {
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.isAutoRepeat) {
      return;
    }
    const command = commandForKey(input);
    if (command) {
      event.preventDefault();
      runExtensionCommand(command, contents);
    }
  });
}

/**
 * Runs an extension's command for a key pressed in the app window's own
 * controls (the address bar, a chat's box, the sidebar) that they left
 * alone, as Chrome's shortcuts work anywhere in its window. It acts on the
 * tab a person is looking at.
 */
export function runExtensionKeyFromWindow(
  input: Pick<Input, "alt" | "code" | "control" | "key" | "meta" | "shift">,
  from: WebContents,
): void {
  const command = commandForKey(input);
  if (command) {
    runExtensionCommand(command, from);
  }
}

/**
 * An extension's command for the tab it was pressed in, the tab up in the
 * app window whose own controls it was pressed in, or the one a person is
 * looking at when it was pressed in a window a page opened: an action's
 * command presses the extension's button in that tab's window, which opens
 * its popup or tells it it was clicked; any other reaches the extension's
 * `chrome.commands.onCommand` with the tab.
 */
function runExtensionCommand(command: ExtensionCommand, from: WebContents) {
  const pressedIn = BrowserWindow.fromWebContents(from);
  const upInWindow = pressedIn
    ? extensions?.getActiveTab(pressedIn)
    : undefined;
  const tab = extensions?.getTabDetails(from)
    ? from
    : (upInWindow ??
      (currentTab && !currentTab.isDestroyed() ? currentTab : null));
  log.info(
    `extension ${command.extensionId} command ${command.name} guest=${String(tab?.id)}`,
  );
  if (ACTION_COMMANDS.has(command.name)) {
    // A window a page opened has no host; its opener's tab is in one.
    const [host] = [tab, currentTab].flatMap((contents) =>
      contents && !contents.isDestroyed() ? (hostOfGuest(contents) ?? []) : [],
    );
    const window = host ? BrowserWindow.fromWebContents(host) : null;
    if (window) {
      commandWindow(window, {
        extensionId: command.extensionId,
        type: "openExtensionPopup",
      });
    }
    return;
  }
  extensions?.sendExtensionEvent(
    command.extensionId,
    "commands.onCommand",
    command.name,
    tab ? extensions.getTabDetails(tab) : undefined,
  );
}

/**
 * Answers the store page's own controls for an extension already installed
 * (Remove, and turning it off and on) with what the Extensions page does,
 * in place of the library's answers.
 */
function answerStorePage(guestSession: Session): void {
  const answer = (
    channel: string,
    act: (event: IpcMainInvokeEvent, id: string, arg: unknown) => unknown,
  ) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, id: unknown, arg: unknown) => {
      if (
        event.sender.session !== guestSession ||
        event.senderFrame?.origin !== new URL(CHROME_WEB_STORE_URL).origin ||
        typeof id !== "string"
      ) {
        return undefined;
      }
      return await act(event, id, arg);
    });
  };
  answer("chrome.management.setEnabled", async (_event, id, on) => {
    await setBrowserExtensionEnabled(id, on === true);
    return true;
  });
  // Asked first, as Chrome does, since the page decides when to call it.
  answer("chrome.management.uninstall", async ({ sender }, id) => {
    const installed = (await listBrowserExtensions()).find(
      (extension) => extension.id === id,
    );
    if (
      installed &&
      !(await askWindows({
        icon: installed.icon,
        kind: "remove",
        lines: [],
        name: installed.name,
        notWorking: null,
      }))
    ) {
      return "user_cancelled";
    }
    let removed: boolean;
    try {
      removed = await removeBrowserExtension(id);
    } catch (error) {
      log.error(`extension ${id} could not be removed`, error);
      return "unknown_error";
    }
    if (installed && removed) {
      recordPersonAction({
        did: "removed",
        kind: "change",
        name: installed.name,
        thing: "extension",
      });
    }
    queueMicrotask(() => {
      if (!sender.isDestroyed()) {
        sender.send("chrome.management.onUninstalled", id);
      }
    });
    return "success";
  });
}

/**
 * Loads what is installed and turned on, each in the newest version the
 * person has agreed to, after deleting the stored data of extensions since
 * removed. An extension with no record yet was agreed to as it is.
 */
async function loadInstalled(
  guestSession: Session,
  extensionsDir: string,
): Promise<void> {
  const installs = await readInstalls(extensionsDir);
  if (!installs) {
    throw new Error(`the extensions at ${extensionsDir} cannot be read`);
  }
  for (const [id, versions] of installs) {
    if (versions.length === 0) {
      // Goes only when empty, as a removal cut short leaves it.
      await fs
        .rmdir(path.join(extensionsDir, id))
        .then(() => installs.delete(id), noop);
    }
  }
  await clearAside(extensionsDir).catch((error: unknown) => {
    log.warn("removed extensions' files stay", error);
  });
  if (guestSession.storagePath) {
    // A removal forgets the record, so one with a record and no folder was
    // lost some other way, and its data stays.
    const removed = await removeLeftoverData(
      guestSession.storagePath,
      (id) => installs.has(id) || extensionRecord(id) !== undefined,
    );
    if (removed.length > 0) {
      log.info(`removed extensions' data deleted: ${removed.join(", ")}`);
    }
  }
  for (const [id, versions] of installs) {
    // The oldest, since a newer one may be waiting on the person.
    const oldest = versions.at(-1);
    if (!oldest) {
      continue;
    }
    if (!extensionRecord(id)) {
      updateExtensionRecord(id, {
        required: agreedAccess(accessOf(oldest.manifest)),
        version: oldest.version,
      });
    }
    if (!extensionRecord(id)?.disabled) {
      await loadExtension(guestSession, id, versions).catch(
        (error: unknown) => {
          log.error(`extension ${id} could not be loaded`, error);
        },
      );
    }
  }
  await listInstalled();
}

/**
 * Opens the list of which extensions each of the person's computers has, and
 * says in it what is installed here, which takes in what was installed
 * before there was a list. A launch that writes the workspace as a device of
 * its own (`chooseLaunchDeviceId`) shares its extensions with the launch it
 * runs beside, so it leaves the list alone.
 */
export async function openExtensionList(device: DeviceId): Promise<void> {
  if (syncedList || machineStateDevice().read().deviceId !== device) {
    return;
  }
  try {
    const store = await openSyncedStore({
      ...mainStoreFolders("extensions"),
      device,
      domain: "extensions",
      onError: (error) => {
        log.warn("another computer's extensions could not be read", error);
      },
    });
    store.subscribe(() => {
      publisher.publish("browser.extensions-changed", null);
    });
    syncedList = { device, store };
  } catch (error) {
    log.error("the list of extensions could not be opened", error);
    setTimeout(
      () => void openExtensionList(device),
      OPEN_LIST_RETRY_MS,
    ).unref();
    return;
  }
  await inTurn(listInstalled);
  publisher.publish("browser.extensions-changed", null);
}

/**
 * Makes this computer's part of the list what is installed here, for the
 * person's other computers to offer. Run in a turn of its own (`inTurn`)
 * after each change to what is installed, once the list is open and the
 * extensions are on; what fails is made good by the next.
 */
async function listInstalled(): Promise<void> {
  if (!syncedList || !enabled) {
    return;
  }
  try {
    const installs = await readInstalls(enabled.extensionsDir);
    if (!installs) {
      return;
    }
    const installed = new Map<string, InstalledExtension | null>();
    for (const [id, versions] of installs) {
      const version =
        chooseVersion(versions, requiredAccess(id)).loadable ?? versions[0];
      if (version && isFromStore(version)) {
        const { icon, name } = await describeVersion(version);
        installed.set(id, {
          from: "chrome-web-store",
          icon: smallIcon(icon),
          name,
        });
      } else {
        installed.set(id, null);
      }
    }
    await writeInstalledExtensions(syncedList.store, syncedList.device, {
      installed,
      // A removal forgets the record.
      isLost: (id) => extensionRecord(id) !== undefined,
    });
  } catch (error) {
    log.warn("what is installed could not be listed", error);
  }
}

/** The extensions on the person's other computers that are not on this one, for the Extensions page to offer. */
export async function listExtensionsElsewhere(): Promise<ExtensionElsewhere[]> {
  if (!syncedList || !enabled) {
    return [];
  }
  const installs = await readInstalls(enabled.extensionsDir);
  return installs
    ? extensionsElsewhere(syncedList.store, syncedList.device, (id) =>
        installs.has(id),
      )
    : [];
}

/** What a person agreed to let an extension reach. */
function requiredAccess(id: string): ExtensionAccess {
  return extensionRecord(id)?.required ?? { origins: [], permissions: [] };
}

/**
 * Loads an extension in the newest version the person has agreed to, or an
 * older one still on disk when that one will not load, and deletes the
 * versions nothing needs.
 */
async function loadExtension(
  guestSession: Session,
  id: string,
  versions: readonly InstalledVersion[],
): Promise<void> {
  ranSinceLaunch.add(id);
  let failure: unknown = new Error("no version of it can run");
  const candidates = () =>
    chooseVersion(
      versions.filter((version) => !failedPaths.has(version.path)),
      requiredAccess(id),
    ).loadable;
  for (let loadable = candidates(); loadable; loadable = candidates()) {
    const before = extensionRecord(id);
    const last = before?.version ?? null;
    // Ahead of the load, which starts the worker that asks.
    updateExtensionRecord(id, {
      version: loadable.version,
      ...(last !== null && last !== loadable.version && !before?.installed
        ? { installed: { previousVersion: last, reason: "update" as const } }
        : {}),
    });
    try {
      await guestSession.extensions.loadExtension(loadable.path);
      await removeOtherVersions(versions, [loadable, versions[0]]);
      return;
    } catch (error) {
      failure = error;
      log.error(`extension ${id} ${loadable.version} did not load`, error);
      updateExtensionRecord(id, {
        installed: before?.installed ?? null,
        version: last,
      });
      failedPaths.add(loadable.path);
    }
  }
  throw failure;
}

/**
 * Whether an extension is doing nothing an update would interrupt: its
 * worker is stopped and none of its pages, popups or frames is open.
 */
function isIdle(guestSession: Session, id: string): boolean {
  const origin = `chrome-extension://${id}`;
  const runs = Object.values(guestSession.serviceWorkers.getAllRunning()).some(
    ({ scope }) => scope.startsWith(`${origin}/`),
  );
  return (
    !runs &&
    !webContents
      .getAllWebContents()
      .some(
        (contents) =>
          !contents.isDestroyed() &&
          contents.session === guestSession &&
          contents.mainFrame.framesInSubtree.some(({ url }) =>
            url.startsWith(`${origin}/`),
          ),
      )
  );
}

/** Whether a pass over the ready updates is waiting its turn. */
let isApplying = false;

/**
 * Loads each downloaded update whose extension is idle. One that never is
 * loads at the next launch.
 */
function applyReadyUpdates(): void {
  if (isApplying) {
    return;
  }
  isApplying = true;
  inTurn(async () => {
    isApplying = false;
    if (!enabled) {
      return;
    }
    const { extensionsDir, session: guestSession } = enabled;
    const installs = await readInstalls(extensionsDir);
    for (const { id, version } of guestSession.extensions.getAllExtensions()) {
      const versions = installs?.get(id) ?? [];
      const { loadable } = chooseVersion(versions, requiredAccess(id));
      if (
        loadable &&
        !failedPaths.has(loadable.path) &&
        compareExtensionVersions(loadable.version, version) > 0 &&
        isIdle(guestSession, id)
      ) {
        log.info(`extension ${id} updating ${version} to ${loadable.version}`);
        guestSession.extensions.removeExtension(id);
        await loadExtension(guestSession, id, versions).catch(
          (error: unknown) => {
            log.error(`extension ${id} could not be updated`, error);
          },
        );
      }
    }
  }).catch((error: unknown) => {
    log.error("an extension's update could not be loaded", error);
  });
}

/**
 * Downloads each installed extension's newer version from the store. One
 * that asks for nothing new loads once the extension is idle or at the next
 * launch; one that asks for more waits on the person, with the version that
 * runs left running (`acceptExtensionUpdate`).
 */
function checkForExtensionUpdates(): void {
  if (!enabled) {
    return;
  }
  const { extensionsDir } = enabled;
  downloadUpdates(extensionsDir)
    .then(applyReadyUpdates)
    .catch((error: unknown) => {
      log.warn("extension updates could not be checked", error);
    });
}

async function downloadUpdates(extensionsDir: string): Promise<void> {
  const installs = await readInstalls(extensionsDir);
  for (const found of await fetchStorePackages([...(installs?.keys() ?? [])])) {
    const isNewer = (newest: InstalledVersion | undefined) =>
      newest !== undefined &&
      compareExtensionVersions(found.version, newest.version) > 0;
    if (!isNewer(installs?.get(found.id)?.[0])) {
      continue;
    }
    try {
      const verified = await downloadStorePackage(found);
      await inTurn(async () => {
        // The person may have removed it while it downloaded.
        const now = await readInstalls(extensionsDir);
        if (isNewer(now?.get(found.id)?.[0])) {
          const added = await addVersion(extensionsDir, found.id, verified);
          const kept = now?.get(found.id) ?? [];
          const { loadable } = chooseVersion(kept, requiredAccess(found.id));
          const runningPath = enabled?.session.extensions.getExtension(
            found.id,
          )?.path;
          await removeOtherVersions(kept, [
            added,
            loadable ?? undefined,
            kept.find((version) => version.path === runningPath),
          ]);
          log.info(`extension ${found.id} downloaded ${found.version}`);
        }
      });
    } catch (error) {
      log.error(
        `extension ${found.id} could not be updated to ${found.version}`,
        error,
      );
    }
  }
  publisher.publish("browser.extensions-changed", null);
}

/** Takes the update waiting on the person, when it is the version they were shown. */
export function acceptExtensionUpdate(
  id: string,
  version: string,
): Promise<void> {
  return inTurn(async () => {
    if (!enabled) {
      return;
    }
    const { extensionsDir, session: guestSession } = enabled;
    const versions = (await readInstalls(extensionsDir))?.get(id) ?? [];
    const { awaiting } = chooseVersion(versions, requiredAccess(id));
    if (awaiting?.version.version !== version) {
      throw new Error("a different version is waiting");
    }
    updateExtensionRecord(id, {
      required: joinAccess(
        requiredAccess(id),
        agreedAccess(accessOf(awaiting.version.manifest)),
      ),
    });
    if (!extensionRecord(id)?.disabled) {
      if (guestSession.extensions.getExtension(id)) {
        guestSession.extensions.removeExtension(id);
      }
      justAllowed.add(id);
      await loadExtension(guestSession, id, versions);
    }
    publisher.publish("browser.extensions-changed", null);
  });
}

/** Turns an extension off, keeping it and its data, or on again. */
export function setBrowserExtensionEnabled(
  id: string,
  on: boolean,
): Promise<void> {
  return inTurn(async () => {
    if (!enabled) {
      return;
    }
    const { extensionsDir, session: guestSession } = enabled;
    const versions = (await readInstalls(extensionsDir))?.get(id);
    if (!versions) {
      return;
    }
    const isRunning = guestSession.extensions.getExtension(id) !== null;
    if (on && !isRunning) {
      for (const version of versions) {
        failedPaths.delete(version.path);
      }
      justAllowed.add(id);
      await loadExtension(guestSession, id, versions);
    } else if (!on && isRunning) {
      guestSession.extensions.removeExtension(id);
    }
    updateExtensionRecord(id, { disabled: !on });
    publisher.publish("browser.extensions-changed", null);
  });
}

/**
 * The question the store's install button raises before anything is added,
 * as Chrome's own does: the extension by name and icon and what it will be
 * able to do in a person's words. Once allowed, the package is downloaded
 * and checked here and loaded when it asks for nothing the question did not
 * say; the library, finding it running, downloads nothing of its own.
 */
async function confirmInstall(details: {
  frame?: { origin: string };
  icon: NativeImage;
  id: string;
  localizedName: string;
  manifest: unknown;
}): Promise<{ action: "allow" | "deny" }> {
  // The library hands its install calls to any page whose address only
  // starts with the store's (`https://chromewebstore.google.com.example`),
  // and the name and icon the question shows are the page's to choose.
  if (details.frame?.origin !== new URL(CHROME_WEB_STORE_URL).origin) {
    return { action: "deny" };
  }
  const { id } = details;
  const shown = accessOf(details.manifest);
  const allowed = await askWindows({
    icon: details.icon.toDataURL(),
    kind: "add",
    lines: permissionLines(shown),
    name: details.localizedName,
    notWorking: knownNotToWork(id),
  });
  if (!allowed) {
    return { action: "deny" };
  }
  await installAgreed({
    id,
    name: details.localizedName,
    shown,
    verified: await downloadFromStore(id),
  });
  return { action: "allow" };
}

/**
 * Adds an extension from the store by its id, for one the person has on
 * another computer: its package is downloaded and checked first, so what the
 * question says of it is the package's own, and nothing of it is kept until
 * they agree.
 */
export async function addBrowserExtension(id: string): Promise<void> {
  if (!enabled) {
    throw new Error("extensions are off");
  }
  const { extensionsDir } = enabled;
  const verified = await downloadFromStore(id);
  const { icon, manifest, name } = await inTurn(() =>
    describePackage(extensionsDir, verified),
  );
  const shown = accessOf(manifest);
  const allowed = await askWindows({
    icon,
    kind: "add",
    lines: permissionLines(shown),
    name,
    notWorking: knownNotToWork(id),
  });
  if (allowed) {
    await installAgreed({ id, name, shown, verified });
  }
}

/** The store's current package of an extension, checked. */
async function downloadFromStore(
  id: string,
): Promise<{ archive: Buffer; key: Buffer }> {
  const [found] = await fetchStorePackages([id]);
  if (found?.id !== id) {
    throw new Error("the store has no package for it");
  }
  return await downloadStorePackage(found);
}

/**
 * Keeps and loads a package the person agreed to add, refusing one that asks
 * for more than `shown`, the access the question named.
 */
async function installAgreed({
  id,
  name,
  shown,
  verified,
}: {
  id: string;
  name: string;
  shown: ExtensionAccess;
  verified: { archive: Buffer; key: Buffer };
}): Promise<void> {
  await inTurn(async () => {
    if (!enabled) {
      throw new Error("extensions are off");
    }
    const { extensionsDir } = enabled;
    const before = (await readInstalls(extensionsDir))?.get(id) ?? [];
    const added = await addVersion(extensionsDir, id, verified, (manifest) =>
      newAccessLines(shown, accessOf(manifest)).length > 0
        ? "the package asks for more than its store page said"
        : undefined,
    );
    const access = agreedAccess(accessOf(added.manifest));
    await removeOtherVersions(before, [added]);
    const last = extensionRecord(id)?.version ?? null;
    updateExtensionRecord(id, {
      disabled: false,
      installed:
        last === null
          ? { reason: "install" }
          : last === added.version
            ? null
            : { previousVersion: last, reason: "update" },
      required: access,
      version: added.version,
    });
    justAllowed.add(id);
    failedPaths.delete(added.path);
    // Loaded here, so the library, finding it running, installs nothing.
    await loadExtension(enabled.session, id, [added]);
    await listInstalled();
  });
  recordPersonAction({
    did: "added",
    kind: "change",
    name,
    thing: "extension",
  });
}

/**
 * The question an extension raises by asking for more while it runs
 * (`chrome.permissions.request`). It may ask only for what its manifest says
 * it may, and is asked about only when a person would notice what is new.
 */
async function confirmPermissions(
  { id, manifest, name, path: dir }: Extension,
  asked: { origins?: string[]; permissions?: string[] },
): Promise<boolean> {
  const access: ExtensionAccess = {
    origins: asked.origins ?? [],
    permissions: asked.permissions ?? [],
  };
  const declared = accessOf(manifest);
  const optional = OptionalManifestSchema.parse(manifest);
  if (
    !coversOrigins(
      [...declared.origins, ...optional.optional_host_permissions],
      access.origins,
    ) ||
    !access.permissions.every(
      (permission) =>
        declared.permissions.includes(permission) ||
        optional.optional_permissions.includes(permission),
    )
  ) {
    return false;
  }
  const held = joinAccess(
    requiredAccess(id),
    extensionRecord(id)?.optional ?? { origins: [], permissions: [] },
  );
  const lines = newAccessLines(held, access);
  if (lines.length > 0) {
    const versions = enabled && (await readInstalls(enabled.extensionsDir));
    const running = versions?.get(id)?.find((version) => version.path === dir);
    const allowed = await askWindows({
      icon: running ? (await describeVersion(running)).icon : null,
      kind: "allow-more",
      lines,
      name,
      notWorking: null,
    });
    if (!allowed) {
      return false;
    }
  }
  const record = extensionRecord(id);
  if (!record) {
    return false;
  }
  updateExtensionRecord(id, {
    optional: joinAccess(record.optional, agreedAccess(access)),
  });
  return true;
}

const OptionalManifestSchema = z.object({
  optional_host_permissions: z.array(z.string()).catch([]),
  optional_permissions: z.array(z.string()).catch([]),
});

/**
 * Puts a question about an extension to the window as a dialog of the app's
 * (`extension-install-modal.tsx`), which answers through
 * `answerExtensionInstall`. Every window hears it, one question at a time;
 * the first answer settles it and the rest are told so.
 */
function askWindows(question: {
  icon: null | string;
  kind: "add" | "allow-more" | "remove";
  lines: string[];
  name: string;
  notWorking: null | string;
}): Promise<boolean> {
  const turn = lastAsk.then(
    () =>
      new Promise<boolean>((resolve) => {
        const askId = crypto.randomUUID();
        const settle = (allow: boolean) => {
          clearTimeout(timer);
          installAsks.delete(askId);
          publisher.publish("browser.extension-install-answered", { askId });
          resolve(allow);
        };
        // A window can go away with the question unanswered.
        const timer = setTimeout(() => {
          settle(false);
        }, ASK_TIMEOUT_MS);
        installAsks.set(askId, settle);
        publisher.publish("browser.extension-install-asked", {
          askId,
          ...question,
        });
      }),
  );
  lastAsk = turn;
  return turn;
}

/** A window's answer to a question about an extension; a late one, after another window answered, changes nothing. */
export function answerExtensionInstall(askId: string, allow: boolean): void {
  installAsks.get(askId)?.(allow);
}

/** The extensions installed, for the window, running or turned off; none while they are off. */
export async function listBrowserExtensions(): Promise<BrowserExtension[]> {
  if (!enabled) {
    return [];
  }
  const { extensionsDir, session: guestSession } = enabled;
  const unpinned = getWorkspacePreferences().get("unpinnedExtensions");
  const withoutDesktopApp = getWorkspacePreferences().get(
    "extensionsWithoutDesktopApp",
  );
  const installs = await readInstalls(extensionsDir);
  const running = new Map(
    guestSession.extensions
      .getAllExtensions()
      .filter((extension) => !standIns.has(extension.id))
      .map((extension) => [extension.id, extension]),
  );
  const listed: BrowserExtension[] = [];
  for (const id of new Set([...running.keys(), ...(installs?.keys() ?? [])])) {
    const extension = running.get(id);
    const { awaiting, loadable } = chooseVersion(
      installs?.get(id) ?? [],
      requiredAccess(id),
    );
    const manifest: unknown = extension?.manifest ?? loadable?.manifest;
    const words = extension && ManifestWordsSchema.parse(extension.manifest);
    const shown =
      extension && words
        ? {
            description: words.description,
            icon: await readExtensionIcon(extension.path, words.icons),
            name: extension.name,
          }
        : loadable && (await describeVersion(loadable));
    if (shown) {
      listed.push({
        ...shown,
        connection: connections.get(id) ?? null,
        desktopApp: desktopAppOf(id),
        enabled: extension !== undefined,
        id,
        notWorking: knownNotToWork(id),
        optionsPage: extension ? optionsPageOf(extension) : null,
        pinned: !unpinned.includes(id),
        stepsCardUp: stepsCard?.id === id,
        unsupported: unsupportedFeatures(manifest),
        update: awaiting && {
          lines: awaiting.lines,
          version: awaiting.version.version,
        },
        version: extension?.version ?? loadable?.version ?? "",
        withoutDesktopApp: withoutDesktopApp.includes(id),
      });
    }
  }
  return listed;
}

/** The items an extension put in its button's right-click menu, for the window to draw. */
export function listExtensionActionMenu(id: string): ExtensionMenuItem[] {
  const describe = (items: MenuItem[]): ExtensionMenuItem[] =>
    items.map((item) => ({
      checked: item.checked,
      children: describe(item.submenu?.items ?? []),
      enabled: item.enabled,
      kind:
        item.type === "separator"
          ? "separator"
          : item.submenu
            ? "submenu"
            : item.type === "checkbox" || item.type === "radio"
              ? "checkbox"
              : "item",
      label: item.label,
    }));
  return describe(extensions?.getActionMenuItems(id) ?? []);
}

/** Chooses an item of an extension's button menu, by its place in the menu and its submenus, which tells the extension (`contextMenus.onClicked`). */
export function chooseExtensionActionMenuItem(
  id: string,
  place: number[],
): void {
  let items = extensions?.getActionMenuItems(id) ?? [];
  let item: MenuItem | undefined;
  for (const index of place) {
    item = items[index];
    items = item?.submenu?.items ?? [];
  }
  item?.click();
}

/** Puts an extension's button in the browser's row, or takes it out; the extension runs either way. */
export function setBrowserExtensionPinned(id: string, pinned: boolean): void {
  const preferences = getWorkspacePreferences();
  const unpinned = preferences
    .get("unpinnedExtensions")
    .filter((other) => other !== id);
  preferences.set("unpinnedExtensions", pinned ? unpinned : [...unpinned, id]);
  publisher.publish("browser.extensions-changed", null);
}

/** Lets an extension's button open it as it is while its desktop app refuses this browser, or puts the steps to connect it back in front of it. */
export function setBrowserExtensionWithoutDesktopApp(
  id: string,
  without: boolean,
): void {
  const preferences = getWorkspacePreferences();
  const others = preferences
    .get("extensionsWithoutDesktopApp")
    .filter((other) => other !== id);
  preferences.set(
    "extensionsWithoutDesktopApp",
    without ? [...others, id] : others,
  );
  publisher.publish("browser.extensions-changed", null);
}

/**
 * Asks each extension's desktop app again whether it takes this browser,
 * and tells the window when an answer changed: at launch, as an extension
 * loads, and when the window asks after the person has been away in the
 * app approving it.
 */
export async function recheckExtensionConnections(): Promise<void> {
  if (!enabled) {
    return;
  }
  let changed = false;
  for (const { id } of enabled.session.extensions.getAllExtensions()) {
    if (desktopAppOf(id) && (await recheckConnection(id))) {
      changed = true;
    }
  }
  if (changed) {
    publisher.publish("browser.extensions-changed", null);
  }
}

/** Asks one extension's desktop app again, keeping its answer; whether the answer changed. */
async function recheckConnection(id: string): Promise<boolean> {
  const connection = await checkExtensionConnection(id);
  if (connections.get(id) === connection) {
    return false;
  }
  log.info(`extension ${id} desktop app connection: ${String(connection)}`);
  connections.set(id, connection);
  return true;
}

/** The card of steps that is up for connecting an extension's desktop app, with the extension's id. */
let stepsCard: undefined | { card: StepsWindow; id: string };

/**
 * Opens the app an extension talks to, for the person to approve this
 * browser in it, with the steps beside its window until the app takes this
 * browser, on the systems where the app has a screen for that.
 */
export async function openExtensionDesktopApp(
  id: string,
  {
    comeBack,
    opener,
  }: {
    /** Brings Instrument back to the front, for the card's button once the app is connected. */
    comeBack: () => void;
    /** The app window the card goes with. */
    opener: BrowserWindow | null;
  },
): Promise<void> {
  await openDesktopApp(id);
  const desktopApp = desktopAppOf(id);
  const steps =
    desktopApp &&
    desktopAppSteps(
      desktopApp.name,
      process.platform === "darwin"
        ? "mac"
        : process.platform === "win32"
          ? "windows"
          : "linux",
    );
  if (!desktopApp || !steps) {
    return;
  }
  const title = `Connect ${desktopApp.name}`;
  const bundleId = desktopAppBundleIdOf(id);
  // The extension's own icon stands for its app on the card.
  const extension = enabled?.session.extensions.getExtension(id);
  const words = ManifestWordsSchema.safeParse(extension?.manifest);
  const besideIcon =
    extension && words.success
      ? await readExtensionIcon(extension.path, words.data.icons)
      : null;
  const card = openStepsWindow(
    { steps, title },
    {
      ...(bundleId !== undefined && { beside: { bundleId } }),
      ...(besideIcon && { besideIcon }),
      onAction: (action) => {
        if (action === "back") {
          card?.close();
          comeBack();
        }
      },
      onClosed: () => {
        if (stepsCard?.card === card) {
          stepsCard = undefined;
          publisher.publish("browser.extensions-changed", null);
        }
      },
      opener,
      watch: async () => {
        if (await recheckConnection(id)) {
          publisher.publish("browser.extensions-changed", null);
        }
        return connections.get(id) === "connected"
          ? {
              button: { action: "back", label: `Back to ${APP_NAME}` },
              done: `${desktopApp.name} is connected.`,
              title,
            }
          : undefined;
      },
    },
  );
  if (card) {
    stepsCard = { card, id };
    publisher.publish("browser.extensions-changed", null);
  }
}

/** Closes the card of steps for connecting an extension's desktop app, when it is the one up. */
export function closeExtensionDesktopAppSteps(id: string): void {
  if (stepsCard?.id === id) {
    stepsCard.card.close();
  }
}

/**
 * Takes an extension out of the browser and off the disk, with what it
 * stored, so adding it again starts fresh. What its storage leaves in files
 * Chromium has open goes at the next launch (`removeLeftoverData`).
 * Answers whether it was there to take, so an extension another window
 * already removed is not removed twice.
 */
export function removeBrowserExtension(id: string): Promise<boolean> {
  return inTurn(async () => {
    if (!enabled) {
      return false;
    }
    const { extensionsDir, session: guestSession } = enabled;
    const versions = (await readInstalls(extensionsDir))?.get(id);
    if (!versions) {
      return false;
    }
    if (guestSession.extensions.getExtension(id)) {
      guestSession.extensions.removeExtension(id);
    }
    if (ranSinceLaunch.has(id)) {
      await clearExtensionStorage(
        guestSession,
        extensionsDir,
        id,
        versions,
      ).catch((error: unknown) => {
        log.warn(
          `extension ${id}'s storage stays until the next launch`,
          error,
        );
      });
    }
    await removeInstall(extensionsDir, id);
    forgetExtensionRecord(id);
    await listInstalled();
    await guestSession.clearStorageData({ origin: `chrome-extension://${id}` });
    if (guestSession.storagePath && !ranSinceLaunch.has(id)) {
      await removeLeftoverData(guestSession.storagePath, (one) => one !== id);
    }
    await clearAside(extensionsDir).catch(noop);
    publisher.publish("browser.extensions-changed", null);
    return true;
  });
}

/**
 * Empties the `chrome.storage` of an extension that ran since launch, taken
 * out of the browser, from a page of a stand-in with its id. Chromium keeps
 * that storage open from the extension's first run until quit, and Electron's
 * `removeExtension` never deletes it as Chrome's uninstall does, so neither
 * deleting its files nor `clearStorageData` reaches it, and adding the
 * extension again would find it all. `chrome.storage.session` goes with the
 * extension as it is taken out.
 */
async function clearExtensionStorage(
  guestSession: Session,
  extensionsDir: string,
  id: string,
  versions: readonly InstalledVersion[],
): Promise<void> {
  const [newest] = versions;
  if (!newest) {
    throw new Error("no version of it is left to take its key from");
  }
  const standIn = await writeStorageStandIn(extensionsDir, newest.manifest.key);
  standIns.add(id);
  const view = new WebContentsView({
    webPreferences: { session: guestSession },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await guestSession.extensions.loadExtension(standIn);
    await Promise.race([
      view.webContents
        .loadURL(`chrome-extension://${id}/manifest.json`)
        .then(() =>
          view.webContents.executeJavaScript(
            "Promise.all([chrome.storage.local.clear(), chrome.storage.sync.clear()]).then(() => true)",
          ),
        ),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error("the page did not answer"));
        }, CLEAR_STORAGE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    view.webContents.close();
    if (guestSession.extensions.getExtension(id)) {
      guestSession.extensions.removeExtension(id);
    }
    standIns.delete(id);
  }
}

/**
 * Makes a tab guest a tab the extensions see, in the window that hosts it,
 * and hands it to an extension waiting on a tab it asked for. `closedItself`
 * is told as a page in an extension's own window closes, with the tab it
 * opened beside. Returns what takes the tab away again, which runs while the
 * guest is alive.
 */
export function registerExtensionTab(
  guest: WebContents,
  targetId: BrowserTargetId,
  closedItself: (besideId: BrowserTargetId) => void,
): () => void {
  if (!extensions) {
    return noop;
  }
  const host = guest.hostWebContents;
  const hostWindow =
    (host && BrowserWindow.fromWebContents(host)) ??
    BrowserWindow.getFocusedWindow();
  const asked = tabsAsked.get(targetId);
  tabsAsked.delete(targetId);
  const window = asked?.into ?? hostWindow;
  if (!window) {
    log.warn(`no window to register guest=${guest.id} with the extensions`);
    return noop;
  }
  asApp(() => extensions?.addTab(guest, window));
  tabTargets.set(guest, targetId);
  asked?.take(guest, window);
  const tabs = extensionWindows.get(window);
  // A page in an extension's window may close itself, as its window could in
  // Chrome. Electron emits `close` for `window.close()` without typing it on
  // WebContents, hence the plain emitter. Heard ahead of the manager's own
  // listener, which takes the tab out of `tabs` as it lets go of the page.
  const closeSelf = () => {
    const tab = tabs?.get(guest);
    if (tab) {
      closedItself(tab.besideId);
    }
  };
  if (tabs) {
    (guest as NodeJS.EventEmitter).prependOnceListener("close", closeSelf);
  }
  return () => {
    (guest as NodeJS.EventEmitter).off("close", closeSelf);
    if (!guest.isDestroyed()) {
      asApp(() => extensions?.removeTab(guest));
    }
    // An extension's window goes with its last tab, as a window in Chrome does.
    tabs?.delete(guest);
    if (tabs?.size === 0 && !window.isDestroyed()) {
      extensionWindows.delete(window);
      window.destroy();
    }
  };
}

/**
 * Makes a page's popup, adopted as a tab of the window it is drawn in
 * (`adoptPopup` in manager.ts), a tab the extensions see in that window.
 * Returns what takes it away again.
 */
export function registerPopupTab(
  popup: WebContents,
  window: BaseWindow,
  targetId: BrowserTargetId,
): () => void {
  if (!extensions) {
    return noop;
  }
  asApp(() => extensions?.addTab(popup, window));
  tabTargets.set(popup, targetId);
  return () => {
    if (!popup.isDestroyed()) {
      asApp(() => extensions?.removeTab(popup));
    }
  };
}

/** Tells the extensions a popup's tab (`registerPopupTab`) went to another window, its page with it. */
export function movePopupTab(popup: WebContents, window: BaseWindow): void {
  asApp(() => extensions?.moveTab(popup, window));
}

/**
 * Makes a window a page opened (a sign-in popup) a tab the extensions see,
 * in that window, until its contents is destroyed, which the library
 * watches itself. An extension's menu drawn in the popup acts through the
 * tab it is in, and a tab the extensions never met answers nothing.
 */
export function registerExtensionWindow(window: BrowserWindow): void {
  if (!extensions) {
    return;
  }
  asApp(() => extensions?.addTab(window.webContents, window));
  log.info(
    `a window a page opened is a tab for the extensions guest=${window.webContents.id}`,
  );
}

/**
 * Tells the extensions which tab a person is looking at, the one change to
 * which tab is active, since a tab registered in the background stays as it
 * is, as in Chrome.
 */
export function selectExtensionTab(guest: WebContents): void {
  currentTab = guest;
  asApp(() => extensions?.selectTab(guest));
}

/**
 * Marks a tab active in its own window for the extensions, without making it
 * the tab a person is looking at (`selectExtensionTab`) unless none is yet:
 * a tab shown in a window in the background is active there all the same.
 */
export function activateExtensionTab(guest: WebContents): void {
  if (!currentTab || currentTab.isDestroyed()) {
    currentTab = guest;
  }
  asApp(() => extensions?.selectTab(guest));
}

/**
 * A tab an extension asked for (`chrome.tabs.create`) opens the way a page's
 * own new-tab link does, beside the tab a person is looking at, and resolves
 * with the guest the window mounts for it. The agent working in that page
 * hears of it as of a popup (`notePageOpenedTab`). Given an extension's
 * window, the tab counts as that window's. A file's, a folder's or the
 * app's own address (`opensInApp`) opens as its bookmark would, with no
 * page for the extension, whose ask fails.
 */
function openTabAsked(
  details: { active?: boolean; url?: string },
  into?: BaseWindow,
): Promise<[WebContents, BaseWindow]> {
  const opener =
    currentTab && !currentTab.isDestroyed()
      ? guests.get(currentTab.id)?.entry
      : undefined;
  if (!opener) {
    return Promise.reject(new Error("no tab is shown to open one beside"));
  }
  const url = details.url ?? "about:blank";
  // A file's, a folder's or the app's own address has no page to give the
  // extension: it opens as its bookmark would.
  if (opensInApp(url)) {
    publisher.publish("browser.open-in-new-tab", {
      asBookmark: true,
      background: details.active === false,
      targetId: opener.targetId,
      url,
    });
    return Promise.reject(new Error("Opened in Instrument, not as a web page"));
  }
  const tabId = StoreId.newTabId();
  const targetId = BrowserTargetIdSchema.parse(tabId);
  const opened = new Promise<[WebContents, BaseWindow]>((resolve, reject) => {
    const timer = setTimeout(() => {
      tabsAsked.delete(targetId);
      reject(new Error("the tab an extension asked for did not open"));
    }, TAB_OPEN_TIMEOUT_MS);
    tabsAsked.set(targetId, {
      ...(into === undefined ? {} : { into }),
      take: (tab, window) => {
        clearTimeout(timer);
        if (into) {
          extensionWindows
            .get(into)
            ?.set(tab, { besideId: opener.targetId, targetId });
        }
        resolve([tab, window]);
      },
    });
  });
  publisher.publish("browser.open-in-new-tab", {
    background: details.active === false,
    tabId,
    targetId: opener.targetId,
    url,
  });
  notePageOpenedTab(opener.targetId, { tabId, url });
  return opened;
}

/**
 * A window an extension asked for (`chrome.windows.create`, a password
 * manager's or a wallet's own window) opens its pages as tabs beside the tab
 * a person is looking at, in front unless it asked not to be focused, so it
 * never takes the person's focus or lands outside the group. The extension
 * gets a hidden window of its own that is never shown, which its tabs count
 * as theirs, so closing that window closes just them.
 */
async function openWindowAsked(
  details: chrome.windows.CreateData,
): Promise<BaseWindow> {
  const urls =
    details.url === undefined
      ? ["about:blank"]
      : Array.isArray(details.url)
        ? details.url
        : [details.url];
  const window = new BaseWindow({
    height: details.height ?? 600,
    show: false,
    width: details.width ?? 800,
  });
  // Never on screen, whatever the extension asks of it later.
  window.on("show", () => {
    window.hide();
  });
  extensionWindows.set(window, new Map());
  try {
    for (const [index, url] of urls.entries()) {
      await openTabAsked(
        { active: details.focused !== false && index === 0, url },
        window,
      );
    }
    // The library describes a window once, when its first tab arrives, and
    // answers `windows.create` from that; a bounds change is what has it
    // describe the window again, with every tab in it.
    window.emit("resized");
  } catch (error) {
    extensionWindows.delete(window);
    window.destroy();
    throw error;
  }
  return window;
}

/**
 * Closes a tab for an extension: a window's tab through the window's own
 * close, or main's where no window has it in a tab
 * (`closePagesNoWindowShows`), and a page's popup in a window of its own
 * (`registerExtensionWindow`) by closing its page, as Chrome's
 * `contents->Close()` does.
 */
function closeTabAsked(tab: WebContents): void {
  if (tab.isDestroyed()) {
    return;
  }
  log.info(`closing a tab for an extension guest=${tab.id}`);
  const targetId = tabTargets.get(tab);
  if (targetId) {
    publisher.publish("browser.close-page", { targetId });
  } else {
    tab.close();
  }
}

/**
 * Closes the tabs showing an extension's own pages as it unloads, as Chrome
 * does for every reason but a crash (`CleanUpTabsOnUnload`): left open, a
 * page would call an API that is no longer there.
 */
function closeTabsOf(guestSession: Session, extensionId: string): void {
  const origin = `chrome-extension://${extensionId}/`;
  for (const contents of webContents.getAllWebContents()) {
    if (
      !contents.isDestroyed() &&
      contents.session === guestSession &&
      extensions?.getTabDetails(contents) !== undefined &&
      contents.getURL().startsWith(origin)
    ) {
      closeTabAsked(contents);
    }
  }
}

/**
 * Closes a window an extension asked to close (`chrome.windows.remove`):
 * one it opened takes its tabs with it, each closing as a popup that closed
 * itself does, and an app window closes as the person closing it does.
 */
function closeWindowAsked(window: BaseWindow): void {
  if (window.isDestroyed()) {
    return;
  }
  const tabs = extensionWindows.get(window);
  if (!tabs) {
    // As the person closing it, so the window asks before it stops a chat.
    log.info(`an extension asked to close an app window id=${window.id}`);
    window.close();
    return;
  }
  extensionWindows.delete(window);
  for (const [guest, { besideId, targetId }] of tabs) {
    const host = hostOfGuest(guest);
    if (host) {
      publisher.publish("browser.popup-closed", {
        hostId: host.id,
        openerId: besideId,
        targetId,
      });
    }
  }
  window.destroy();
}
