import {
  getKeptState,
  getWindowKeptState,
  onTabGroupsKept,
} from "@/electron-main/stores/workspace/kept-state";
import {
  isPrivateAppWindow,
  openAppWindowIds,
} from "@/electron-main/windows/app-window-ids";
import {
  keptTabGroupsOf,
  TAB_GROUPS_KEY,
  TabGroupMemberSchema,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { SCREENS } from "@/shared/instrument-screens";
import {
  type ComputerTabGroups,
  type FileGroup,
  type FileTab,
  TAB_GROUPS_FILE_FORMAT,
  TAB_GROUPS_FILE_NAME,
  type TabGroupsFile,
  TabGroupsFileSchema,
} from "@/shared/tab-groups-file";
import {
  addressOnThisComputer,
  type ComputerPlaces,
  type DeviceId,
  DeviceIdSchema,
  readDeviceFile,
  runningDevicesFolder,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isEqual } from "radashi";
import { z } from "zod";

import { createScopedLogger } from "../lib/electron-logger";
import { getWorkspaceFolder } from "../lib/get-workspace-folder";

const log = createScopedLogger("tabGroupsFile");

/**
 * How long after the tab groups change the file is written: at most once in
 * this long while tabs move, since each write sends the whole file to the
 * sync engine again, and another computer only has to be close.
 */
const WRITE_AFTER_MS = 10_000;

/** How old another computer's list gets before History leaves it out: a computer no longer in use. */
const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** The address of a new tab no one has used, which another computer has no reason to open. */
const NEW_TAB_HREF = "/chats";

/** History's own address, only the way to something else, as its Recently closed leaves it out too. */
const HISTORY_HREF = SCREENS.activity.href;

/** What the file reads of a kept tab: a page's address and title, or a screen's route. */
const KeptTabSchema = z.object({
  href: z.string().optional(),
  kind: z.string(),
  openedUrl: z.string().optional(),
  side: z.literal(1).optional(),
  title: z.string().optional(),
  url: z.string().optional(),
});

/** A kept tab as another computer opens it, or none for one with nothing to open there. */
function fileTabOf(tab: z.output<typeof KeptTabSchema>): FileTab | undefined {
  if (tab.kind === "page") {
    const url = tab.url ?? tab.openedUrl;
    return url === undefined
      ? undefined
      : { kind: "page", url, ...(tab.title ? { title: tab.title } : {}) };
  }
  return tab.kind === "screen" &&
    tab.href !== undefined &&
    tab.href !== NEW_TAB_HREF &&
    tab.href !== HISTORY_HREF &&
    !tab.href.startsWith(`${HISTORY_HREF}?`)
    ? { href: tab.href, kind: "screen" }
    : undefined;
}

/** One kept tab group as the file lists it; none for one with nothing to open elsewhere. */
function fileGroupOf(id: string, member: unknown): FileGroup | undefined {
  const kept = TabGroupMemberSchema.safeParse(member).data;
  if (!kept) {
    return undefined;
  }
  const sides = kept.sides.flatMap((side) => {
    const tabs: FileTab[] = [];
    let up = 0;
    for (const each of side.tabs) {
      const tab = KeptTabSchema.safeParse(each).data;
      const fileTab = tab && fileTabOf(tab);
      if (!fileTab) {
        continue;
      }
      if (each.id === side.up) {
        up = tabs.length;
      }
      tabs.push(fileTab);
    }
    return tabs.length === 0 ? [] : [{ tabs, up }];
  });
  if (sides.length === 0) {
    return undefined;
  }
  return {
    id,
    ...(kept.name ? { name: kept.name } : {}),
    ...(kept.pinned ? { pinned: true } : {}),
    ...(kept.project ? { project: kept.project } : {}),
    sides,
  };
}

/**
 * The windows whose groups the file lists: every open one but the private
 * windows, whose groups no other computer sees.
 */
function listedWindowIds(): string[] {
  return [...openAppWindowIds()].filter((id) => !isPrivateAppWindow(id));
}

/** The tab groups this computer's open windows list, pinned ones first, each once. */
function openTabGroups(): FileGroup[] {
  const ids = listedWindowIds().flatMap(
    (windowId) =>
      keptTabGroupsOf(getWindowKeptState(windowId, TAB_GROUPS_KEY)) ?? [],
  );
  const groups = [...new Set(ids)].flatMap(
    (id) =>
      fileGroupOf(id, getKeptState("groups", `${WINDOW_TABS_KEY}/${id}`)) ?? [],
  );
  return [
    ...groups.filter((group) => group.pinned),
    ...groups.filter((group) => !group.pinned),
  ];
}

let stop: (() => void) | undefined;
let writeNow: (() => void) | undefined;
let writeSoon: (() => void) | undefined;
/** The device this computer writes as, whose own file History leaves out. */
let thisDevice: DeviceId | undefined;

/**
 * Keeps this computer's `tab-groups.json` current for as long as the app
 * runs, written in the local copy, which the copier sends: written at launch, then at most every `WRITE_AFTER_MS` while the tab
 * groups change, and not at all for a change that leaves every group the
 * file lists as it was (a page's scroll, which side has the keyboard). A
 * quit writes what is waiting at once (`writeTabGroupsFileNow`).
 */
export function startTabGroupsFile(device: DeviceId): void {
  stop?.();
  thisDevice = device;
  const { devicesDir } = runningDevicesFolder();
  const ownFile = path.posix.join(device, TAB_GROUPS_FILE_NAME);
  const file = path.join(devicesDir, ownFile);
  let written: FileGroup[] | undefined;
  let timer: NodeJS.Timeout | undefined;
  const contentsNow = (): TabGroupsFile | undefined => {
    // With no window open (the last closed, or a quit closing them) the
    // file keeps the groups they had, which come back with them; a private
    // window left open counts as none.
    if (listedWindowIds().length === 0) {
      return undefined;
    }
    const groups = openTabGroups();
    return written !== undefined && isEqual(groups, written)
      ? undefined
      : {
          device,
          format: TAB_GROUPS_FILE_FORMAT,
          groups,
          writtenAt: new Date().toISOString(),
        };
  };
  const write = async () => {
    timer = undefined;
    const contents = contentsNow();
    if (!contents) {
      return;
    }
    written = contents.groups;
    try {
      const temporary = `${file}.${process.pid.toString()}.tmp`;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(temporary, `${JSON.stringify(contents)}\n`);
      await fs.promises.rename(temporary, file);
    } catch (error) {
      written = undefined;
      log.warn(`Could not write ${file}`, error);
    }
  };
  writeNow = () => {
    if (timer === undefined) {
      return;
    }
    clearTimeout(timer);
    timer = undefined;
    const contents = contentsNow();
    if (!contents) {
      return;
    }
    try {
      const temporary = `${file}.${process.pid.toString()}.tmp`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // oxlint-disable-next-line studio/no-sync-write -- the quit's last write, which app.exit would cut short
      fs.writeFileSync(temporary, `${JSON.stringify(contents)}\n`);
      fs.renameSync(temporary, file);
      // The copier may be gone by now; the next launch sends the file.
    } catch (error) {
      log.warn(`Could not write ${file}`, error);
    }
  };
  writeSoon = () => {
    timer ??= setTimeout(() => void write(), WRITE_AFTER_MS);
  };
  const stopHearing = onTabGroupsKept(writeSoon);
  stop = () => {
    stopHearing();
    clearTimeout(timer);
    writeSoon = undefined;
    writeNow = undefined;
  };
  void write();
}

/** Writes the file a moment after a window closed, whose groups are no longer open. */
export function noteAppWindowClosed(): void {
  writeSoon?.();
}

/** Writes a change still waiting, for a quit on its way out. */
export function writeTabGroupsFileNow(): void {
  writeNow?.();
}

/** The query values of a screen's route that name a file or folder. */
const PATH_PARAMS = ["file", "path", "root"];

/**
 * A group another computer listed, its files and folders named where the
 * same places are on this computer (`addressOnThisComputer`): a page's
 * `file://` address, and the paths in a screen's route.
 */
function groupOnThisComputer(
  group: FileGroup,
  places: { here: ComputerPlaces; others: ComputerPlaces[] },
): FileGroup {
  const tabOf = (tab: FileTab): FileTab => {
    if (tab.kind === "page") {
      return { ...tab, url: addressOnThisComputer(tab.url, places) };
    }
    const href = new URL(tab.href, "instrument://app");
    let isMoved = false;
    for (const param of PATH_PARAMS) {
      const value = href.searchParams.get(param);
      const moved =
        value === null ? null : addressOnThisComputer(value, places);
      if (moved !== value && moved !== null) {
        href.searchParams.set(param, moved);
        isMoved = true;
      }
    }
    return isMoved
      ? { ...tab, href: `${href.pathname}${href.search}${href.hash}` }
      : tab;
  };
  return {
    ...group,
    sides: group.sides.map((side) => ({ ...side, tabs: side.tabs.map(tabOf) })),
  };
}

/**
 * The tab groups every other computer of the workspace has open, newest list
 * first: each computer's `tab-groups.json` that reads, has a group in it and
 * was written in the last `STALE_AFTER_MS`. A file a sync engine has yet to
 * bring down, or one a newer build wrote in a shape this one cannot read, is
 * left out.
 */
export async function readTabGroupsOnOtherComputers(
  now = Date.now(),
): Promise<ComputerTabGroups[]> {
  const { devicesDir } = runningDevicesFolder();
  let folders: string[];
  try {
    folders = await fs.promises.readdir(devicesDir);
  } catch {
    return [];
  }
  const read = await Promise.all(
    folders
      .flatMap((folder) => DeviceIdSchema.safeParse(folder).data ?? [])
      .filter((folder) => folder !== thisDevice)
      .map(async (folder): Promise<ComputerTabGroups | undefined> => {
        let parsed: TabGroupsFile | undefined;
        try {
          parsed = TabGroupsFileSchema.safeParse(
            JSON.parse(
              await fs.promises.readFile(
                path.join(devicesDir, folder, TAB_GROUPS_FILE_NAME),
                "utf8",
              ),
            ),
          ).data;
        } catch {
          return undefined;
        }
        const writtenAt = parsed ? Date.parse(parsed.writtenAt) : Number.NaN;
        if (
          !parsed ||
          parsed.groups.length === 0 ||
          !(now - writtenAt < STALE_AFTER_MS)
        ) {
          return undefined;
        }
        const device = await readDeviceFile({ device: folder, devicesDir });
        const places = {
          here: { home: os.homedir(), workspace: getWorkspaceFolder() },
          others: [{ home: device?.home, workspace: device?.workspace }],
        };
        return {
          device: folder,
          groups: parsed.groups.map((group) =>
            groupOnThisComputer(group, places),
          ),
          name: device?.name,
          writtenAt,
        };
      }),
  );
  return read
    .filter((each) => each !== undefined)
    .toSorted((a, b) => b.writtenAt - a.writtenAt);
}
