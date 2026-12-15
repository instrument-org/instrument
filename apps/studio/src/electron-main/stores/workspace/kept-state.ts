import type { VisitId } from "@instrument-org/workspace/electron";
import { visitIdOf } from "@/client/components/window/visit-id";
import { workspaceWindowDir } from "@/electron-main/lib/get-workspace-folder";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  type AppTabCommand,
  appTabCommand,
  applyAppTabCommand,
  freshAppTabs,
  isAppTabOp,
  keptTabsOf as appTabsOf,
} from "@/client/components/window/app-tab-ops";
import {
  applyTabGroupListCommand,
  isTabGroupListOp,
  type TabGroupListCommand,
  tabGroupListCommand,
} from "@/client/components/window/tab-group-list-ops";
import { freshTabId } from "@/client/lib/tab-actions";
import {
  appWindowIdOf,
  isPrivateAppWindow,
  isSpareAppWindow,
  openAppWindowIds,
} from "@/electron-main/windows/app-window-ids";
import { movedFilesAddress } from "@/shared/computer-href";
import {
  applyProjectWellCommand,
  isProjectWellOp,
  keptProjectWellsOf,
  PROJECT_WELLS_KEY,
  type ProjectWellCommand,
} from "@/shared/project-wells";
import { chatOfAddress } from "@/shared/tab-identity";
import type { TabsModel } from "@/shared/tabs";
import {
  APP_TABS_KEY,
  type ClosedChange,
  drawnInOfMember,
  DrawnInSchema,
  isDrawnInTab,
  isHostedPageKey,
  isNamedByLink,
  isKeptFile,
  KEPT_STATE_CHANNEL,
  type KeptFile,
  keptTabGroupsOf,
  type KeptSnapshot,
  NO_GROUP_MEMBER,
  noGroupMemberAtLaunch,
  ownerOfDrawnPage,
  SHARED_KEPT_FILES,
  SIDEBAR_OPEN_KEY,
  type TabsChanged,
  TAB_GROUPS_KEY,
  unlistedTabGroups,
  WINDOW_KEPT_FILE,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { APP_ZOOM_KEY, clampZoom } from "@/shared/zoom";
import { BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { logger } from "../../lib/electron-logger";
import { type ClosedEntry, closedListOf } from "./closed-list";
import { movedTabKeys, newTabIdsIn, visitOwnersIn } from "./tab-ids-migration";

/** The key the closes no window lists are kept under, in `layout`, until the next window to open takes them onto its closed list. */
const CLOSES_WAITING_KEY = "closes-waiting.v2";

/** The key kept in `view` once each window has its own sidebar open or closed (`copySharedSidebarOpen`). */
const SIDEBAR_OPEN_COPIED_KEY = "sidebar-open-per-window.v1";

/**
 * The key each kept file has once its tabs have moved to their own ids
 * (`moveKeptTabs`), so a file whose new keys later empty in use is never
 * moved again from the old keys left for older builds.
 */
const TABS_MOVED_KEY = "tab-ids-moved.v1";

/** The key the chats waiting for a window's sidebar are kept under, in `layout` (`createPhoneChatGroups`). */
export const PHONE_CHATS_KEY = "phone-chats.v1";

/** How long writes gather before a file is written: a burst of navigation is one write. */
const WRITE_DELAY_MS = 250;

/**
 * The windows' kept state as JSON files, one object of keys per file, each in
 * the folder `dirOf` names for it. Read whole on first use; a write lands in memory
 * at once and on disk a beat later, off the main thread, each file replaced by
 * rename so a crash mid-write leaves the old file rather than half of the new
 * one. `flush` writes at once, for a quit. With `inMemory`, nothing is read
 * or written: what a private window keeps lasts only as long as the run.
 */
export function createKeptStateStore(
  dirOf: (file: KeptFile) => string,
  {
    inMemory = false,
    keptFiles = SHARED_KEPT_FILES,
    nameOf = keptFileName,
    onSet,
  }: {
    inMemory?: boolean;
    keptFiles?: readonly KeptFile[];
    nameOf?: (file: KeptFile) => string;
    /** Hears each key set, as it lands in memory. */
    onSet?: (file: KeptFile, key: string) => void;
  } = {},
) {
  let files: Map<KeptFile, Record<string, unknown>> | null = null;
  const dirty = new Set<KeptFile>();
  /** Files that are there and could not be read, left as they are on disk. */
  const unreadable = new Set<KeptFile>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Each file's latest write, so an earlier one still on its way never lands over it. */
  const latest = new Map<KeptFile, number>();
  const nextWrite = (file: KeptFile) => {
    const write = (latest.get(file) ?? 0) + 1;
    latest.set(file, write);
    return write;
  };
  /** Files whose latest write is still on its way, which a quit's flush writes again. */
  const writing = new Set<KeptFile>();

  const pathOf = (file: KeptFile) => path.join(dirOf(file), nameOf(file));

  const loaded = () => {
    if (files) {
      return files;
    }
    files = new Map();
    for (const file of keptFiles) {
      const read = inMemory ? {} : readObject(pathOf(file));
      if (read === undefined) {
        unreadable.add(file);
      }
      files.set(file, read ?? {});
    }
    return files;
  };

  /** The files waiting to be written that can be, each with its write. */
  const takeWaiting = () => {
    clearTimeout(timer);
    timer = undefined;
    const waiting = [...dirty].flatMap((file) => {
      const target = pathOf(file);
      if (unreadable.has(file)) {
        logger.warn(
          `Not writing kept state over ${target}, which could not be read`,
        );
        return [];
      }
      return [{ file, keys: loaded().get(file) ?? {}, target }];
    });
    const isWhole = waiting.length === dirty.size;
    dirty.clear();
    return { isWhole, waiting };
  };

  /** Writes what is waiting at once, and says whether all of it reached the disk. */
  const flush = () => {
    for (const file of writing) {
      dirty.add(file);
    }
    writing.clear();
    const { isWhole, waiting } = takeWaiting();
    let isWritten = isWhole;
    for (const { file, keys, target } of waiting) {
      nextWrite(file);
      try {
        writeObject(target, keys);
      } catch (error) {
        logger.error(`Could not write kept state to ${target}`, error);
        isWritten = false;
      }
    }
    return isWritten;
  };

  /** Writes what is waiting without holding up the main thread. */
  const flushLater = () => {
    for (const { file, keys, target } of takeWaiting().waiting) {
      const write = nextWrite(file);
      writing.add(file);
      writeObjectLater(target, keys, () => latest.get(file) === write)
        .catch((error: unknown) => {
          logger.error(`Could not write kept state to ${target}`, error);
        })
        .finally(() => {
          if (latest.get(file) === write) {
            writing.delete(file);
          }
        });
    }
  };

  return {
    /** Drops what is waiting to be written, and any write on its way, for a file about to be removed. */
    discard: () => {
      clearTimeout(timer);
      timer = undefined;
      dirty.clear();
      writing.clear();
      for (const file of keptFiles) {
        nextWrite(file);
      }
    },
    flush,
    get: (file: KeptFile, key: string): unknown => loaded().get(file)?.[key],
    /** Whether a file of the store could not be read, so what it answers for it is not what is on disk. */
    hasUnreadable: () => {
      loaded();
      return unreadable.size > 0;
    },
    set: (file: KeptFile, key: string, value: unknown) => {
      const current = loaded().get(file) ?? {};
      if (value === undefined) {
        const { [key]: _removed, ...rest } = current;
        loaded().set(file, rest);
      } else {
        loaded().set(file, { ...current, [key]: value });
      }
      if (!inMemory) {
        dirty.add(file);
        timer ??= setTimeout(flushLater, WRITE_DELAY_MS);
      }
      onSet?.(file, key);
    },
    /** Every file's keys, for a window loading. */
    snapshot: (): KeptSnapshot => Object.fromEntries(loaded()),
  };
}

/** Where each window's own file lives, beside the files every window shares. */
const WINDOWS_FOLDER = "windows";

/** What a kept file is called in the folder it lives in. */
function keptFileName(file: KeptFile): string {
  return `${file}.json`;
}

/**
 * A kept file written whole, replaced by rename so a crash mid-write leaves
 * the old file rather than half of the new one.
 */
function writeObject(target: string, keys: Record<string, unknown>) {
  const temporary = temporaryOf(target);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(temporary, `${JSON.stringify(keys)}\n`);
  fs.renameSync(temporary, target);
}

/**
 * {@link writeObject} off the main thread. The rename happens only while
 * `isLatest` says no later write has started, and in the same turn as that
 * check, so a later write, synchronous or not, is never overtaken.
 */
async function writeObjectLater(
  target: string,
  keys: Record<string, unknown>,
  isLatest: () => boolean,
) {
  const text = `${JSON.stringify(keys)}\n`;
  const temporary = temporaryOf(target);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  await fs.promises.writeFile(temporary, text);
  if (isLatest()) {
    fs.renameSync(temporary, target);
  } else {
    await fs.promises.rm(temporary, { force: true });
  }
}

let temporaries = 0;

/** A file beside `target` that no other write is using. */
function temporaryOf(target: string) {
  temporaries += 1;
  return `${target}.${process.pid.toString()}.${temporaries.toString()}.tmp`;
}

/**
 * Writes every Files address in where the person left off (a tab's, and a
 * step of its history: `/files?root=<path>`) naming its folder or its file
 * where a move took it (`where`), so a tab left in the workspace's own folder
 * opens where that folder is now. Written once, by the move that made it,
 * into the file a window reads as it loads, which is why it names the folder
 * the window state is kept in rather than reading the open workspace's.
 *
 * Safe to run again: an address already naming where its folder is is left
 * alone. A file that cannot be read or written is left for the next launch,
 * and nothing here throws.
 */
export function rewriteFolderAddresses(
  windowDir: string,
  where: (hostPath: string) => string,
): string[] {
  const windowsDir = path.join(windowDir, WINDOWS_FOLDER);
  let windowFiles: string[] = [];
  try {
    windowFiles = fs
      .readdirSync(windowsDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => path.join(windowsDir, name));
  } catch {
    // A workspace no window of this build has opened has none.
  }
  return [
    ...SHARED_KEPT_FILES.map((file) =>
      path.join(windowDir, keptFileName(file)),
    ),
    ...windowFiles,
  ].flatMap((file) => rewriteAddressesIn(file, where));
}

function rewriteAddressesIn(
  file: string,
  where: (hostPath: string) => string,
): string[] {
  let rewritten = 0;
  const visit = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (!value.startsWith("/files?")) {
        return value;
      }
      const moved = movedFilesAddress(value, (hostPath) =>
        path.isAbsolute(hostPath) ? where(hostPath) : hostPath,
      );
      if (moved !== value) {
        rewritten += 1;
      }
      return moved;
    }
    if (Array.isArray(value)) {
      return value.map(visit);
    }
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, visit(entry)]),
      );
    }
    return value;
  };
  const keys = Object.fromEntries(
    Object.entries(readObject(file) ?? {}).map(([key, value]) => [
      key,
      visit(value),
    ]),
  );
  if (rewritten === 0) {
    return [];
  }
  try {
    writeObject(file, keys);
  } catch (error) {
    return [`left ${file} as it is (${String(error)})`];
  }
  return [
    `wrote ${rewritten.toString()} address(es) where they went in ${file}`,
  ];
}

