import fs from "node:fs";
import path from "node:path";

import { mayKeepHistory } from "../may-keep-history";
import { workspacePlaces } from "../workspace-places";
import {
  type ActionInput,
  type LoggedAction,
  LoggedActionSchema,
} from "./schema";
import { report } from "../reporter";

/**
 * The action log: what the person did in the app, one JSON line per action,
 * in a file per local day in the workspace's machine folder
 * (`<machine>/actions/<YYYY-MM-DD>.jsonl`). It never travels with the
 * workspace, since what one computer's person did means nothing on another,
 * and the agent's shell cannot reach it: the agent reads it only through
 * `instrument activity`.
 *
 * Written as it happens, a line at a time with the day's file held open, so
 * the newest action is on disk before a message sent right after it is read.
 * Bounded so a capture point stuck in a loop cannot fill the disk: a repeat
 * of the line before within a minute is not written, a kind writes at most
 * `PER_KIND_PER_MINUTE` lines a minute, a day at most `MAX_DAY_BYTES`, and
 * the folder at most `MAX_TOTAL_BYTES`, the oldest days going first. Nothing
 * expires by age: a day stays until the folder is full or the person clears
 * it. What a cap leaves out is said in a `capped` line. Files moved to the
 * Trash one after another, as a selection of many goes a file at a time,
 * are one line: the last line is written again with each joining it.
 */

const ACTIONS_FOLDER = "actions";
const DAY_FILE = /^(\d{4})-(\d{2})-(\d{2})\.jsonl$/;

const MAX_DAY_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const PER_KIND_PER_MINUTE = 60;
const REPEAT_WINDOW_MS = 60_000;
/** How soon after the last a move to the Trash joins its line, as one action over many files does. */
const JOIN_WINDOW_MS = 5000;

export function actionsDir(machineDir: string): string {
  return path.join(machineDir, ACTIONS_FOLDER);
}

/** The local day a time falls on, as its file is named. */
function dayOf(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The start of the local day a file is named for, or undefined for another file. */
function dayStartOf(name: string): number | undefined {
  const match = DAY_FILE.exec(name);
  if (!match) {
    return undefined;
  }
  return new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  ).getTime();
}

/** The start of the local day after the one starting at `start`. */
function nextDayStart(start: number): number {
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return next.getTime();
}

/** When a line says it was recorded, or nothing for one that will not parse. */
function timeOf(line: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    const at =
      typeof parsed === "object" && parsed !== null && "at" in parsed
        ? Date.parse(String(parsed.at))
        : Number.NaN;
    return Number.isNaN(at) ? undefined : at;
  } catch {
    return undefined;
  }
}

/** Writes a day's file again with only the lines `keeps` says, through a copy renamed over it. */
function keepLines(file: string, keeps: (line: string) => boolean) {
  // oxlint-disable-next-line studio/no-sync-content-read -- a day file in the machine folder, which is never synced, read whole while nothing appends to it
  const kept = fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "" && keeps(line));
  const copy = `${file}.clearing`;
  fs.writeFileSync(copy, kept.map((line) => `${line}\n`).join(""));
  fs.renameSync(copy, file);
}

interface DayFile {
  file: string;
  start: number;
}

/** The day files in `dir`, oldest first, and none where it can't be listed. */
function dayFiles(dir: string): DayFile[] {
  try {
    return listDayFiles(dir);
  } catch {
    return [];
  }
}

/** The day files in `dir`, oldest first. Throws where it can't be listed, as where it isn't there. */
function listDayFiles(dir: string): DayFile[] {
  return fs
    .readdirSync(dir)
    .flatMap((name) => {
      const start = dayStartOf(name);
      return start === undefined ? [] : [{ file: path.join(dir, name), start }];
    })
    .toSorted((a, b) => a.start - b.start);
}

/** An action as its line, without its time, for telling a repeat from a new one. */
function sameness(input: ActionInput): string {
  return JSON.stringify(input);
}

export class ActionLog {
  readonly #dir: string;
  readonly #now: () => number;
  #day: string | undefined;
  #fd: number | undefined;
  #dayBytes = 0;
  #dayCapped = false;
  #last: { at: number; key: string } | undefined;
  /** The last line when it is a move to the Trash, where it starts in the day's file, so the next can join it. */
  #lastTrash: { at: number; offset: number; paths: string[] } | undefined;
  #minute = -1;
  #perKind = new Map<string, number>();
  #dropped = new Map<string, number>();
  #onError: (error: unknown) => void;
  #reported = false;
  readonly #maxTotalBytes: number;

