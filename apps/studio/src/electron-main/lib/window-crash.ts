import { type ProcessMetric } from "electron";

import { type CrashDump, crashSignature, type MinidumpFacts } from "./minidump";

/** How long after a window's renderer is gone its dump is waited for. */
export const DUMP_WAIT_MS = 3000;

/** How often the dumps are looked at while waiting. */
const DUMP_LOOK_MS = 500;

/**
 * How long before the renderer was seen gone its dump may have been written:
 * Crashpad writes it while the crashed process is held, before the process
 * ends and main hears of it.
 */
const DUMP_BEFORE_MS = 10_000;

/** The newest candidates read at each look; more is a burst of other crashes. */
const DUMPS_READ_PER_LOOK = 3;

/** A minidump file Crashpad has finished writing, and when it was written. */
export type DumpFile = { mtimeMs: number; path: string };

/** What a window crash's dump and the last process read say about it. */
export type WindowCrashFacts = {
  dump?: CrashDump & { path: string };
  /** The renderer's memory at the last read before it ended, in MB, and how long before. */
  memory?: {
    peakWorkingSetMB: number;
    privateMB?: number;
    readMsBefore: number;
    workingSetMB: number;
  };
};

/**
 * Finds what an app window's renderer left when it crashed: the minidump
 * Crashpad wrote for it, and its memory as the last read of every process
 * found it (`lastProcessRead`), since a process that has ended is in no
 * read taken after. Run only once a renderer has crashed, and only reads.
 *
 * The event that says a renderer is gone names no process id: the web
 * contents has none by then. The dump names one, so the dump is picked by
 * time and kind: written since shortly before the crash, not main's, not a
 * process the last read knew as something other than a renderer (Crashpad
 * on macOS writes no process type), and not one an earlier window crash
 * already took. Waits up to `DUMP_WAIT_MS` for it, and gives no dump past
 * that.
 */
export function createWindowCrashDiagnosis({
  lastRead,
  listDumps,
  mainPid,
  now = Date.now,
  readDump,
  wait,
}: {
  lastRead: () => { at: number; metrics: readonly ProcessMetric[] } | undefined;
  listDumps: () => Promise<DumpFile[]>;
  mainPid: number;
  now?: () => number;
  readDump: (path: string) => Promise<MinidumpFacts>;
  wait: (ms: number) => Promise<unknown>;
}) {
  const taken = new Set<string>();
  const read = new Map<string, MinidumpFacts>();

  const isWindowRenderer = (
    facts: MinidumpFacts,
    metrics: readonly ProcessMetric[] | undefined,
  ) => {
    if (facts.pid === undefined || facts.pid === mainPid) {
      return false;
    }
    if (facts.processType !== undefined && facts.processType !== "renderer") {
      return false;
    }
    const known = metrics?.find((metric) => metric.pid === facts.pid);
    return known === undefined || known.type === "Tab";
  };

  const findDump = async (
    goneAt: number,
    metrics?: readonly ProcessMetric[],
  ) => {
    const files = (await listDumps())
      .filter(
        (file) =>
          file.mtimeMs >= goneAt - DUMP_BEFORE_MS && !taken.has(file.path),
      )
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, DUMPS_READ_PER_LOOK);
    for (const file of files) {
      let facts = read.get(file.path);
      if (facts === undefined) {
        facts = await readDump(file.path);
        read.set(file.path, facts);
      }
      if (isWindowRenderer(facts, metrics)) {
        taken.add(file.path);
        return { ...facts, at: file.mtimeMs, path: file.path };
      }
    }
    return undefined;
  };

  return async (goneAt: number): Promise<WindowCrashFacts> => {
    const last = lastRead();
    let dump: WindowCrashFacts["dump"];
    for (let waited = 0; ; waited += DUMP_LOOK_MS) {
      try {
        dump = await findDump(goneAt, last?.metrics);
      } catch {
        // No dumps folder, or one that can't be read: no dump to name.
        break;
      }
      if (dump || waited >= DUMP_WAIT_MS) {
        break;
      }
      await wait(DUMP_LOOK_MS);
    }
    read.clear();
    const metric =
      dump && last?.metrics.find((candidate) => candidate.pid === dump.pid);
    return {
      ...(dump && { dump }),
      ...(metric &&
        last && {
          memory: {
            peakWorkingSetMB: toMB(metric.memory.peakWorkingSetSize),
            ...(metric.memory.privateBytes !== undefined && {
              privateMB: toMB(metric.memory.privateBytes),
            }),
            readMsBefore: Math.max(0, now() - last.at),
            workingSetMB: toMB(metric.memory.workingSetSize),
          },
        }),
    };
  };
}

function toMB(kb: number) {
  return Math.round(kb / 1024);
}

/**
 * The dump as a renderer's: it was picked as the window's renderer, so one
 * without a process type (every dump on macOS) is one.
 */
export function asWindowRenderer(dump: CrashDump): CrashDump {
  return { ...dump, processType: dump.processType ?? "renderer" };
}

/**
 * What groups a window crash with others of its kind: why it ended and, as
 * for a native crash at the next start, the process, exception and module
 * its dump names.
 */
export function windowCrashSignature(reason: string, facts: WindowCrashFacts) {
  const dump = facts.dump && asWindowRenderer(facts.dump);
  return `window-renderer:${reason}:${crashSignature(dump, undefined)}`;
}