/**
 * A file's object, or an empty one for a file that is missing; undefined for
 * one that is there and could not be read (another program holding it, a
 * refused folder), which is no reason to write over it. A file that is not
 * an object of JSON is set aside under another name first (`setAside`), so
 * the next write starts a new one and the old stays for a person to look at;
 * one that cannot be set aside is not read at all.
 */
function readObject(file: string): Record<string, unknown> | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    logger.warn(`Could not read kept state in ${file}`, error);
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value));
    }
  } catch {
    // Set aside below with the case of JSON that is not an object.
  }
  return setAside(file) ? {} : undefined;
}

/** A kept file that is not an object of JSON, renamed beside itself; false when it could not be. */
function setAside(file: string): boolean {
  const aside = `${file}.corrupt-${Date.now().toString()}`;
  try {
    fs.renameSync(file, aside);
  } catch (error) {
    logger.warn(`Could not set aside kept state in ${file}`, error);
    return false;
  }
  logger.warn(
    `Set aside kept state in ${file}, not a JSON object, as ${aside}`,
  );
  return true;
}

let STORE: null | ReturnType<typeof createKeptStateStore> = null;

const tabGroupsListeners = new Set<() => void>();

/** Hears every change to a tab group or to the groups a window lists; answers what stops it. */
export function onTabGroupsKept(listener: () => void): () => void {
  tabGroupsListeners.add(listener);
  return () => {
    tabGroupsListeners.delete(listener);
  };
}