  constructor(
    dir: string,
    {
      maxTotalBytes = MAX_TOTAL_BYTES,
      now = Date.now,
      onError = () => {},
    }: {
      maxTotalBytes?: number;
      now?: () => number;
      onError?: (error: unknown) => void;
    } = {},
  ) {
    this.#dir = dir;
    this.#maxTotalBytes = maxTotalBytes;
    this.#now = now;
    this.#onError = onError;
  }

  /** Writes one action, stamped now. Never throws: a failure is reported once and the action is lost. */
  record(input: ActionInput): void {
    try {
      const now = this.#now();
      this.#rollMinute(now);
      const key = sameness(input);
      if (
        this.#last &&
        this.#last.key === key &&
        now - this.#last.at < REPEAT_WINDOW_MS
      ) {
        return;
      }
      if (input.kind === "trash" && this.#joinTrash(input.paths, now)) {
        return;
      }
      const count = this.#perKind.get(input.kind) ?? 0;
      if (count >= PER_KIND_PER_MINUTE) {
        this.#dropped.set(input.kind, (this.#dropped.get(input.kind) ?? 0) + 1);
        return;
      }
      this.#perKind.set(input.kind, count + 1);
      if (this.#write({ ...input, at: new Date(now).toISOString() }, now)) {
        this.#last = { at: now, key };
      }
    } catch (error) {
      this.#report(error);
    }
  }

