import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";

import { AsyncLocalStorage } from "node:async_hooks";
import { Socket } from "node:net";

/**
 * The message every file rule a Seatbelt profile denies with carries, which
 * the kernel adds to its report of the refusal. A command's own run of the
 * profile has it replaced by a tag of the same length (`RUN_TAG_PREFIX` and
 * 16 hex digits), in the profile's text or in the bytecode compiled from it,
 * so each report names the command it came from and the compiled profile is
 * still shared.
 */
export const RUN_TAG_PLACEHOLDER = "instrument-run-0000000000000000";

const RUN_TAG_PREFIX = "instrument-run-";

/**
 * Programs that walk folders and say themselves which they were refused
 * (`quietRefusedFolders`, rg's own line): a note per closed folder on the way
 * would bury their output.
 */
const WALKERS: ReadonlySet<string> = new Set(["find", "grep", "rg"]);

/** The longest a failed call waits for the log to catch up. */
const SETTLE_MS = 500;

/** The longest a new log has to show it is streaming. */
const READY_MS = 2000;

/** How long a refusal made to check the log is waited on before another. */
const PROBE_MS = 100;

/** The operation that changes a program's preferences, `defaults write` among them. */
export const PREFERENCE_WRITE = "user-preference-write";

/** One refusal the sandbox reported. */
export interface SeatbeltRefusal {
  /** The operation, such as `file-read-data`, `file-write-create` or `PREFERENCE_WRITE`. */
  operation: string;
  /** The real path refused, or for `PREFERENCE_WRITE` the preferences' domain. */
  path: string;
}

/** A refusal with the process the kernel named in its report. */
interface ProcessRefusal extends SeatbeltRefusal {
  pid: number;
  /** The process's name, as the kernel keeps it: its file's name, cut short. */
  process: string;
}

/** A process's refusal, with the program the call started that it came from. */
interface ProgramRefusal extends ProcessRefusal {
  /** The program's real path. */
  program: string;
}

/**
 * What one bash call's native programs were refused, as the sandbox reported
 * it: each program started under Seatbelt gets a tag of its own, and the
 * reports carrying one of them are kept here.
 */
export class SeatbeltRefusals {
  /** Each tag's program, by its real path. */
  private readonly programs = new Map<string, string>();
  private readonly reports: ProgramRefusal[] = [];

  /**
   * What the call's programs were refused, less what a process was refused
   * of its own file and the folders it is in: Node started by pnpm from
   * pnpm's own store looks at its binary there, is refused, and runs anyway.
   * With `programs`, only what the runs of those were refused.
   */
  refused(programs?: readonly string[]): SeatbeltRefusal[] {
    const ownFiles = this.reports.filter(isOwnFile);
    const asked = programs && new Set(programs.map(realPath));
    return this.reports
      .filter(
        (report) =>
          (asked === undefined || asked.has(report.program)) &&
          !ownFiles.some(
            (own) =>
              own.pid === report.pid &&
              (own.path === report.path ||
                own.path.startsWith(`${report.path}/`)),
          ),
      )
      .map(({ operation, path: refusedPath }) => ({
        operation,
        path: refusedPath,
      }));
  }

  /** A new tag for `program`'s run, whose refusals this call keeps. */
  tagFor(program: string): string {
    const tag = newTag();
    this.programs.set(tag, realPath(program));
    stream?.listeners.set(tag, (refusal) => this.take(tag, refusal));
    return tag;
  }

  /** Whether a program this call started ran under a tagged profile. */
  get ranTagged(): boolean {
    return this.programs.size > 0;
  }

  /** Takes one report carrying a tag of this call's. */
  private take(tag: string, refusal: ProcessRefusal): void {
    const program = this.programs.get(tag);
    // A program looking at its own file or the folders it is in (Node does)
    // is refused there when it runs from a closed place, and starts anyway.
    if (
      program === undefined ||
      WALKERS.has(path.basename(program)) ||
      program === refusal.path ||
      program.startsWith(`${refusal.path}/`)
    ) {
      return;
    }
    this.reports.push({ ...refusal, program });
  }