function tellTabGroupsKept(_file: KeptFile, key: string) {
  if (key === TAB_GROUPS_KEY || key.startsWith(`${WINDOW_TABS_KEY}/`)) {
    for (const listener of tabGroupsListeners) {
      listener();
    }
  }
}

/**
 * Where the person left off and how they like things laid out are this
 * computer's, whose screens and paths they are measured against.
 */
function getStore() {
  if (!STORE) {
    STORE = createKeptStateStore(() => workspaceWindowDir(), {
      onSet: tellTabGroupsKept,
    });
    copySharedSidebarOpen(STORE);
    moveKeptTabs(STORE);
    // A launch starts with only the groups some window lists, and with no
    // page an agent opened with no tab, whose guest went with the last run.
    sweepTabGroups();
    sweepTablessPages();
  }
  return STORE;
}

let PRIVATE_GROUPS: null | ReturnType<typeof createKeptStateStore> = null;

/**
 * The private windows' tab groups, in memory only and never in `groups.json`:
 * the private windows share them as the others share theirs, so a tab moves
 * between private windows as it does between the others, and never between
 * a private window and another. Gone once the last private window is.
 */
function privateGroupsStore() {
  PRIVATE_GROUPS ??= createKeptStateStore(() => "", {
    inMemory: true,
    keptFiles: ["groups"],
    onSet: tellTabGroupsKept,
  });
  return PRIVATE_GROUPS;
}

/**
 * The groups a window's tabs are in: the private windows' for a private
 * window, or for main's own ask on a private chat's behalf (`isPrivate`).
 */
function groupsStoreOf(
  windowId: string | undefined,
  isPrivate = windowId !== undefined && isPrivateAppWindow(windowId),
) {
  return isPrivate ? privateGroupsStore() : getStore();
}

const windowStores = new Map<string, ReturnType<typeof createKeptStateStore>>();

/**
 * What one window keeps for itself, in a file named for it; a private
 * window's in memory only.
 */
function windowStoreOf(windowId: string) {
  const known = windowStores.get(windowId);
  if (known) {
    return known;
  }
  const store = createKeptStateStore(
    () => path.join(workspaceWindowDir(), WINDOWS_FOLDER),
    {
      inMemory: isPrivateAppWindow(windowId),
      keptFiles: [WINDOW_KEPT_FILE],
      nameOf: () => `${windowId}.json`,
      onSet: tellTabGroupsKept,
    },
  );
  windowStores.set(windowId, store);
  // A window's tabs are read only once every kept file's have moved.
  getStore();
  return store;
}

/** What a window keeps for itself, by key, for handing all of it to another. */
export function windowKeptKeys(windowId: string) {
  return Object.keys(
    windowStoreOf(windowId).snapshot()[WINDOW_KEPT_FILE] ?? {},
  );
}

/** One value a window keeps for itself, for what the main process does with its tabs. */
export function getWindowKeptState(windowId: string, key: string): unknown {
  return windowStoreOf(windowId).get(WINDOW_KEPT_FILE, key);
}

/**
 * One value a window keeps for itself, read from its file without loading the
 * window's store: read before the workspace's upgrade (`launch-page.ts`),
 * which can rewrite the file on disk, a loaded store would go on serving
 * and writing what the upgrade replaced.
 */
export function peekWindowKeptState(windowId: string, key: string): unknown {
  return readObject(
    path.join(workspaceWindowDir(), WINDOWS_FOLDER, `${windowId}.json`),
  )?.[key];
}

/** A value a window opens with, written before it loads. */
export function setWindowKeptState(
  windowId: string,
  key: string,
  value: unknown,
) {
  windowStoreOf(windowId).set(WINDOW_KEPT_FILE, key, value);
}

/** A value a window keeps, written from outside it and told to its page as it runs. */
export function tellWindowKeptState(
  windowId: string,
  contents: Electron.WebContents,
  key: string,
  value: unknown,
) {
  setWindowKeptState(windowId, key, value);
  if (!contents.isDestroyed()) {
    contents.send(KEPT_STATE_CHANNEL.changed, WINDOW_KEPT_FILE, key, value);
  }
}

/**
 * A close put on the closed list by main, as an agent's is: on the list of
 * the open window listing its group, else of the window closed to come back
 * that lists it, else kept for the next window to open (`takeClosesWaiting`).
 */
export function putOnClosedList(
  group: string,
  add: (model: TabsModel) => TabsModel,
) {
  const listers = everyWindowId().filter(
    (id) =>
      keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY))?.includes(
        group,
      ) === true,
  );
  const open = openAppWindowIds();
  const windowId = listers.find((id) => open.has(id)) ?? listers[0];
  if (windowId === undefined) {
    const waiting = closesWaiting();
    setKeptState(
      "layout",
      CLOSES_WAITING_KEY,
      add({ recentlyClosed: waiting, selectedId: null, tabs: [] })
        .recentlyClosed,
    );
    return;
  }
  // What the close puts on a list, read over an empty one.
  const { recentlyClosed: added } = add({
    recentlyClosed: [],
    selectedId: null,
    tabs: [],
  });
  changeClosedList(windowId, { added, forgotten: [] });
}

/**
 * Changes a window's closed list from main, as one change to its tabs after
 * whatever it asked before (`changeAppTabs`), and tells an open window what
 * its tabs are now.
 */
export function changeClosedList(windowId: string, change: ClosedChange) {
  if (change.added.length === 0 && change.forgotten.length === 0) {
    return;
  }
  const changes = changeAppTabs(
    windowId,
    appTabCommand("closedChanged", change),
  );
  const contents = openContentsOf(windowId);
  if (contents !== undefined && changes.length > 0) {
    contents.send(KEPT_STATE_CHANNEL.tabsChanged, {
      changes,
    } satisfies TabsChanged);
  }
}