  /**
   * Writes actions that happened before now, each into the file of the day
   * it happened on, at its own time: what another record kept until it is
   * about to go. Unbounded but by the day's size, since these are a
   * record's own entries rather than a capture point's. Never throws.
   */
  recordPast(actions: readonly LoggedAction[]): void {
    try {
      for (const action of actions) {
        const at = Date.parse(action.at);
        const line = `${JSON.stringify(action)}\n`;
        if (dayOf(at) === this.#day && this.#fd !== undefined) {
          if (this.#dayBytes + Buffer.byteLength(line) <= MAX_DAY_BYTES) {
            fs.writeSync(this.#fd, line, this.#dayBytes);
            this.#dayBytes += Buffer.byteLength(line);
            // The last line is no move to the Trash now, so none joins it.
            this.#lastTrash = undefined;
          }
          continue;
        }
        fs.mkdirSync(this.#dir, { recursive: true });
        const file = path.join(this.#dir, `${dayOf(at)}.jsonl`);
        const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
        if (size + Buffer.byteLength(line) <= MAX_DAY_BYTES) {
          // oxlint-disable-next-line studio/no-sync-content-read -- appends to a day file in the machine folder, which is never synced, and reads nothing
          fs.appendFileSync(file, line);
        }
      }
    } catch (error) {
      this.#report(error);
    }
  }

  /** Every action from `since` to `until` (now when absent), oldest first; a line that will not parse is skipped. */
  async read({
    since,
    until,
  }: {
    since: number;
    until?: number;
  }): Promise<LoggedAction[]> {
    const end = until ?? this.#now();
    const firstDay = new Date(since);
    firstDay.setHours(0, 0, 0, 0);
    const files = dayFiles(this.#dir).filter(
      (each) => each.start >= firstDay.getTime() && each.start <= end,
    );
    const actions: LoggedAction[] = [];
    for (const { file } of files) {
      let text: string;
      try {
        text = await fs.promises.readFile(file, "utf8");
      } catch {
        continue;
      }
      for (const line of text.split("\n")) {
        const action = actionOf(line);
        if (!action) {
          continue;
        }
        const at = Date.parse(action.at);
        if (at >= since && at <= end) {
          actions.push(action);
        }
      }
    }
    return actions.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  /**
   * A page of the actions from `since` to `until`, newest first: `limit` of
   * them after the first `skip`, and whether older ones are left. Day files
   * are read from the newest back until the page is full, so a page costs
   * the days it covers rather than the whole folder.
   */
  async newestFirst({
    limit,
    since,
    skip,
    until,
  }: {
    limit: number;
    since: number;
    skip: number;
    until: number;
  }): Promise<{ actions: LoggedAction[]; more: boolean }> {
    const firstDay = new Date(since);
    firstDay.setHours(0, 0, 0, 0);
    const files = dayFiles(this.#dir)
      .filter((each) => each.start >= firstDay.getTime() && each.start <= until)
      .toReversed();
    const found: LoggedAction[] = [];
    for (const { file } of files) {
      let text: string;
      try {
        text = await fs.promises.readFile(file, "utf8");
      } catch {
        continue;
      }
      const day = text.split("\n").flatMap((line) => {
        const action = actionOf(line);
        if (!action) {
          return [];
        }
        const at = Date.parse(action.at);
        return at >= since && at <= until ? [action] : [];
      });
      found.push(
        ...day.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at)),
      );
      if (found.length > skip + limit) {
        break;
      }
    }
    return {
      actions: found.slice(skip, skip + limit),
      more: found.length > skip + limit,
    };
  }

  /**
   * Deletes what was recorded at or after `since`, or everything without
   * it: a day wholly in that time goes, and the day it starts in is written
   * again with only its earlier lines. With `which`, only the actions it
   * picks go, so every day in that time is written again without them.
   * Synchronous, so no action recorded meanwhile lands in a file being taken
   * away. The log goes on with the next action.
   */
  clear(since?: number, which?: (action: LoggedAction) => boolean): void {
    this.close();
    for (const { file, start } of dayFiles(this.#dir)) {
      if (since !== undefined && nextDayStart(start) <= since) {
        continue;
      }
      if (!which && (since === undefined || start >= since)) {
        fs.rmSync(file, { force: true });
        continue;
      }
      keepLines(file, (line) => {
        if ((timeOf(line) ?? Number.POSITIVE_INFINITY) < (since ?? -Infinity)) {
          return true;
        }
        const action = which && actionOf(line);
        return action !== undefined && !which?.(action);
      });
    }
    this.#last = undefined;
  }

  /**
   * Deletes these lines, each matched whole as the log reads it back, from
   * the days they were recorded on. Synchronous for the reason `clear` is.
   */
  remove(actions: readonly LoggedAction[]): void {
    if (actions.length === 0) {
      return;
    }
    this.close();
    const gone = new Set(actions.map((action) => JSON.stringify(action)));
    const days = new Set(actions.map((action) => dayOf(Date.parse(action.at))));
    for (const { file } of dayFiles(this.#dir)) {
      if (!days.has(path.basename(file, ".jsonl"))) {
        continue;
      }
      // oxlint-disable-next-line studio/no-sync-content-read -- a day file in the machine folder, which is never synced, read whole while nothing appends to it
      const lines = fs.readFileSync(file, "utf8").split("\n");
      const nonEmpty = lines.filter((line) => line.trim() !== "");
      const kept = nonEmpty.filter((line) => {
        const action = actionOf(line);
        return action === undefined || !gone.has(JSON.stringify(action));
      });
      if (kept.length === nonEmpty.length) {
        continue;
      }
      const copy = `${file}.clearing`;
      fs.writeFileSync(copy, kept.map((line) => `${line}\n`).join(""));
      fs.renameSync(copy, file);
    }
    this.#last = undefined;
  }

  /** Writes what the caps left out and lets go of the day's file. */
  close(): void {
    try {
      this.#flushDropped(this.#now());
    } catch (error) {
      this.#report(error);
    }
    if (this.#fd !== undefined) {
      try {
        fs.closeSync(this.#fd);
      } catch {
        // Already gone; nothing to keep.
      }
    }
    this.#fd = undefined;
    this.#day = undefined;
    this.#lastTrash = undefined;
  }

  /** Writes the last line again with these paths joined to it, when it is a move to the Trash moments ago; false otherwise. */
  #joinTrash(paths: readonly string[], now: number): boolean {
    const last = this.#lastTrash;
    if (
      last === undefined ||
      this.#fd === undefined ||
      now - last.at >= JOIN_WINDOW_MS ||
      dayOf(now) !== this.#day
    ) {
      return false;
    }
    const action = {
      kind: "trash" as const,
      paths: [...new Set([...last.paths, ...paths])],
    };
    const line = `${JSON.stringify({ ...action, at: new Date(now).toISOString() })}\n`;
    // A joined line the day has no room for leaves the one written whole.
    if (
      this.#dayCapped ||
      last.offset + Buffer.byteLength(line) > MAX_DAY_BYTES
    ) {
      return false;
    }
    fs.ftruncateSync(this.#fd, last.offset);
    this.#dayBytes = last.offset;
    this.#lastTrash = undefined;
    if (this.#write({ ...action, at: new Date(now).toISOString() }, now)) {
      this.#last = { at: now, key: sameness(action) };
    }
    return true;
  }

  /** Starts a new minute's counts, first writing what the last one dropped. */
  #rollMinute(now: number) {
    const minute = Math.floor(now / 60_000);
    if (minute === this.#minute) {
      return;
    }
    this.#flushDropped(now);
    this.#minute = minute;
    this.#perKind.clear();
  }

  #flushDropped(now: number) {
    for (const [of, dropped] of this.#dropped) {
      this.#write(
        { at: new Date(now).toISOString(), dropped, kind: "capped", of },
        now,
      );
    }
    this.#dropped.clear();
  }

  /** Appends one line to its day's file; false when the day's cap kept it out. */
  #write(action: LoggedAction, now: number): boolean {
    this.#openDay(now);
    if (this.#fd === undefined || this.#dayCapped) {
      return false;
    }
    const line = `${JSON.stringify(action)}\n`;
    const bytes = Buffer.byteLength(line);
    if (this.#dayBytes + bytes > MAX_DAY_BYTES) {
      this.#dayCapped = true;
      const marker = `${JSON.stringify({ at: new Date(now).toISOString(), dropped: 1, kind: "capped", of: "day" } satisfies LoggedAction)}\n`;
      fs.writeSync(this.#fd, marker, this.#dayBytes);
      this.#dayBytes += Buffer.byteLength(marker);
      this.#lastTrash = undefined;
      return false;
    }
    fs.writeSync(this.#fd, line, this.#dayBytes);
    this.#lastTrash =
      action.kind === "trash"
        ? { at: now, offset: this.#dayBytes, paths: action.paths }
        : undefined;
    this.#dayBytes += bytes;
    return true;
  }

  /** Holds today's file open, opening it (and sweeping old ones) when the day changes. */
  #openDay(now: number) {
    const day = dayOf(now);
    if (day === this.#day && this.#fd !== undefined) {
      return;
    }
    if (this.#fd !== undefined) {
      fs.closeSync(this.#fd);
      this.#fd = undefined;
    }
    fs.mkdirSync(this.#dir, { recursive: true });
    const file = path.join(this.#dir, `${day}.jsonl`);
    // Written at its end by position rather than opened to append, so the
    // last line can be written again (`#joinTrash`): Windows refuses to
    // shorten a file opened to append.
    // oxlint-disable-next-line studio/no-sync-content-read -- opens to write in the machine folder, which is never synced, and reads nothing
    this.#fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT);
    this.#day = day;
    this.#dayBytes = fs.fstatSync(this.#fd).size;
    this.#dayCapped = this.#dayBytes >= MAX_DAY_BYTES;
    this.#sweep(file);
  }

  /** Removes the oldest days until the folder fits its cap; never today's. */
  #sweep(today: string) {
    const kept = dayFiles(this.#dir)
      .filter(({ file }) => file !== today)
      .map(({ file }) => ({ file, size: fs.statSync(file).size }));
    let total = kept.reduce((sum, each) => sum + each.size, this.#dayBytes);
    for (const { file, size } of kept) {
      if (total <= this.#maxTotalBytes) {
        break;
      }
      fs.rmSync(file, { force: true });
      total -= size;
    }
  }

  #report(error: unknown) {
    if (this.#reported) {
      return;
    }
    this.#reported = true;
    this.#onError(error);
  }
}

/** A line read back as the action it was, or nothing for one that will not parse. */
function actionOf(line: string): LoggedAction | undefined {
  if (!line.trim()) {
    return undefined;
  }
  try {
    const parsed = LoggedActionSchema.safeParse(JSON.parse(line));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * The newest action `which` picks from the log in `machineDir`, read from the
 * newest day back until one has it. Takes the folder rather than the running
 * workspace's log, so any process can ask. Rejects where it can't list the
 * folder or read a day, since what it has not read could be the newest.
 */
export async function newestActionIn(
  machineDir: string,
  which: (action: LoggedAction) => boolean,
): Promise<LoggedAction | undefined> {
  let days: DayFile[];
  try {
    days = listDayFiles(actionsDir(machineDir));
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
  for (const { file } of days.toReversed()) {
    let text: string;
    try {
      text = await fs.promises.readFile(file, "utf8");
    } catch (error) {
      if (isMissing(error)) {
        continue;
      }
      throw error;
    }
    const picked = text.split("\n").flatMap((line) => {
      const action = actionOf(line);
      return action && which(action) ? [action] : [];
    });
    if (picked.length > 0) {
      return picked
        .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
        .at(-1);
    }
  }
  return undefined;
}

let shared: ActionLog | undefined;

/** The running workspace's log, in its machine folder. */
export function actionLog(): ActionLog {
  const places = workspacePlaces();
  shared ??= new ActionLog(actionsDir(places.workspaceMachineDir), {
    onError: (error) =>
      report(
        new Error("The action log could not be written", { cause: error }),
      ),
  });
  return shared;
}

/**
 * Records what the person did, for a capture point in the app. Answers
 * whether a workspace was running to take it: before one runs nothing is
 * recorded, and while the person keeps no history, or whether they do was
 * not read, nothing is written either.
 */
export function recordAction(input: ActionInput): boolean {
  let log: ActionLog;
  try {
    if (mayKeepHistory() !== true) {
      return true;
    }
    log = actionLog();
  } catch {
    return false;
  }
  log.record(input);
  return true;
}