  /**
   * Waits until the log has passed on everything the kernel reported for
   * this call's programs. Reports reach the log in the order they happen,
   * so a refusal made on purpose now, by a program of its own, comes after
   * every one of theirs: once its report is read, theirs were. `launch` is
   * that program, held to a profile refusing it one look, with `tag` for
   * the profile's placeholder. Only where a tagged program ran, and no longer
   * than `SETTLE_MS`, which a stalled log would otherwise make the call wait.
   */
  async settle(
    launch: (tag: string) => { args: string[]; file: string },
  ): Promise<void> {
    if (this.programs.size === 0 || !stream?.ready) {
      return;
    }
    await heardOnce(stream, launch, SETTLE_MS);
  }

  /** Stops taking reports, once the call is over. */
  close(): void {
    for (const tag of this.programs.keys()) {
      stream?.listeners.delete(tag);
    }
  }
}

function realPath(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

function newTag(): string {
  return `${RUN_TAG_PREFIX}${randomBytes(8).toString("hex")}`;
}

const refusalsStorage = new AsyncLocalStorage<SeatbeltRefusals>();

/** Runs `run` with the Seatbelt refusals of what it starts kept in `refusals`. */
export function withSeatbeltRefusals<T>(
  refusals: SeatbeltRefusals,
  run: () => T,
): T {
  return refusalsStorage.run(refusals, run);
}

/**
 * A tag for one run of `program` in the calling bash call, when its
 * refusals are being heard; undefined otherwise, which leaves the profile's
 * placeholder in place.
 */
export function runTagFor(program: string): string | undefined {
  const refusals = refusalsStorage.getStore();
  return refusals && stream?.ready === true
    ? refusals.tagFor(program)
    : undefined;
}

/**
 * The kernel's line for one refusal: the process, `deny(1)`, the operation
 * and the path, then the rule's message on a line of its own. A line that
 * counts repeats (`3 duplicate reports for Sandbox: ...`) says nothing new.
 */
const REPORT =
  /^Sandbox: (?<process>.+?)\((?<pid>\d+)\) deny\(\d+\) (?<operation>file-[a-z-]+(?= \/)|user-preference-write) (?<path>.+)\n(?<tag>instrument-run-[0-9a-f]{16})$/;

/** One report from the log, if it is a tagged refusal of a file or a preference. */
export function parseReport(
  eventMessage: string,
): (ProcessRefusal & { tag: string }) | undefined {
  const groups = REPORT.exec(eventMessage.trimEnd())?.groups;
  if (
    !groups?.operation ||
    !groups.path ||
    !groups.pid ||
    !groups.process ||
    !groups.tag
  ) {
    return undefined;
  }
  return {
    operation: groups.operation,
    path: groups.path,
    pid: Number(groups.pid),
    process: groups.process,
    tag: groups.tag,
  };
}

/**
 * Whether a refusal is its process looking at its own program file: an
 * executable file with the process's name.
 */
function isOwnFile({ path: refusedPath, process }: ProcessRefusal): boolean {
  if (path.basename(refusedPath) !== process) {
    return false;
  }
  try {
    const stats = statSync(refusedPath);
    return stats.isFile() && (stats.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/** How long the log stays open after the last call that wanted it. */
const IDLE_MS = 120_000;

/**
 * The one `log stream` this thread reads the sandbox's tagged reports from,
 * open while calls run native programs and closed once they stop.
 */
interface RefusalStream {
  child: ChildProcess;
  /** What hears each tag's reports. */
  listeners: Map<string, (refusal: ProcessRefusal) => void>;
  idle?: NodeJS.Timeout;
  /** Whether the log is streaming; until then a refusal could be missed. */
  ready: boolean;
  started: Promise<boolean>;
}

let stream: RefusalStream | undefined;
/** Set once the log would not stream here, such as for an account that is not an administrator. */
let unavailable = false;

/**
 * Opens the log of the sandbox's reports, if it is not open, and resolves
 * once it streams, or false where it cannot. A program started before then
 * runs untagged.
 */
export function hearSeatbeltRefusals(
  /** A program refused one look, as `SeatbeltRefusals.settle` takes. */
  launch: (tag: string) => { args: string[]; file: string },
): Promise<boolean> {
  if (unavailable) {
    return Promise.resolve(false);
  }
  if (stream) {
    keepOpen(stream);
    return stream.started;
  }
  const child = spawn(
    "/usr/bin/log",
    [
      "stream",
      "--style",
      "ndjson",
      "--predicate",
      `sender == "Sandbox" AND eventMessage CONTAINS "${RUN_TAG_PREFIX}"`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const opened: RefusalStream = {
    child,
    listeners: new Map(),
    ready: false,
    started: Promise.resolve(false),
  };
  opened.started = new Promise<boolean>((resolve) => {
    let pending = "";
    let started = false;
    // The log's first line says what it filters on, which it prints before
    // it is surely streaming, so it is live once it passes on a refusal
    // made after that line.
    child.stdout.on("data", (chunk: Buffer) => {
      if (!started) {
        started = true;
        void heardOnce(opened, launch, READY_MS).then((heard) => {
          if (!heard) {
            unavailable = true;
            child.kill();
            resolve(false);
            return;
          }
          opened.ready = true;
          // Once it streams, neither the log nor its pipe keeps this
          // process running; until then a call is waiting on it.
          child.unref();
          if (child.stdout instanceof Socket) {
            child.stdout.unref();
          }
          resolve(true);
        });
      }
      pending += chunk.toString("utf8");
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        takeLine(opened, line);
      }
    });
    child.on("error", () => {
      unavailable = true;
      resolve(false);
    });
    child.on("exit", () => {
      if (!opened.ready) {
        unavailable = true;
      }
      if (stream === opened) {
        stream = undefined;
      }
      resolve(false);
    });
  });
  stream = opened;
  keepOpen(opened);
  return opened.started;
}

/**
 * Whether the log passes on a refusal made now, within `ms`: one made over
 * again every `PROBE_MS` until it does, since a log still starting misses
 * the first.
 */
async function heardOnce(
  opened: RefusalStream,
  launch: (tag: string) => { args: string[]; file: string },
  ms: number,
): Promise<boolean> {
  const tag = newTag();
  const done = new Promise<boolean>((resolve) => {
    opened.listeners.set(tag, () => resolve(true));
  });
  const until = Date.now() + ms;
  let heard = false;
  do {
    const { args, file } = launch(tag);
    execFile(file, args, () => {});
    heard = await Promise.race([
      done,
      new Promise<boolean>((resolve) =>
        setTimeout(() => resolve(false), PROBE_MS),
      ),
    ]);
  } while (!heard && Date.now() < until);
  opened.listeners.delete(tag);
  return heard;
}

function takeLine(opened: RefusalStream, line: string) {
  if (!line.startsWith("{")) {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return;
  }
  const report =
    typeof parsed === "object" &&
    parsed !== null &&
    "eventMessage" in parsed &&
    typeof parsed.eventMessage === "string"
      ? parseReport(parsed.eventMessage)
      : undefined;
  if (report) {
    const { tag, ...refusal } = report;
    opened.listeners.get(tag)?.(refusal);
  }
}

function keepOpen(opened: RefusalStream) {
  clearTimeout(opened.idle);
  opened.idle = setTimeout(() => {
    if (opened.listeners.size > 0) {
      keepOpen(opened);
      return;
    }
    opened.child.kill();
  }, IDLE_MS);
  opened.idle.unref();
}

process.once("exit", () => {
  stream?.child.kill();
});