/**
 * Applies one change to a window's own tabs (`app-tab-ops.ts`) as they are
 * kept now, and keeps the result: main is the one writer of a window's tabs,
 * so changes asked by the window and made by main land one after another.
 * Tabs kept with none to show start from one tab at the inbox, as the window
 * would draw them, and whatever else the kept object has stays, for a build
 * that added to it. Answers what changed, nothing where nothing did.
 */
export function changeAppTabs(
  windowId: string,
  command: AppTabCommand,
): TabsChanged["changes"] {
  const stored = getWindowKeptState(windowId, APP_TABS_KEY);
  const applied = applyAppTabCommand(
    appTabsOf(stored, freshAppTabs(freshTabId())),
    command,
  );
  // A private window brings nothing back, as an Incognito window has no
  // tab restore: nothing it closes is kept to reopen.
  const after = isPrivateAppWindow(windowId)
    ? { ...applied, recentlyClosed: [] }
    : applied;
  const value =
    typeof stored === "object" && stored !== null && !Array.isArray(stored)
      ? { ...stored, ...after }
      : after;
  if (JSON.stringify(value) === JSON.stringify(stored)) {
    return [];
  }
  setWindowKeptState(windowId, APP_TABS_KEY, value);
  return [[WINDOW_KEPT_FILE, APP_TABS_KEY, value]];
}

/** The closes kept for the next window to open (`putOnClosedList`). */
function closesWaiting(): ClosedEntry[] {
  return closedListOf(getStore().get("layout", CLOSES_WAITING_KEY)) ?? [];
}

/**
 * Changes the groups a window lists (`tab-group-list-ops.ts`) as they are
 * kept now, and keeps the result: main is the one writer of the list. A
 * window that has kept no list keeps none for a change that leaves it so.
 * Answers what changed, nothing where nothing did.
 */
export function changeTabGroupList(
  windowId: string,
  command: TabGroupListCommand,
): TabsChanged["changes"] {
  const after = applyTabGroupListCommand(
    keptTabGroupsOf(getWindowKeptState(windowId, TAB_GROUPS_KEY)) ?? null,
    command,
  );
  return after === null ? [] : keepTabGroupList(windowId, after);
}

/**
 * Keeps the groups a window lists, as every change to them is kept: the
 * groups an open window lists come off the windows closed to come back
 * (`takeOffClosedWindows`), and every window hears the groups open
 * elsewhere changed. Null keeps no list, as a strip carried from a window
 * that kept none takes. Answers what changed, nothing where nothing did.
 */
function keepTabGroupList(
  windowId: string,
  after: null | readonly string[],
): TabsChanged["changes"] {
  const stored = getWindowKeptState(windowId, TAB_GROUPS_KEY);
  const value = after ?? undefined;
  if (JSON.stringify(value) === JSON.stringify(stored)) {
    return [];
  }
  setWindowKeptState(windowId, TAB_GROUPS_KEY, value);
  if (after !== null && openAppWindowIds().has(windowId)) {
    takeOffClosedWindows(after);
  }
  publisher.publish("window.tab-groups-changed", null);
  return [[WINDOW_KEPT_FILE, TAB_GROUPS_KEY, value]];
}

/**
 * A change main makes to the groups a window lists, by name
 * (`changeTabGroupList`), told to the window's page, which may be a spare's
 * that no window id names yet.
 */
export function tellTabGroupListChange(
  windowId: string,
  contents: Electron.WebContents,
  command: TabGroupListCommand,
) {
  tellTabsChanged(contents, changeTabGroupList(windowId, command));
}

/**
 * The groups a window lists set whole by main, as a carried strip takes
 * another window's, kept as every change to them is (`keepTabGroupList`)
 * and told to the window's page.
 */
export function tellTabGroupList(
  windowId: string,
  contents: Electron.WebContents,
  value: unknown,
) {
  tellTabsChanged(
    contents,
    keepTabGroupList(windowId, keptTabGroupsOf(value) ?? null),
  );
}

function tellTabsChanged(
  contents: Electron.WebContents,
  changes: TabsChanged["changes"],
) {
  if (changes.length > 0 && !contents.isDestroyed()) {
    contents.send(KEPT_STATE_CHANNEL.tabsChanged, {
      changes,
    } satisfies TabsChanged);
  }
}

/**
 * Changes the projects pinned to the sidebar as wells on this computer
 * (`project-wells.ts`) as they are kept now, keeps the result and has every
 * window take it: main is the one writer of the wells. Answers what
 * changed, nothing where nothing did.
 */
export function changeProjectWells(
  command: ProjectWellCommand,
): TabsChanged["changes"] {
  const stored = getStore().get("layout", PROJECT_WELLS_KEY);
  const after = applyProjectWellCommand(
    keptProjectWellsOf(stored) ?? null,
    command,
  );
  if (after === null || JSON.stringify(after) === JSON.stringify(stored)) {
    return [];
  }
  changeKeptState("layout", PROJECT_WELLS_KEY, after);
  return [["layout", PROJECT_WELLS_KEY, after]];
}

/**
 * One change a window asked of a value that main alone writes, by the
 * value's key (`TabsAsk.windowKey`): the window's own tabs or the groups it
 * lists, or the wells every window shows. Nothing for a key or a change
 * main does not know.
 */
export function changeWindowKept(
  windowId: string,
  key: string,
  { arg, op }: { arg: unknown; op: string },
): TabsChanged["changes"] {
  if (key === APP_TABS_KEY && isAppTabOp(op)) {
    return changeAppTabs(windowId, { arg, op });
  }
  if (key === TAB_GROUPS_KEY && isTabGroupListOp(op)) {
    return changeTabGroupList(windowId, { arg, op });
  }
  if (key === PROJECT_WELLS_KEY && isProjectWellOp(op)) {
    return changeProjectWells({ arg, op });
  }
  return [];
}

