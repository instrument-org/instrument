import { app, BrowserWindow, webContents } from "electron";
import { execFile } from "node:child_process";

import { createScopedLogger } from "./electron-logger";
import { liveFileWatches } from "./watch-host-file";

const log = createScopedLogger("Load");

/** How long the counts settle after a change before they are logged. */
const SETTLE_MS = 2000;

/** The least time between two lines, so a busy hour logs a line a minute at most. */
const MIN_GAP_MS = 60_000;

type GuestCounts = { asleep: number; live: number; shown: number };

/** What each window draws, by its renderer's web contents, as it last said. */
const drawnByWindow = new Map<
  number,
  { drawnGroups: number; keptScreens: number }
>();

/**
 * The workspace's host process as its last ping said: its pid, its
 * JavaScript heap, and the longest its event loop was held since the last
 * read.
 */
type HostLoad = {
  eventLoopDelayMaxMs: number;
  heapUsedBytes: number;
  pid: number;
};

let countGuests: () => GuestCounts = () => ({ asleep: 0, live: 0, shown: 0 });
let readHostLoad: () => HostLoad | undefined = () => undefined;
let countPageTabs: () => number = () => 0;
let timer: NodeJS.Timeout | undefined;
let lastAt = 0;
let lastLine = "";
/** Whether a stall asked for a line since the last one. */
let afterStall = false;

/** Where the guest counts come from: the browser view manager, once it is made. */
export function countGuestsWith(count: () => GuestCounts) {
  countGuests = count;
}

/** Where the host process's load comes from: its supervisor, while one runs. */
export function readHostLoadWith(read: () => HostLoad | undefined) {
  readHostLoad = read;
}

/** Where the page tab count comes from: the tabs main keeps, once it follows them. */
export function countPageTabsWith(count: () => number) {
  countPageTabs = count;
}

/** How many page tabs are kept across every group and window, a discarded page's included. */
export function pageTabCount() {
  return countPageTabs();
}

/** A window's renderer saying how many groups it draws and how many screens it keeps. */
export function noteDrawn(
  webContentsId: number,
  drawn: { drawnGroups: number; keptScreens: number },
) {
  drawnByWindow.set(webContentsId, drawn);
  noteLoad();
}

/**
 * Logs what the windows draw and keep alive (groups drawn, screens kept,
 * page tabs, guest pages live and asleep, files watched) and the memory the app's
 * processes use (`describeMemory`), once the counts settle after a change, a
 * minute apart at most, and only when the counts differ from the last line's.
 */
export function noteLoad() {
  if (timer) {
    return;
  }
  timer = setTimeout(
    () => {
      timer = undefined;
      const line = loadLine();
      if (line !== lastLine || afterStall) {
        afterStall = false;
        lastLine = line;
        lastAt = Date.now();
        void readMemory().then((memory) => {
          log.info(`${line} ${memory}`);
        });
      }
    },
    Math.max(SETTLE_MS, lastAt + MIN_GAP_MS - Date.now()),
  );
  timer.unref();
}

/**
 * Logs the load after the main thread stalled, whatever the counts, still a
 * minute apart at most, so the stall can be read against the memory.
 */
export function noteLoadAfterStall() {
  afterStall = true;
  noteLoad();
}

/**
 * One of the app's processes: Electron's type for it, its resident memory,
 * for a renderer, whether it draws one of the app's windows rather than
 * a page, and for a utility process, whether it is the workspace's host.
 */
type ProcessMemory = {
  host?: boolean;
  residentKb: number;
  type: string;
  window?: boolean;
};

/** The memory key each of Electron's process types is summed under. */
const MEMORY_KEYS: Record<string, string> = {
  Browser: "mainMB",
  GPU: "gpuMB",
  Tab: "renderersMB",
  Utility: "utilityMB",
};

/**
 * The app's memory as `key=value` words, in megabytes: resident memory summed
 * by process type, the share of the renderers' that draws the app's own
 * windows (`windowRenderersMB`, the rest being pages), the share of the
 * utility processes' that is the workspace's host (`hostMB`) with its
 * JavaScript heap (`hostHeapMB`) and the longest its event loop was held
 * since the line before (`hostDelayMaxMs`), the main process's footprint, which also counts what the
 * system compressed or swapped out (so a footprint well above `mainMB` is
 * main memory that has to be brought back before it is used), the system's
 * free memory and used swap, and on macOS its memory pressure level (1
 * normal, 2 warning, 4 critical). A reading the platform does not give is
 * left out.
 */