/**
 * A window's tabs as it loads: a tab at the inbox where it has none, and the
 * closes no window listed taken onto its closed list, but for a spare's,
 * whose tabs are written over as it is adopted, so the closes wait for a
 * window of the person's, and a private window's, which keeps none.
 */
function settleAppTabsOnLoad(windowId: string) {
  const waiting =
    isSpareAppWindow(windowId) || isPrivateAppWindow(windowId)
      ? []
      : closesWaiting();
  changeAppTabs(
    windowId,
    appTabCommand("closedChanged", { added: waiting, forgotten: [] }),
  );
  if (waiting.length > 0) {
    setKeptState("layout", CLOSES_WAITING_KEY, undefined);
  }
}

/** The page of a window that is open; none for one closed to come back. */
function openContentsOf(windowId: string) {
  return BrowserWindow.getAllWindows()
    .map((window) => window.webContents)
    .find((each) => !each.isDestroyed() && appWindowIdOf(each.id) === windowId);
}

/** Every window with a file of its own on disk, open or closed to come back. */
function windowIdsOnDisk() {
  const windowsDir = path.join(workspaceWindowDir(), WINDOWS_FOLDER);
  return fs.existsSync(windowsDir)
    ? fs
        .readdirSync(windowsDir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -".json".length))
    : [];
}

/** Every window that keeps something, open or closed to come back, on disk and in memory alike. */
function everyWindowId() {
  return [...new Set([...windowIdsOnDisk(), ...windowStores.keys()])];
}

/**
 * Gives each window on disk the sidebar open or closed as every window shared
 * it in earlier builds, once, so no window's sidebar changes on the first
 * launch of a build that keeps it per window. A window opened after keeps
 * none until it is toggled, and opens with the sidebar out. The shared value
 * stays in `view` for an earlier build to read.
 */
function copySharedSidebarOpen(store: ReturnType<typeof createKeptStateStore>) {
  if (store.get("view", SIDEBAR_OPEN_COPIED_KEY) === true) {
    return;
  }
  const shared = store.get("view", SIDEBAR_OPEN_KEY);
  if (typeof shared === "boolean") {
    for (const id of windowIdsOnDisk()) {
      const own = windowStoreOf(id);
      if (
        !own.hasUnreadable() &&
        own.get(WINDOW_KEPT_FILE, SIDEBAR_OPEN_KEY) === undefined
      ) {
        own.set(WINDOW_KEPT_FILE, SIDEBAR_OPEN_KEY, shared);
      }
    }
  }
  store.set("view", SIDEBAR_OPEN_COPIED_KEY, true);
}

/**
 * Moves the tabs every kept file holds to the keys where a tab has an id of
 * its own (`tab-ids-migration.ts`), once, before any window reads them, and
 * marks each file moved (`TABS_MOVED_KEY`). A file that cannot be read is
 * left to its next launch.
 */
function moveKeptTabs(store: ReturnType<typeof createKeptStateStore>) {
  let moves: ReturnType<typeof keptTabMoves>;
  try {
    moves = keptTabMoves(store);
  } catch (error) {
    logger.warn("Could not move the kept tabs to their new keys", error);
    return;
  }
  for (const { file, keys, store: own } of moves) {
    for (const [key, value] of Object.entries(keys)) {
      own.set(file, key, value);
    }
  }
}

/**
 * The keys each kept file gains as its tabs move (`movedTabKeys`), worked out
 * for every file before any is written, so a move that fails part way writes
 * none and the old keys stay the ones read.
 */
function keptTabMoves(store: ReturnType<typeof createKeptStateStore>) {
  type Kept = {
    file: KeptFile;
    keys: Record<string, unknown>;
    readable: boolean;
    store: ReturnType<typeof createKeptStateStore>;
  };
  const kept = [
    ...SHARED_KEPT_FILES.map(
      (file): Kept => ({
        file,
        keys: store.snapshot()[file] ?? {},
        readable: true,
        store,
      }),
    ),
    ...windowIdsOnDisk().map((id): Kept => {
      const own = windowStoreOf(id);
      const readable = !own.hasUnreadable();
      return {
        file: WINDOW_KEPT_FILE,
        keys: readable ? (own.snapshot()[WINDOW_KEPT_FILE] ?? {}) : {},
        readable,
        store: own,
      };
    }),
  ];
  const newIds = new Map(kept.flatMap(({ keys }) => [...newTabIdsIn(keys)]));
  const visitOwners = new Map(
    kept.flatMap(({ keys }) => [...visitOwnersIn(keys)]),
  );
  return kept.map(({ file, keys, readable, store: own }) => ({
    file,
    keys:
      !readable || keys[TABS_MOVED_KEY] === true
        ? {}
        : {
            ...movedTabKeys(keys, newIds, visitOwners),
            [TABS_MOVED_KEY]: true,
          },
    store: own,
  }));
}

/**
 * Every other window of the same kind's kept value of a key, for windows on
 * disk and in memory alike: a private window's for a private window, and
 * every other's for the rest.
 */
function otherWindowsValues(key: string, exceptId: string | undefined) {
  const isPrivate = exceptId !== undefined && isPrivateAppWindow(exceptId);
  return everyWindowId().flatMap((id) => {
    if (id === exceptId || isPrivateAppWindow(id) !== isPrivate) {
      return [];
    }
    const value = getWindowKeptState(id, key);
    return value === undefined ? [] : [value];
  });
}

/**
 * Takes the groups an open window lists off every window closed to come
 * back, so reopening one never brings up a group another window has open:
 * a group is open in one window at a time.
 */
function takeOffClosedWindows(groups: readonly string[]) {
  if (groups.length === 0) {
    return;
  }
  const open = openAppWindowIds();
  for (const id of everyWindowId()) {
    const listed = keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY));
    if (open.has(id) || !listed?.some((group) => groups.includes(group))) {
      continue;
    }
    setWindowKeptState(
      id,
      TAB_GROUPS_KEY,
      listed.filter((group) => !groups.includes(group)),
    );
  }
}

/**
 * Removes the tab groups no window lists any more, or with no tabs
 * (`unlistedTabGroups`), and tells the open windows they went.
 */
function sweepTabGroups() {
  // A file that could not be read answers as empty, so the groups it lists
  // would read as listed by no window; whatever cannot be read keeps them.
  const ids = everyWindowId();
  if (
    getStore().hasUnreadable() ||
    ids.some((id) => windowStoreOf(id).hasUnreadable())
  ) {
    logger.warn("Kept every tab group, since a kept file could not be read");
    return;
  }
  const waiting = chatsWaitingForWindow();
  const listed = new Set([
    ...ids.flatMap(
      (id) => keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY)) ?? [],
    ),
    // A chat's group waiting for the next window to list it.
    ...keptGroupedTabs().flatMap((tab) =>
      tab.href !== undefined && waiting.includes(chatOfAddress(tab.href) ?? "")
        ? [tab.group]
        : [],
    ),
  ]);
  const gone = unlistedTabGroups(getStore().snapshot().groups ?? {}, listed);
  for (const key of gone) {
    getStore().set("groups", key, undefined);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(KEPT_STATE_CHANNEL.changed, "groups", key);
      }
    }
  }
  if (gone.length > 0) {
    logger.info(
      `Removed ${gone.length.toString()} tab group(s) no window lists`,
    );
    publisher.publish("window.tab-groups-changed", null);
  }
}

/**
 * Removes the private tab groups no private window lists any more, or with
 * no tabs, and tells the private windows they went; every one of them once
 * no private window is left.
 */
function sweepPrivateGroups() {
  const store = PRIVATE_GROUPS;
  if (!store) {
    return;
  }
  const privateIds = [...windowStores.keys()].filter(isPrivateAppWindow);
  if (privateIds.length === 0) {
    PRIVATE_GROUPS = null;
    publisher.publish("window.tab-groups-changed", null);
    return;
  }
  const listed = new Set(
    privateIds.flatMap(
      (id) => keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY)) ?? [],
    ),
  );
  const gone = unlistedTabGroups(store.snapshot().groups ?? {}, listed);
  for (const key of gone) {
    store.set("groups", key, undefined);
    tellWindowsKept("groups", key, undefined, { isPrivate: true });
  }
  if (gone.length > 0) {
    publisher.publish("window.tab-groups-changed", null);
  }
}

/**
 * Removes the pages agents opened with no tab (`noGroupMemberAtLaunch`),
 * whose guests went with the last run, as a launch first reads the tabs.
 */
function sweepTablessPages() {
  if (getStore().hasUnreadable()) {
    return;
  }
  const key = `${WINDOW_TABS_KEY}/${NO_GROUP_MEMBER}`;
  const member = getStore().get("groups", key);
  const kept = noGroupMemberAtLaunch(member);
  if (kept === member) {
    return;
  }
  getStore().set("groups", key, kept);
  logger.info("Removed the pages agents opened with no tab in the last run");
}

/**
 * Forgets what a window kept, once it can no longer come back, and the tab
 * groups only it listed. A private window has nothing on disk, and with the
 * last of them goes every private tab group.
 */
export function forgetWindowKeptState(windowId: string) {
  windowStores.get(windowId)?.discard();
  windowStores.delete(windowId);
  if (isPrivateAppWindow(windowId)) {
    sweepPrivateGroups();
    return;
  }
  const file = path.join(
    workspaceWindowDir(),
    WINDOWS_FOLDER,
    `${windowId}.json`,
  );
  try {
    fs.rmSync(file, { force: true });
  } catch (error) {
    // Another program holding it, and this runs as a window closes.
    logger.warn(`Could not remove kept state in ${file}`, error);
  }
  sweepTabGroups();
}

/** One kept value, for the main process's own use of what a window keeps. */
export function getKeptState(file: KeptFile, key: string): unknown {
  return getStore().get(file, key);
}

/**
 * Sets one kept value from the main process, for a window that has not loaded
 * yet: one already open does not hear of it.
 */
export function setKeptState(file: KeptFile, key: string, value: unknown) {
  getStore().set(file, key, value);
}

/**
 * Tells every open window a value was kept, but for the one that kept it. A
 * key of `groups` goes only to the windows that share that store
 * (`isSharedWith`): the private windows' groups to the private windows, and
 * the rest to the rest.
 */
function tellWindowsKept(
  file: KeptFile,
  key: string,
  value: unknown,
  {
    except,
    isPrivate = false,
  }: { except?: Electron.WebContents; isPrivate?: boolean } = {},
) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (
      !window.isDestroyed() &&
      window.webContents !== except &&
      (file !== "groups" || isSharedWith(window.webContents.id, isPrivate))
    ) {
      window.webContents.send(KEPT_STATE_CHANNEL.changed, file, key, value);
    }
  }
}

/**
 * Whether a web contents shares the tab groups of a private window
 * (`isPrivate`) or of the others: a private window's page, or any other's.
 */
export function isSharedWith(webContentsId: number, isPrivate: boolean) {
  const windowId = appWindowIdOf(webContentsId);
  return (windowId !== undefined && isPrivateAppWindow(windowId)) === isPrivate;
}

/** Keeps a value from the main process and has every open window take it. */
export function changeKeptState(file: KeptFile, key: string, value: unknown) {
  setKeptState(file, key, value);
  tellWindowsKept(file, key, value);
}

/** A kept tab group's tabs, as much of them as main reads (`WINDOW_TABS_KEY`). */
export const KeptTabGroupSchema = z.object({
  sides: z.array(
    z.object({
      tabs: z.array(
        z.object({
          /** On a page drawn inside a surface, where (`drawnInOfMember`). */
          drawnIn: DrawnInSchema.optional().catch(undefined),
          href: z.string().optional(),
          id: z.string(),
          openedBy: z.string().optional(),
          promptedAt: z.number().optional(),
          /** Where a page tab stands, a file's page at its `file:` URL. */
          url: z.string().optional(),
          /** The id what it shows goes by, where that is not its own. */
          visitId: z.string().optional(),
        }),
      ),
    }),
  ),
});

/**
 * What main reads of a kept tab group's own: its name, whether a link gave
 * it, and when it last came up. A build that only took names from links kept
 * the name as `linkGroup`.
 */
const KeptGroupOwnSchema = z.object({
  linkGroup: z.string().optional(),
  name: z.string().optional(),
  namedByLink: z.literal(true).optional().catch(undefined),
  shownAt: z.number().optional(),
});