export function describeMemory(read: {
  freeKb: number;
  host?: { eventLoopDelayMaxMs: number; heapUsedBytes: number };
  mainFootprintKb?: number;
  pressure?: number;
  processes: readonly ProcessMemory[];
  swapUsedKb?: number;
}) {
  const residentKb = new Map<string, number>();
  let windowsKb: number | undefined;
  let hostKb: number | undefined;
  for (const { host, residentKb: resident, type, window } of read.processes) {
    const key = MEMORY_KEYS[type] ?? "otherMB";
    residentKb.set(key, (residentKb.get(key) ?? 0) + resident);
    if (type === "Tab" && window) {
      windowsKb = (windowsKb ?? 0) + resident;
    }
    if (host) {
      hostKb = (hostKb ?? 0) + resident;
    }
  }
  const megabytes = (kb: number) => String(Math.round(kb / 1024));
  const words = [...Object.values(MEMORY_KEYS), "otherMB"].flatMap((key) => {
    const kb = residentKb.get(key);
    return kb === undefined ? [] : [`${key}=${megabytes(kb)}`];
  });
  if (windowsKb !== undefined) {
    words.splice(
      words.findIndex((word) => word.startsWith("renderersMB=")) + 1,
      0,
      `windowRenderersMB=${megabytes(windowsKb)}`,
    );
  }
  const hostWords = [
    ...(hostKb === undefined ? [] : [`hostMB=${megabytes(hostKb)}`]),
    ...(read.host
      ? [
          `hostHeapMB=${megabytes(read.host.heapUsedBytes / 1024)}`,
          `hostDelayMaxMs=${String(Math.round(read.host.eventLoopDelayMaxMs))}`,
        ]
      : []),
  ];
  const utilityAt = words.findIndex((word) => word.startsWith("utilityMB="));
  words.splice(
    utilityAt === -1 ? words.length : utilityAt + 1,
    0,
    ...hostWords,
  );
  if (read.mainFootprintKb !== undefined) {
    words.push(`mainFootprintMB=${megabytes(read.mainFootprintKb)}`);
  }
  words.push(`freeMB=${megabytes(read.freeKb)}`);
  if (read.swapUsedKb !== undefined) {
    words.push(`swapUsedMB=${megabytes(read.swapUsedKb)}`);
  }
  if (read.pressure !== undefined) {
    words.push(`memoryPressure=${String(read.pressure)}`);
  }
  return words.join(" ");
}

/**
 * Used swap and the memory pressure level out of what `sysctl -n
 * vm.swapusage kern.memorystatus_vm_pressure_level` prints on macOS.
 */
export function parseMacMemory(text: string) {
  const used = /used = ([\d.]+)M/.exec(text)?.[1];
  const level = /^(\d+)$/m.exec(text)?.[1];
  return {
    pressure: level === undefined ? undefined : Number(level),
    swapUsedKb: used === undefined ? undefined : Number(used) * 1024,
  };
}

/** macOS keeps used swap and its pressure level where only `sysctl` reads them. */
function readMacMemory(): Promise<ReturnType<typeof parseMacMemory>> {
  return new Promise((resolve) => {
    execFile(
      "/usr/sbin/sysctl",
      ["-n", "vm.swapusage", "kern.memorystatus_vm_pressure_level"],
      { timeout: 2_000 },
      (error, stdout) => {
        resolve(parseMacMemory(error ? "" : stdout));
      },
    );
  });
}

async function readMemory() {
  const system = process.getSystemMemoryInfo();
  const [main, mac] = await Promise.all([
    process.getProcessMemoryInfo().catch(() => undefined),
    process.platform === "darwin" ? readMacMemory() : undefined,
  ]);
  // A page's guest is a view inside a window, so only the windows' own web
  // contents draw the app.
  const windowPids = new Set(
    BrowserWindow.getAllWindows().flatMap((window) =>
      window.isDestroyed() ? [] : [window.webContents.getOSProcessId()],
    ),
  );
  const host = readHostLoad();
  return describeMemory({
    freeKb: system.free,
    host,
    mainFootprintKb: main?.private,
    pressure: mac?.pressure,
    processes: app.getAppMetrics().map((metric) => ({
      host: metric.pid === host?.pid,
      residentKb: metric.memory.workingSetSize,
      type: metric.type,
      window: windowPids.has(metric.pid),
    })),
    swapUsedKb: mac ? mac.swapUsedKb : system.swapTotal - system.swapFree,
  });
}

function loadLine() {
  let drawnGroups = 0;
  let keptScreens = 0;
  for (const [id, drawn] of drawnByWindow) {
    const window = webContents.fromId(id);
    if (!window || window.isDestroyed()) {
      drawnByWindow.delete(id);
      continue;
    }
    drawnGroups += drawn.drawnGroups;
    keptScreens += drawn.keptScreens;
  }
  const guests = countGuests();
  return `load windows=${String(drawnByWindow.size)} drawnGroups=${String(drawnGroups)} keptScreens=${String(keptScreens)} pageTabs=${String(countPageTabs())} guestsLive=${String(guests.live)} guestsAsleep=${String(guests.asleep)} guestsShown=${String(guests.shown)} fileWatches=${String(liveFileWatches())}`;
}