/**
 * Every kept tab group a link named (`isNamedByLink`), with the name and when
 * it last came up: the groups a later link with the name joins.
 */
export function keptLinkGroupNames() {
  const prefix = `${WINDOW_TABS_KEY}/`;
  const groups = getStore().snapshot().groups ?? {};
  return Object.entries(groups).flatMap(([key, value]) => {
    const own = key.startsWith(prefix)
      ? KeptGroupOwnSchema.safeParse(value).data
      : undefined;
    const name = own?.name ?? own?.linkGroup;
    return own === undefined || name === undefined || !isNamedByLink(own)
      ? []
      : [
          {
            group: key.slice(prefix.length),
            name,
            ...(own.shownAt === undefined ? {} : { shownAt: own.shownAt }),
          },
        ];
  });
}

/** Every tab kept in a tab group, with its group's key; none of a private window's. */
export function keptGroupedTabs() {
  return groupedTabsIn(getStore().snapshot().groups ?? {});
}

/** Every tab in some kept tab groups, with its group's key. */
function groupedTabsIn(groups: Record<string, unknown>) {
  const prefix = `${WINDOW_TABS_KEY}/`;
  return Object.entries(groups).flatMap(([key, value]) => {
    const sides = key.startsWith(prefix)
      ? KeptTabGroupSchema.safeParse(value).data?.sides
      : undefined;
    const group = key.slice(prefix.length);
    return (sides ?? []).flatMap((side) =>
      side.tabs.map((tab) => ({ ...tab, group })),
    );
  });
}

/** Every page drawn inside a window's surface, as every window keeps its own, with where it is drawn. */
function keptDrawnPages() {
  const prefix = `${WINDOW_TABS_KEY}/`;
  return everyKeptTabs().flatMap(({ keys }) =>
    Object.entries(keys).flatMap(([key, value]) => {
      const sides = isHostedPageKey(key)
        ? KeptTabGroupSchema.safeParse(value).data?.sides
        : undefined;
      return (sides ?? []).flatMap((side) =>
        side.tabs.flatMap((tab) => {
          const drawnIn = drawnInOfMember(key.slice(prefix.length), tab);
          return drawnIn === undefined ? [] : [{ drawnIn, tab }];
        }),
      );
    }),
  );
}

/**
 * The tab a page drawn inside a window's surface is drawn for, such as a
 * file's tab for its page (`ownerOfDrawnPage`), by the page's tab id, as
 * every window keeps its own; undefined for any other id.
 */
export function hostedPageOwner(tabId: string): string | undefined {
  const page = keptDrawnPages().find(
    ({ tab }) => tab.id === tabId || visitIdOf(tab) === tabId,
  );
  return page === undefined ? undefined : ownerOfDrawnPage(page);
}

/** The guests of the pages drawn inside a tab, by the tab's id, from every window that keeps one. */
export function hostedPagesOfTab(tabId: string): VisitId[] {
  return keptDrawnPages().flatMap((page) =>
    isDrawnInTab(page, tabId) ? [visitIdOf(page.tab)] : [],
  );
}

/**
 * The tab group a tab is the only tab of, by the tab's id, among the groups
 * a window shows; undefined for a tab with others beside it.
 */
function keptLoneGroupOfTab(windowId: string, key: string): string | undefined {
  const tabs = groupedTabsIn(groupsStoreOf(windowId).snapshot().groups ?? {});
  const group = tabs.find((tab) => tab.id === key)?.group;
  return tabs.filter((tab) => tab.group === group).length === 1
    ? group
    : undefined;
}

/**
 * Lists at a window the tab group a carried key takes there whole, a whole
 * group (`wholeGroup`, the group a whole group's key names) or a group's only
 * tab by its strip key, before the window it leaves lets go of it, so no
 * moment has it listed by no window: that window may close before this one
 * has taken the tab. Wherever it lands, the window taking it drops the group
 * from its list once the group is left with no tabs.
 */
export function listCarriedGroup(
  windowId: string,
  contents: Electron.WebContents,
  key: string,
  wholeGroup?: string,
) {
  const whole = wholeGroup ?? keptLoneGroupOfTab(windowId, key);
  if (whole === undefined) {
    return;
  }
  tellTabGroupListChange(
    windowId,
    contents,
    tabGroupListCommand("listGroup", { group: whole }),
  );
}

/**
 * The chat whose agent opened a tab, by the tab's id, the id of a visit an
 * earlier build named it by, or, for a file's tab, its page's
 * (`hostedPageOwner`); undefined for one the person opened.
 */
export function keptOpenerOfTab(tabId: string): string | undefined {
  const tabs = keptGroupedTabs();
  const kept =
    tabs.find((tab) => tab.id === tabId) ??
    tabs.find((tab) => visitIdOf(tab) === tabId) ??
    tabs.find((tab) => tab.id === hostedPageOwner(tabId));
  return kept?.openedBy;
}

/** The chats kept for the next window to list in its sidebar (`createPhoneChatGroups`). */
function chatsWaitingForWindow(): string[] {
  return (
    z.array(z.string()).safeParse(getStore().get("layout", PHONE_CHATS_KEY))
      .data ?? []
  );
}

/** Whether any window lists a tab group, open or closed to come back. */
function isListedByAnyWindow(group: string) {
  return everyWindowId().some(
    (id) =>
      keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY))?.includes(
        group,
      ) === true,
  );
}

/**
 * The tab group of a chat's that no window lists, open or closed, which the
 * app gave it with no window open; the next window lists it.
 */
export function chatGroupNoWindowLists(chat: string): string | undefined {
  return keptGroupedTabs().find(
    (tab) =>
      tab.href !== undefined &&
      chatOfAddress(tab.href) === chat &&
      !isListedByAnyWindow(tab.group),
  )?.group;
}

/**
 * Whether a tab group is listed by a window closed to come back and by no
 * open window: it is that window's until a window shows it.
 */
export function isGroupInClosedWindow(group: string): boolean {
  const open = openAppWindowIds();
  const listers = everyWindowId().filter(
    (id) =>
      keptTabGroupsOf(getWindowKeptState(id, TAB_GROUPS_KEY))?.includes(
        group,
      ) === true,
  );
  return listers.length > 0 && listers.every((id) => !open.has(id));
}

/**
 * Whether a tab group waits for the next window to list it: no window lists
 * it, and it has a tab of a chat kept for that window.
 */
export function isGroupWaitingForWindow(group: string): boolean {
  const waiting = chatsWaitingForWindow();
  return (
    !isListedByAnyWindow(group) &&
    keptGroupedTabs().some(
      (tab) =>
        tab.group === group &&
        tab.href !== undefined &&
        waiting.includes(chatOfAddress(tab.href) ?? ""),
    )
  );
}

/** Writes what is still waiting, at once. The quit calls it on its way out. */
export function flushKeptState() {
  STORE?.flush();
  for (const store of windowStores.values()) {
    store.flush();
  }
}

/**
 * The tabs a window's ask applies to, as they are kept now: the groups it
 * shares with the windows of its kind (`groupsStoreOf`) and the window's own.
 */
export function keptTabsOf(
  windowId: string | undefined,
  { isPrivate }: { isPrivate?: boolean } = {},
) {
  return {
    groups: groupsStoreOf(windowId, isPrivate).snapshot().groups ?? {},
    own:
      windowId === undefined
        ? {}
        : (windowStoreOf(windowId).snapshot()[WINDOW_KEPT_FILE] ?? {}),
  };
}

/**
 * Every place tabs are kept, each read alone: the groups the windows share,
 * the private windows' apart, then each window's own, for every window this
 * run has loaded. A window's own groups are named as another window's are,
 * by the tab they are drawn for, so they are never joined with another's.
 */
export function everyKeptTabs() {
  const groups: KeptFile = "groups";
  const own: KeptFile = WINDOW_KEPT_FILE;
  return [
    { file: groups, keys: getStore().snapshot().groups ?? {} },
    ...(PRIVATE_GROUPS === null
      ? []
      : [{ file: groups, keys: PRIVATE_GROUPS.snapshot().groups ?? {} }]),
    ...[...windowStores.values()].map((store) => ({
      file: own,
      keys: store.snapshot()[WINDOW_KEPT_FILE] ?? {},
    })),
  ];
}

/**
 * Keeps what an ask changed: the window's own tabs in the window's file, and
 * the groups in the store it shares with the windows of its kind.
 */
export function keepTabChanges(
  windowId: string | undefined,
  changes: TabsChanged["changes"],
  { isPrivate }: { isPrivate?: boolean } = {},
) {
  for (const [file, key, value] of changes) {
    if (file === "groups") {
      groupsStoreOf(windowId, isPrivate).set(file, key, value);
    } else if (file !== WINDOW_KEPT_FILE) {
      getStore().set(file, key, value);
    } else if (windowId !== undefined) {
      windowStoreOf(windowId).set(file, key, value);
    }
  }
}

/**
 * Answers the windows: every file, synchronously, for a preload that is
 * loading; and each write, which goes to the other windows too so a window
 * already open keeps up, unless it is what that window keeps for itself. A
 * write names one of the kept files, never a path. Registered before any
 * window exists.
 */
export function serveKeptState() {
  ipcMain.on(KEPT_STATE_CHANNEL.load, (event) => {
    const windowId = appWindowIdOf(event.sender.id);
    if (windowId !== undefined) {
      settleAppTabsOnLoad(windowId);
    }
    event.returnValue = {
      ...getStore().snapshot(),
      ...(windowId !== undefined && isPrivateAppWindow(windowId)
        ? { groups: privateGroupsStore().snapshot().groups ?? {} }
        : {}),
      ...(windowId === undefined ? {} : windowStoreOf(windowId).snapshot()),
    } satisfies KeptSnapshot;
  });
  ipcMain.on(KEPT_STATE_CHANNEL.otherWindows, (event, key: unknown) => {
    event.returnValue =
      typeof key === "string"
        ? otherWindowsValues(key, appWindowIdOf(event.sender.id))
        : [];
  });
  ipcMain.on(
    KEPT_STATE_CHANNEL.set,
    (event, file: unknown, key: unknown, value: unknown) => {
      if (!isKeptFile(file) || typeof key !== "string") {
        return;
      }
      if (key.startsWith(`${WINDOW_TABS_KEY}/`)) {
        // Main is the one writer of every tab group's tabs: a window asks
        // each change by name (`serve-tab-asks.ts`).
        logger.warn(`Not keeping a window's own write of ${key}`);
        return;
      }
      if (file === WINDOW_KEPT_FILE) {
        const windowId = appWindowIdOf(event.sender.id);
        if (key === APP_TABS_KEY || key === TAB_GROUPS_KEY) {
          // Main is the one writer of a window's tabs and the groups it
          // lists: a window asks each change by name (`changeWindowKept`).
          logger.warn(`Not keeping a window's own write of ${key}`);
          return;
        }
        if (windowId !== undefined) {
          windowStoreOf(windowId).set(file, key, value);
        }
        return;
      }
      if (file === "layout" && key === PROJECT_WELLS_KEY) {
        // Main is the one writer of the wells: a window asks each change by
        // name (`changeProjectWells`).
        logger.warn(`Not keeping a window's own write of ${key}`);
        return;
      }
      if (file === "view" && key === APP_ZOOM_KEY) {
        // The one setting a window writes here, with no route for the action
        // log to read it from (`person-actions.ts`). The log is the
        // workspace's, which this file loads ahead of, so it is loaded here.
        const zoom =
          typeof value === "number" && Number.isFinite(value)
            ? clampZoom(value)
            : 1;
        void import("../../lib/actions").then(({ recordPersonAction }) =>
          recordPersonAction({
            kind: "setting",
            name: "Zoom",
            value: `${Math.round(zoom * 100).toString()}%`,
          }),
        );
      }
      const windowId = appWindowIdOf(event.sender.id);
      const isPrivate = windowId !== undefined && isPrivateAppWindow(windowId);
      (file === "groups" ? groupsStoreOf(windowId) : getStore()).set(
        file,
        key,
        value,
      );
      tellWindowsKept(file, key, value, { except: event.sender, isPrivate });
    },
  );
}
