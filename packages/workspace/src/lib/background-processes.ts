import { noop } from "radashi";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../constants";
import { publisher } from "../rpc/publisher";
import {
  type AbsolutePath,
  type RelativePath,
  RelativePathSchema,
} from "../schemas/paths";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { TERMINATION_GRACE_MS } from "./background-process-teardown";
import { absolutePathJoin } from "./absolute-path-join";
import { awakeMs, type Sleep, sleepsBetween } from "./awake-clock";
import { BackgroundOutputBuffer } from "./background-output-buffer";
import { BoundedLogWriter } from "./bounded-log-writer";
import { BoundedText } from "./bounded-text";
import { filterShellOutput } from "./filter-shell-output";
import { getCurrentDate } from "./get-current-date";
import { openOwnFile } from "./own-file";
import { type JobPrograms } from "./own-processes";
import { MAX_RUNNING_AGE_MS } from "./shell-commands/background-job-commands";
import { type SpilledOutput } from "./shell-output-spill";
import {
  type ShellOutputSink,
  withShellOutputSink,
} from "./shell-commands/output-sink";
import {
  SubprocessTreeTerminationError,
  withSubprocessTreeListener,
} from "./subprocess-tree";
import { workDir, workFoldersRoot } from "./work-dir";

/**
 * How many processes may run at once per task. A ceiling the agent can hit beats
 * an unbounded fleet of forgotten dev servers: refusing the ninth start names
 * the eight that are live, which is the information needed to kill one.
 */
export const MAX_RUNNING_BACKGROUND_PROCESSES = 8;

/** Finished records kept per session so a late poll still finds its exit code. */
const MAX_FINISHED_RECORDS = 32;

/** Pending output held in memory per process. */
const PENDING_OUTPUT_CAP_BYTES = 256 * 1024;

/** What is kept of each end of a run's live output, read or not, to say at its end what the output does not show. */
const LIVE_OUTPUT_END_BYTES = 128 * 1024;

/** Output retained in one process log before later bytes are summarized. */
const LOG_CONTENT_CAP_BYTES = 16 * 1024 * 1024;

/** How much of a spilled output is read at once to compare it with what streamed. */
const SPILL_READ_BYTES = 64 * 1024;
const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const NEWLINE = 0x0a;

/** Ceiling on what one read may accumulate while it waits out its window. */
const READ_HEAD_BYTES = 512 * 1024;
const READ_TAIL_BYTES = 512 * 1024;

/** How early an age timer may fire and still stop its process. */
const AGE_TIMER_SLACK_MS = 1000;

export interface BackgroundProcessInfo {
  command: string;
  durationMs: number;
  /** Absent while running, and for a process killed before it reported one. */
  exitCode?: number;
  /**
   * The agent's own one-line label for the call that started this, kept so a
   * surface with room for one line can say what a process is rather than
   * showing the command and leaving the reader to work it out. Absent when the
   * model omitted it, which it is free to do.
   */
  explanation?: string;
  id: string;
  /** Relative to the chat's folder; holds output up to the per-process disk quota. */
  logFilePath: RelativePath;
  /** Output omitted after the process log reached its disk quota. */
  logOmittedBytes: number;
  /** Set when the log could not be written. */
  logWriteError?: string;
  /**
   * Relative to the chat's folder: where the shell wrote the whole of a final
   * output too large to send, of which the log has only the head and tail.
   */
  spillFilePath?: RelativePath;
  /**
   * The real process ids of the programs it is running now, this computer's
   * own (on Linux, the sandbox's launcher, which the program runs under).
   * Empty once it ends, and while only the shell's own commands are running.
   */
  pids: number[];
  /** When this computer slept while it ran, which `durationMs` leaves out. */
  slept?: Sleep[];
  startedAt: Date;
  status: BackgroundProcessStatus;
  /** Who asked for the stop, for a process that was stopped rather than ended. */
  stoppedBy?: StoppedBy;
}

export interface BackgroundProcessRead {
  info: BackgroundProcessInfo;
  /**
   * Bytes dropped from the front of the pending buffer because output outpaced
   * reads.
   */
  omittedBytes: number;
  /** Output produced since the previous read. */
  output: string;
}

/**
 * A started run that has not (yet) become a background process. Held by the
 * caller for the length of its yield window and then either dropped, because the
 * command finished, or handed to `promoteBackgroundProcess`.
 */
export interface BackgroundRunHandle {
  /** Stops the run. Used for the caller's own cancellation and for kills. */
  abort: () => void;
  readonly buffer: BackgroundOutputBuffer;
  readonly command: string;
  readonly completion: Promise<BackgroundRunOutcome>;
  /**
   * Detaches the caller's abort signal. Called when promoting: the tool call's
   * signal aborts as soon as the call returns, which would kill the process the
   * call just handed off.
   */
  detachCaller: () => void;
  readonly explanation?: string;
  /**
   * Whether any live subprocess output reached the sink.
   *
   * Kept here rather than read off the buffer, which is shared: `finish` writes
   * its own text into that buffer, so a non-empty buffer does not mean the
   * process wrote anything.
   */
  hasStreamedOutput: () => boolean;
  /** Lines to end the output with once the run is over, given its final output. */
  readonly linesAfter?: (output: string) => string[];
  /** Compares final shell output with all live subprocess output by content. */
  matchesStreamedOutput: (output: string) => boolean;
  /** The programs the run started, by pid: those running, and those ended. */
  pids: () => Omit<JobPrograms, "id">;
  /** Resolves when the run starts its first program. */
  readonly started: Promise<void>;
  /** Set at promotion so later chunks reach the log file and wake readers. */
  setChunkListener: (listener: ShellOutputSink) => void;
  readonly startedAt: Date;
}

/**
 * Who asked a process to stop. The agent reads each differently: its own
 * `kill` is a step it took, the user's stop button is a decision it must not
 * undo by starting the process again, and the conversation's `instrument task stop` is
 * the chat stepping in on a task's command.
 */
export type StoppedBy = "agent" | "conversation" | "user";

interface BackgroundProcessRecord {
  ageTimer?: NodeJS.Timeout;
  buffer: BackgroundOutputBuffer;
  command: string;
  endedAt?: Date;
  exitCode?: number;
  explanation?: string;
  handle: BackgroundRunHandle;
  id: string;
  /**
   * Resolves once the log file is closed. A read of a finished process awaits it,
   * so the log path handed to the agent always points at complete contents.
   */
  logClosed: Promise<void>;
  logFilePath: RelativePath;
  logWriter: BoundedLogWriter;
  prePromotionOmittedBytes: number;
  /**
   * Whether the agent has been told how this process ended: by `fg`, `jobs`,
   * `kill`, or the note that woke its session for it. Only an ending nobody
   * asked for is news to report, so a requested stop never needs this.
   */
  reported: boolean;
  /** The session that owns it, which a handover moves. */
  sessionId: StoreId.Session;
  /** Set once the log has only the head and tail of a final output the shell spilled. */
  spillFilePath?: RelativePath;
  startedAt: Date;
  status: BackgroundProcessStatus;
  stoppedBy?: StoppedBy;
  /** Set once a stop was asked for, and by what, so the outcome is labeled. */
  stopReason?: StopReason;
  chatId: ChatId;
  waiters: Set<() => void>;
}

type BackgroundProcessStatus =
  | "exited"
  | "expired"
  | "failed"
  | "killed"
  | "running"
  | "termination-uncertain";

/** The file the shell wrote a command's whole output to, too large to send. */
type SpillFile = {
  /** Where it is on this computer. */
  absolute: AbsolutePath;
  /** Relative to the chat's folder, as the agent names it. */
  path: RelativePath;
};

type BackgroundRunOutcome =
  | { errorMessage: string; terminationConfirmed: boolean }
  | {
      exitCode: number;
      output: string;
      spilled?: SpilledOutput;
      spillFile?: SpillFile;
      /** For a spilled output after live output: whether the file holds what streamed. */
      spillMatchesStream?: boolean;
    };

/**
 * Why a stop happened, kept apart because the agent reads the two differently.
 * `requested` is somebody deciding this should end; `expired` is the age cap
 * firing on a process nobody asked about, which reported as a kill would have
 * the agent conclude the user stopped the server it was told to run.
 */
type StopReason = "expired" | "requested";

/**
 * Process-local and deliberately not persisted: a record describes a live child
 * process, and nothing survives an app restart for it to describe. Restart
 * recovery would need the processes themselves to be re-attachable.
 *
 * Keyed by session rather than by task. One task can have several sessions live
 * at once -- parallel turns, and every subagent shares its parent's task -- so a
 * task-keyed registry would let one session read and kill another's processes,
 * and would make turn cleanup a cross-session kill.
 */
const recordsBySession = new Map<
  StoreId.Session,
  Map<string, BackgroundProcessRecord>
>();
/** Refuses promotion and lets concurrent callers join session cleanup. */
const cleanupBySession = new Map<StoreId.Session, Promise<void>>();
/**
 * Never reset within a run, and seeded from disk on first use per working
 * folder. Ids name log files that persisted tool results point at, so reusing
 * one would overwrite the output an earlier turn's transcript promises. Kept
 * per folder rather than per task because a fork shares its chat's folder,
 * and two counters over one folder would hand out the same log name.
 */
const nextIdByFolder = new Map<string, number>();

/**
 * Kills everything, for app shutdown. Child processes normally die with the
 * parent, but a graceful quit should not depend on that.
 */
export async function killAllBackgroundProcesses(): Promise<void> {
  await Promise.all(
    [...recordsBySession.keys()].map((sessionId) =>
      killSessionBackgroundProcesses(sessionId),
    ),
  );
}

export async function killBackgroundProcess({
  by,
  id,
  sessionId,
}: {
  by: StoppedBy;
  id: string;
  sessionId: StoreId.Session;
}): Promise<
  | undefined
  | {
      info: BackgroundProcessInfo;
      stoppedByThisCall: boolean;
      terminationConfirmed: boolean;
    }
> {
  const record = recordsBySession.get(sessionId)?.get(id);
  if (!record) {
    return undefined;
  }
  // Reported rather than derived from the final status: a process killed earlier
  // still reads as "killed", and telling the agent it just stopped something it
  // had already stopped is a small lie that compounds.
  const stoppedByThisCall = record.status === "running";
  if (stoppedByThisCall) {
    await stopRecord(record, { by });
  }
  // This result points the agent at the log file, so it has to be complete.
  await record.logClosed;
  record.reported = true;
  return {
    info: toInfo(record),
    stoppedByThisCall,
    terminationConfirmed: record.status !== "termination-uncertain",
  };
}

/** Each session's stops of its background processes still under way. */
const stopsUnderWay = new Map<StoreId.Session, Promise<void>>();

/**
 * Stops what a session has running in the background, every process or the
 * one named, keeping each record so `jobs` says who stopped it: the chat's
 * agent through `instrument task stop`, or the person stopping a task, which ends what
 * the task runs with its turn. A stop somebody asked for wakes nothing.
 * Counted under way from the call, for `processStopsSettled`.
 */
export function stopRunningProcesses({
  by,
  id,
  sessionId,
}: {
  by: StoppedBy;
  id?: string;
  sessionId: StoreId.Session;
}) {
  const running = listBackgroundProcesses(sessionId).filter(
    (process) =>
      process.status === "running" && (id === undefined || process.id === id),
  );
  const stopped = Promise.all(
    running.map(async (process) => ({
      killed: await killBackgroundProcess({ by, id: process.id, sessionId }),
      process,
    })),
  );
  const settled = Promise.allSettled([
    stopsUnderWay.get(sessionId),
    stopped,
  ]).then(() => {
    if (stopsUnderWay.get(sessionId) === settled) {
      stopsUnderWay.delete(sessionId);
    }
  });
  stopsUnderWay.set(sessionId, settled);
  return stopped;
}

/**
 * Waits out every stop of a session's background processes already under
 * way, so what it has running is read once they have gone: a process can
 * take seconds to go after it is told to.
 */
export async function processStopsSettled(
  sessionId: StoreId.Session,
): Promise<void> {
  await stopsUnderWay.get(sessionId);
}

/**
 * Kills everything one session started, without touching another session's
 * processes even when they belong to the same task. For a subagent session
 * ending, since nothing will poll it again. The id counter is left alone.
 *
 * Attributed to the user: every caller is the user removing a session, a task,
 * or the app, and nothing reads the record afterwards in any case.
 */
export function killSessionBackgroundProcesses(
  sessionId: StoreId.Session,
): Promise<void> {
  const activeCleanup = cleanupBySession.get(sessionId);
  if (activeCleanup) {
    return activeCleanup;
  }

  const cleanup = Promise.resolve().then(async () => {
    try {
      foregroundPrograms.delete(sessionId);
      const records = recordsBySession.get(sessionId);
      if (!records) {
        return;
      }
      const running = [...records.values()].filter(
        (record) => record.status === "running",
      );
      const confirmed = await Promise.all(
        running.map((record) => stopRecord(record, { by: "user" })),
      );
      // Only what this call tried to stop. A record left `termination-uncertain`
      // by an earlier kill is not running now and cannot be stopped again, so
      // counting it would make every later cleanup of this session fail and
      // never release its records.
      if (confirmed.some((stopped) => !stopped)) {
        throw new Error(
          `Could not confirm that every background process for session ${sessionId} stopped.`,
        );
      }
      const chatIds = new Set(
        [...records.values()].map(({ chatId }) => chatId),
      );
      recordsBySession.delete(sessionId);
      for (const chatId of chatIds) {
        publishChanged(chatId);
      }
    } finally {
      cleanupBySession.delete(sessionId);
    }
  });
  cleanupBySession.set(sessionId, cleanup);
  return cleanup;
}

/** Kills everything running for a task; for trashing one. */
export async function killChatBackgroundProcesses(
  chatId: ChatId,
): Promise<void> {
  await Promise.all(
    [...recordsBySession.entries()].map(async ([sessionId, records]) => {
      if ([...records.values()].some((record) => record.chatId === chatId)) {
        await killSessionBackgroundProcesses(sessionId);
      }
    }),
  );
}

/**
 * Moves processes to another session, for work a chat hands to a task
 * partway (`instrument task new --job`): the task carries the work on, so what the chat
 * left running is the task's to read, wait on and stop, under the same ids.
 * A task works in its chat's folder, so the logs stay where they are.
 */
export function handOverBackgroundProcesses({
  from,
  ids,
  to,
  toChatId,
}: {
  from: StoreId.Session;
  ids: string[];
  to: StoreId.Session;
  toChatId: ChatId;
}): void {
  const source = recordsBySession.get(from);
  if (!source) {
    return;
  }
  const target =
    recordsBySession.get(to) ?? new Map<string, BackgroundProcessRecord>();
  recordsBySession.set(to, target);
  const changed = new Set<ChatId>([toChatId]);
  for (const id of ids) {
    const record = source.get(id);
    if (!record) {
      continue;
    }
    source.delete(id);
    changed.add(record.chatId);
    record.chatId = toChatId;
    record.sessionId = to;
    target.set(id, record);
  }
  for (const chatId of changed) {
    publishChanged(chatId);
  }
}

/** Per session, the processes it handed to a task, by id: the task's handle. */
const handedTo = new Map<StoreId.Session, Map<string, string>>();

/** Keeps which task a session's processes went to (`instrument task new --job`). */
export function noteJobsHandedTo(
  from: StoreId.Session,
  ids: readonly string[],
  handle: string,
): void {
  const handed = handedTo.get(from) ?? new Map<string, string>();
  for (const id of ids) {
    handed.set(id, handle);
  }
  handedTo.set(from, handed);
}

/** The handle of the task a session handed a process to, if it did. */
export function jobHandedTo(
  sessionId: StoreId.Session,
  id: string,
): string | undefined {
  return handedTo.get(sessionId)?.get(id);
}

export function listBackgroundProcesses(
  sessionId: StoreId.Session,
): BackgroundProcessInfo[] {
  const records = recordsBySession.get(sessionId);
  if (!records) {
    return [];
  }
  return [...records.values()]
    .map((record) => toInfo(record))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/**
 * Programs a session's calls started that finished without becoming a job,
 * the latest kept, since what one left running in its group is the agent's
 * to stop too.
 */
const foregroundPrograms = new Map<StoreId.Session, Set<number>>();
const FOREGROUND_PROGRAMS_KEPT = 256;

/** Remembers what a call that finished in the foreground started. */
export function rememberForegroundPrograms(
  sessionId: StoreId.Session,
  handle: BackgroundRunHandle,
): void {
  const { ended } = handle.pids();
  if (ended.size === 0) {
    return;
  }
  const kept = foregroundPrograms.get(sessionId) ?? new Set<number>();
  for (const pid of ended) {
    kept.delete(pid);
    kept.add(pid);
  }
  for (const pid of kept) {
    if (kept.size <= FOREGROUND_PROGRAMS_KEPT) {
      break;
    }
    kept.delete(pid);
  }
  foregroundPrograms.set(sessionId, kept);
}

/**
 * Every program a session's calls started, by the job each belongs to, for
 * `kill` to tell the agent's own pids from the rest of the computer's.
 */
export function sessionPrograms(sessionId: StoreId.Session): JobPrograms[] {
  return [
    ...[...(recordsBySession.get(sessionId)?.values() ?? [])].map((record) => ({
      id: record.id,
      ...record.handle.pids(),
    })),
    {
      ended: foregroundPrograms.get(sessionId) ?? new Set<number>(),
      running: new Set<number>(),
    },
  ];
}

/**
 * Everything running in one task, across every session in it.
 *
 * Ownership stays per-session -- a session may only read and kill its own -- but
 * a user looking at a task does not know sessions exist, and the subagents of a
 * turn each have one. What they left running is the task's, so the surfaces that
 * show it and the cap that bounds it are both task-wide.
 */
export function listChatBackgroundProcesses(
  chatId: ChatId,
): (BackgroundProcessInfo & { sessionId: StoreId.Session })[] {
  return [...recordsBySession.entries()]
    .flatMap(([sessionId, records]) =>
      [...records.values()]
        .filter((record) => record.chatId === chatId)
        .map((record) => ({ ...toInfo(record), sessionId })),
    )
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/**
 * Every process still running in any chat, oldest first: what quitting would
 * stop, for the prompt that asks first.
 */
export function listRunningBackgroundProcesses(): BackgroundProcessInfo[] {
  return [...recordsBySession.values()]
    .flatMap((records) => [...records.values()])
    .filter((record) => record.status === "running")
    .map((record) => toInfo(record))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/**
 * The processes of one session that ended without anyone asking them to and
 * whose ending the agent has not been told: what wakes a session that is no
 * longer working (`lib/chat/job-wake.ts`). A stop the agent, the user, or the
 * conversation asked for is never here, and neither is the quit's, which
 * stops everything as the user's; the age cap is, since nobody asked for it.
 */
export function unreportedBackgroundProcesses(
  sessionId: StoreId.Session,
): BackgroundProcessInfo[] {
  return [...(recordsBySession.get(sessionId)?.values() ?? [])]
    .filter(
      (record) =>
        record.status !== "running" &&
        record.stopReason !== "requested" &&
        !record.reported,
    )
    .map((record) => toInfo(record))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
}

/** Records that the agent has been told how these processes ended. */
export function markBackgroundProcessesReported(
  sessionId: StoreId.Session,
  ids: string[],
): void {
  const records = recordsBySession.get(sessionId);
  for (const id of ids) {
    const record = records?.get(id);
    if (record && record.status !== "running") {
      record.reported = true;
    }
  }
}

/**
 * Turns a run that outlived its yield window into a background process the agent
 * can read from and kill by id. Until this is called a run has no id and no log
 * file, so an ordinary bash command leaves nothing behind.
 */
export function promoteBackgroundProcess({
  handle,
  sessionId,
  chatId,
}: {
  handle: BackgroundRunHandle;
  /** Owns the process: reads, kills, and turn cleanup are all scoped to it. */
  sessionId: StoreId.Session;
  /** Only locates the log file; ownership is the session's. */
  chatId: ChatId;
}): { error: string } | { info: BackgroundProcessInfo } {
  if (cleanupBySession.has(sessionId)) {
    return {
      error:
        "This session is closing, so it cannot start a background process.",
    };
  }
  const records =
    recordsBySession.get(sessionId) ??
    new Map<string, BackgroundProcessRecord>();
  recordsBySession.set(sessionId, records);

  reapFinished(records);

  const running = [...recordsBySession.entries()].flatMap(
    ([recordsSessionId, sessionRecords]) =>
      [...sessionRecords.values()]
        .filter(
          (record) => record.chatId === chatId && record.status === "running",
        )
        .map((record) => ({
          ownedHere: recordsSessionId === sessionId,
          record,
        })),
  );
  if (running.length >= MAX_RUNNING_BACKGROUND_PROCESSES) {
    // The cap counts the whole task, but a kill only reaches the session that
    // started the process. Naming another session's id would prescribe a step
    // that comes back "no background process", so those are counted, not named.
    const ownRunning = running.filter((entry) => entry.ownedHere);
    const elsewhere = running.length - ownRunning.length;
    return {
      error: [
        `Too many background processes already running for this task (${running.length}).`,
        ownRunning.length > 0 &&
          `Kill one before starting another: ${ownRunning
            .map(({ record }) => `${record.id} (${record.command})`)
            .join(", ")}.`,
        elsewhere > 0 &&
          `${elsewhere} of them ${elsewhere === 1 ? "was" : "were"} started by another session and cannot be stopped from here.`,
      ]
        .filter((part) => typeof part === "string")
        .join(" "),
    };
  }

  const id = allocateId(chatId);

  const log = openLogFile({ id, chatId });
  if ("error" in log) {
    return { error: log.error };
  }
  const { fd, logFilePath } = log;

  const logWriter = new BoundedLogWriter({
    maxContentBytes: LOG_CONTENT_CAP_BYTES,
    fd,
  });
  const record: BackgroundProcessRecord = {
    buffer: handle.buffer,
    command: handle.command,
    ...(handle.explanation === undefined
      ? {}
      : { explanation: handle.explanation }),
    handle,
    id,
    // Resolves on error too: a log we could not write is still not going to
    // arrive, and blocking a read on it forever would be worse.
    logClosed: logWriter.closed,
    logFilePath,
    logWriter,
    prePromotionOmittedBytes: handle.buffer.omittedBytesSoFar(),
    reported: false,
    sessionId,
    startedAt: handle.startedAt,
    status: "running",
    chatId,
    waiters: new Set(),
  };
  records.set(id, record);
  startAgeTimer(
    record,
    Math.max(
      0,
      MAX_RUNNING_AGE_MS -
        awakeMs(handle.startedAt.getTime(), getCurrentDate().getTime()),
    ),
  );

  // The tool call that started the run is about to return; its signal aborts on
  // the way out and would take the process with it.
  handle.detachCaller();

  const prePromotionDrop = record.prePromotionOmittedBytes;
  void record.logWriter.write(
    `$ ${handle.command}\n` +
      (prePromotionDrop > 0
        ? `[${prePromotionDrop} bytes written before this process was promoted were dropped]\n`
        : "") +
      handle.buffer.snapshot(),
  );
  handle.setChunkListener(async (text) => {
    // Output can still arrive after a kill has settled the record and closed the
    // stream; the buffer keeps it for a final read, the log does not.
    if (record.status !== "running") {
      return;
    }
    await record.logWriter.write(text);
    notify(record);
  });

  void handle.completion.then((outcome) => {
    finish({ outcome, record });
  });

  publishChanged(chatId);
  return { info: toInfo(record) };
}

/**
 * Returns output produced since the previous read, collecting for up to
 * `waitMs` and returning early only when the process finishes.
 *
 * Collecting for the whole window rather than returning at the first chunk is
 * what makes a read worth its tool call: a dev server that logs a line every
 * half second would otherwise hand back one line per call.
 */
export async function readBackgroundProcess({
  id,
  sessionId,
  signal,
  waitMs,
}: {
  id: string;
  sessionId: StoreId.Session;
  signal?: AbortSignal;
  waitMs: number;
}): Promise<BackgroundProcessRead | undefined> {
  const record = recordsBySession.get(sessionId)?.get(id);
  if (!record) {
    return undefined;
  }

  const deadline = getCurrentDate().getTime() + waitMs;
  // Bounded: a chatty process and a long `waitMs` would otherwise accumulate
  // without limit inside a single read.
  const collected = new BoundedText({
    headBytes: READ_HEAD_BYTES,
    tailBytes: READ_TAIL_BYTES,
  });
  let omittedBytes = 0;

  for (;;) {
    const drained = record.buffer.drain();
    collected.write(drained.text);
    omittedBytes += drained.omittedBytes;

    if (record.status !== "running" || signal?.aborted) {
      break;
    }
    const remaining = deadline - getCurrentDate().getTime();
    if (remaining <= 0) {
      break;
    }
    await waitForChange({ record, signal, waitMs: remaining });
  }

  if (record.status !== "running") {
    // The read reports the log path as the complete record; make sure it is one.
    await record.logClosed;
    record.reported = true;
  }

  return {
    info: toInfo(record),
    omittedBytes: omittedBytes + collected.omittedBytes,
    output: collected.toString(),
  };
}

/**
 * Starts `run` with an output sink installed, so every native-binary shim
 * beneath it streams its lines into the returned handle's buffer as they are
 * written. Nothing is registered yet; see `promoteBackgroundProcess`.
 */
export function startBackgroundRun({
  callerSignal,
  command,
  explanation,
  linesAfter,
  run,
}: {
  /** Cancels the run until it is promoted; typically the tool call's signal. */
  callerSignal: AbortSignal;
  command: string;
  /** The calling tool's `explanation`, carried onto the record if it promotes. */
  explanation?: string;
  /**
   * Lines the output ends with once the run is over, if it promotes, given its
   * final output and what it printed live, which a read may have shown before.
   */
  linesAfter?: (output: string, live: string) => string[];
  run: (options: { signal: AbortSignal }) => Promise<{
    exitCode: number;
    output: string;
    /** Where `output` is only the head and tail of one the shell spilled. */
    spilled?: SpilledOutput;
    /** Where the shell spilled it, set with `spilled`. */
    spillFile?: SpillFile;
  }>;
}): BackgroundRunHandle {
  const buffer = new BackgroundOutputBuffer({
    capBytes: PENDING_OUTPUT_CAP_BYTES,
  });
  const abortController = new AbortController();
  const abort = () => {
    abortController.abort();
  };
  callerSignal.addEventListener("abort", abort);
  // A signal that aborted before the run started never fires its listener, so
  // without this a command the user had already stopped would run to completion
  // and, if it outlived its window, be promoted.
  if (callerSignal.aborted) {
    abort();
  }

  let chunkListener: ShellOutputSink | undefined;
  const live = new BoundedText({
    headBytes: LIVE_OUTPUT_END_BYTES,
    tailBytes: LIVE_OUTPUT_END_BYTES,
  });
  const streamedHash = createHash("sha256");
  let streamedEndsWithNewline = false;
  let streamedAnything = false;
  const sink: ShellOutputSink = async (rawText) => {
    // The one place every streamed chunk passes through before it becomes
    // model-visible and lands in the process log, so redaction belongs here
    // rather than in each shim: a shim redacts only the value it returns, which
    // is the copy a foreground call reports, not the copy a promoted one streams.
    // Line-anchored patterns hold because the sink is handed whole lines.
    //
    // Separators are left alone. Rewriting them exists to make a Windows path
    // usable as a tool input, and the authoritative final shell output already
    // does that; applying it to a live view would corrupt backslashes inside
    // matched lines for no gain.
    const text = filterShellOutput(rawText, {
      rewriteSeparators: false,
    });
    // Redaction can empty a chunk that arrived non-empty, and a chunk that adds
    // nothing must not be treated as one. Recording it would clear the
    // ends-with-newline flag, which makes the streamed digest disagree with the
    // final shell output and reports the whole command's output a second time.
    if (!text) {
      return;
    }
    streamedHash.update(comparableOutput(text));
    streamedEndsWithNewline = text.endsWith("\n");
    streamedAnything = true;
    buffer.write(text);
    live.write(text);
    await chunkListener?.(text);
  };

  const running = new Set<number>();
  const ended = new Set<number>();
  let markStarted: () => void = noop;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const trees = {
    settled: (pid: number) => {
      running.delete(pid);
      ended.add(pid);
    },
    started: (pid: number) => {
      running.add(pid);
      markStarted();
    },
  };

  /** The streamed output's digest, in the form `comparableOutput` and a closing newline give. */
  const streamedDigest = () => {
    const normalizedStream = streamedHash.copy();
    if (!streamedEndsWithNewline) {
      normalizedStream.update("\n");
    }
    return normalizedStream.digest("hex");
  };

  /**
   * Whether `file` holds what streamed, compared as `matchesStreamedOutput`
   * compares, read a piece at a time so a spilled output never sits whole in
   * memory. One that cannot be read does not match.
   */
  const matchesStreamedFile = async (file: AbsolutePath) => {
    const fileHash = createHash("sha256");
    let endsWithNewline = false;
    try {
      const opened = await fs.promises.open(file, "r");
      try {
        const piece = Buffer.alloc(SPILL_READ_BYTES);
        for (;;) {
          const { bytesRead } = await opened.read(piece, 0, piece.length);
          if (bytesRead === 0) {
            break;
          }
          const bytes = piece.subarray(0, bytesRead);
          // `\` is one byte that is never part of a longer UTF-8 character,
          // so it is rewritten byte by byte as `comparableOutput` rewrites it.
          for (let index = 0; index < bytes.length; index++) {
            if (bytes[index] === BACKSLASH) {
              bytes[index] = SLASH;
            }
          }
          fileHash.update(bytes);
          endsWithNewline = bytes.at(-1) === NEWLINE;
        }
      } finally {
        await opened.close();
      }
    } catch {
      return false;
    }
    if (!endsWithNewline) {
      fileHash.update("\n");
    }
    return streamedDigest() === fileHash.digest("hex");
  };

  const completion = withShellOutputSink(sink, () =>
    withSubprocessTreeListener(trees, () =>
      run({ signal: abortController.signal }),
    ),
  ).then(
    // Compared here, before the outcome settles anything, so a stop that
    // races the exit meets the same order as one without a spill.
    async (result): Promise<BackgroundRunOutcome> =>
      result.spillFile && streamedAnything
        ? {
            ...result,
            spillMatchesStream: await matchesStreamedFile(
              result.spillFile.absolute,
            ),
          }
        : result,
    (error: unknown): BackgroundRunOutcome => ({
      // An abort surfaces here as a rejection; an empty message marks it as the
      // kill it was, so the agent is not told its own `bash_kill` errored.
      errorMessage:
        abortController.signal.aborted &&
        !(error instanceof SubprocessTreeTerminationError)
          ? ""
          : error instanceof Error
            ? error.message
            : String(error),
      terminationConfirmed: !(error instanceof SubprocessTreeTerminationError),
    }),
  );

  return {
    abort,
    buffer,
    command,
    completion,
    detachCaller: () => {
      callerSignal.removeEventListener("abort", abort);
    },
    explanation,
    hasStreamedOutput: () => streamedAnything,
    linesAfter: linesAfter && ((output) => linesAfter(output, live.toString())),
    matchesStreamedOutput: (output) => {
      if (!streamedAnything) {
        return output === "";
      }
      if (!output) {
        return false;
      }
      const comparable = comparableOutput(output);
      const normalizedOutput = comparable.endsWith("\n")
        ? comparable
        : `${comparable}\n`;
      return (
        streamedDigest() ===
        createHash("sha256").update(normalizedOutput).digest("hex")
      );
    },
    pids: () => ({ ended, running }),
    setChunkListener: (listener) => {
      chunkListener = listener;
    },
    started,
    startedAt: getCurrentDate(),
  };
}

/**
 * Hands out the next `bg_N` for a task, seeding from the log files already on
 * disk the first time its working folder is seen.
 *
 * The counter lives in memory, so without the seed a restart would begin again at
 * `bg_1` and the write stream, which truncates, would overwrite a log that a
 * transcript from before the restart still points at. That is worse than a
 * missing file: the log would then hold some later command's output under the
 * earlier one's name.
 */
function allocateId(chatId: ChatId): string {
  const outputDir = absolutePathJoin(
    workDir(chatId),
    CHAT_FOLDER_NAMES.toolOutput,
  );
  let next = nextIdByFolder.get(outputDir);

  if (next === undefined) {
    let highest = 0;
    try {
      for (const name of fs.readdirSync(outputDir)) {
        const match = /^bg_(\d+)\.log$/.exec(name);
        const parsed = match?.[1] === undefined ? 0 : Number(match[1]);
        highest = Math.max(highest, parsed);
      }
    } catch {
      // No output directory yet, so nothing has claimed an id for this task.
    }
    next = highest + 1;
  }

  nextIdByFolder.set(outputDir, next + 1);
  return `bg_${next}`;
}

/**
 * Live output comes from native subprocesses below the shell, so redirects and
 * pipelines can make the shell's final output differ. Append that final result
 * when its content differs, while avoiding duplicate output for ordinary calls.
 *
 * A final output the shell spilled (`spillFile`) arrives as its head and tail
 * only, so it is compared by its file, and where it is appended, the line
 * after it names the file the whole of it is in. One that matches what
 * streamed is still named when the log lacks part of the stream: bytes
 * dropped before promotion, past the log's size limit, or after a failed write.
 */
function appendFinalOutput({
  outcome: { output, spillFile, spillMatchesStream },
  record,
}: {
  outcome: Extract<BackgroundRunOutcome, { exitCode: number }>;
  record: BackgroundProcessRecord;
}) {
  const whole = spillFile
    ? `[Output truncated; the whole output is in ${spillFile.path}]\n`
    : "";
  const terminated = output.endsWith("\n") ? output : `${output}\n`;
  if (!record.handle.hasStreamedOutput()) {
    if (output) {
      if (spillFile) {
        record.spillFilePath = spillFile.path;
      }
      record.buffer.write(terminated + whole);
      void record.logWriter.write(terminated + whole);
    }
    return;
  }
  if (
    spillFile
      ? spillMatchesStream === true
      : record.handle.matchesStreamedOutput(output)
  ) {
    if (
      spillFile &&
      (record.prePromotionOmittedBytes > 0 ||
        record.logWriter.omittedBytes > 0 ||
        record.logWriter.errorMessage)
    ) {
      record.spillFilePath = spillFile.path;
      record.buffer.write(whole);
      void record.logWriter.write(whole);
    }
    return;
  }
  if (spillFile) {
    record.spillFilePath = spillFile.path;
  }
  const finalOutput = output
    ? `[final shell output]\n${terminated}${whole}`
    : "[final shell output was empty; earlier live subprocess output was consumed or redirected by the shell]\n";
  record.buffer.write(finalOutput);
  void record.logWriter.write(`\n${finalOutput}`);
}

/**
 * The form the streamed and final copies are compared in.
 *
 * They are redacted with different separator handling on purpose: the live view
 * keeps backslashes because rewriting them would corrupt matched content, and
 * the final output rewrites them so a Windows path is usable as a tool input.
 * Comparing the two verbatim would therefore call every backslash-bearing
 * command's output "different" and report all of it a second time.
 */
function comparableOutput(text: string): string {
  return text.replaceAll("\\", "/");
}

/**
 * The status a run's outcome moves its record to, or undefined when the record
 * is already settled and the outcome changes nothing.
 *
 * A stop that was asked for reads as a stop however the run happened to end,
 * so that a race between the kill and the process exiting on its own does not
 * change what the agent is told it did. A stop that timed out settles the
 * record as `termination-uncertain`; the process then exiting after all is the
 * answer the agent was owed, so that one late outcome is taken too.
 */
export function nextStatus(
  record: Pick<BackgroundProcessRecord, "status" | "stopReason">,
  outcome: BackgroundRunOutcome,
): BackgroundProcessStatus | undefined {
  const requested = stoppedStatus(record);
  const exited = !("errorMessage" in outcome);
  if (record.status === "termination-uncertain") {
    return exited || outcome.terminationConfirmed
      ? (requested ?? "failed")
      : undefined;
  }
  if (record.status !== "running") {
    return undefined;
  }
  if (exited) {
    return requested ?? (outcome.exitCode === 0 ? "exited" : "failed");
  }
  return outcome.terminationConfirmed
    ? (requested ?? (outcome.errorMessage ? "failed" : "killed"))
    : "termination-uncertain";
}

function finish({
  outcome,
  record,
}: {
  outcome: BackgroundRunOutcome;
  record: BackgroundProcessRecord;
}) {
  const status = nextStatus(record, outcome);
  if (status === undefined) {
    return;
  }
  if (record.status !== "running") {
    // The late exit of a stop that timed out. The log closed with the first
    // pass, so its last output reaches the buffer alone.
    if (!("errorMessage" in outcome)) {
      record.exitCode = outcome.exitCode;
      appendFinalOutput({ outcome, record });
    }
    record.status = status;
    notify(record);
    publishChanged(record.chatId);
    publishSettled(record);
    return;
  }
  record.endedAt = getCurrentDate();
  clearTimeout(record.ageTimer);

  record.status = status;
  if ("errorMessage" in outcome) {
    if (outcome.errorMessage) {
      record.buffer.write(`${outcome.errorMessage}\n`);
      void record.logWriter.write(`${outcome.errorMessage}\n`);
    }
  } else {
    record.exitCode = outcome.exitCode;
    appendFinalOutput({ outcome, record });
  }
  const linesAfter =
    record.handle.linesAfter?.("output" in outcome ? outcome.output : "") ?? [];
  if (linesAfter.length > 0) {
    const text = `${linesAfter.join("\n")}\n`;
    record.buffer.write(text);
    void record.logWriter.write(text);
  }

  record.logWriter.close();
  notify(record);
  publishChanged(record.chatId);
  publishSettled(record);
}

function notify(record: BackgroundProcessRecord) {
  for (const waiter of record.waiters) {
    waiter();
  }
  record.waiters.clear();
}

/**
 * Opens the log a promoted process writes to. Failure is returned rather than
 * thrown: this runs before the record is registered and before the caller's
 * signal is detached, so a throw here would leave a detached process that
 * nothing lists, nothing can stop, and quit cleanup cannot reach.
 */
function openLogFile({ id, chatId }: { id: string; chatId: ChatId }):
  | { error: string }
  | {
      fd: number;
      logFilePath: ReturnType<typeof RelativePathSchema.parse>;
    } {
  try {
    const logFilePath = RelativePathSchema.parse(
      path.posix.join(CHAT_FOLDER_NAMES.toolOutput, `${id}.log`),
    );
    // The work folder is the agent's, so a program it ran may have put a
    // link where the log goes, which this process, outside every sandbox,
    // would write through.
    const fd = openOwnFile({
      file: absolutePathJoin(workDir(chatId), logFilePath),
      flags:
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC,
      folder: workFoldersRoot(),
      make: true,
    });
    return { fd, logFilePath };
  } catch (error) {
    return {
      error: `Could not open a log file for the background process: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Tells the surfaces showing this to the user that the set changed.
 *
 * Deliberately not in `notify`, which fires on every chunk of output: a process
 * printing ten lines a second would publish ten times a second, and what a
 * viewer needs is only whether the process is still there. Appearing, ending
 * and being removed are the only three moments that answer that.
 */
function publishChanged(chatId: ChatId) {
  publisher.publish("backgroundProcesses.changed", { id: chatId });
}

/**
 * Tells the session's wake that one of its processes ended on its own, the
 * news an agent that is no longer working would otherwise never hear. A stop
 * somebody asked for is not news, and one already reported is not again.
 */
function publishSettled(record: BackgroundProcessRecord) {
  if (record.stopReason === "requested" || record.reported) {
    return;
  }
  publisher.publish("backgroundProcess.settled", {
    id: record.chatId,
    sessionId: record.sessionId,
  });
}

/** Drops stale finished records. */
function reapFinished(records: Map<string, BackgroundProcessRecord>) {
  const finished = [...records.values()]
    .filter((record) => record.status !== "running")
    .sort((a, b) => (a.endedAt?.getTime() ?? 0) - (b.endedAt?.getTime() ?? 0));

  // Only the in-memory record goes. The log file stays: persisted tool results
  // name it, so deleting it would break a promise an earlier turn already made to
  // the model and to anyone reading the transcript.
  for (const record of finished.slice(
    0,
    Math.max(0, finished.length - MAX_FINISHED_RECORDS),
  )) {
    records.delete(record.id);
  }
}

/** The terminal status a stop produces, or nothing if none was asked for. */
function stoppedStatus(
  record: Pick<BackgroundProcessRecord, "stopReason">,
): BackgroundProcessStatus | undefined {
  switch (record.stopReason) {
    case "expired": {
      return "expired";
    }
    case "requested": {
      return "killed";
    }
    case undefined: {
      return undefined;
    }
  }
}

/**
 * Stops a run and waits for it to actually be gone.
 *
 * Aborting only asks: execa sends SIGTERM and escalates on its own schedule, so a
 * process can outlive the abort by seconds. Reporting the kill before the child
 * exits would claim a port is free when it is not, and would close the log before
 * the process's shutdown output arrived. The bounded wait means a child ignoring
 * SIGTERM cannot hang the turn either -- past the deadline the record is settled
 * anyway and says so.
 */
async function stopRecord(
  record: BackgroundProcessRecord,
  { by, reason = "requested" }: { by?: StoppedBy; reason?: StopReason },
) {
  if (record.status !== "running") {
    return record.status !== "termination-uncertain";
  }
  record.stopReason = reason;
  if (by !== undefined) {
    record.stoppedBy = by;
  }
  record.handle.abort();

  const settled = await Promise.race([
    record.handle.completion.then(() => true),
    new Promise<false>((resolve) => {
      setTimeout(() => {
        resolve(false);
      }, TERMINATION_GRACE_MS).unref();
    }),
  ]);

  finish({
    outcome: {
      errorMessage: settled
        ? ""
        : `Did not exit within ${TERMINATION_GRACE_MS} ms of being stopped; it may still be running.`,
      terminationConfirmed: settled,
    },
    record,
  });
  return toInfo(record).status !== "termination-uncertain";
}

/**
 * Stops the process once it has run for the age cap while this computer was
 * awake. Whether a timer counts a sleep differs by platform (macOS's do,
 * Linux's do not), so a timer that fires checks the awake time it covered and
 * waits out what is left.
 */
function startAgeTimer(record: BackgroundProcessRecord, waitMs: number) {
  const from = Date.now();
  record.ageTimer = setTimeout(() => {
    const left = waitMs - awakeMs(from, Date.now());
    if (left > AGE_TIMER_SLACK_MS) {
      startAgeTimer(record, left);
      return;
    }
    void stopRecord(record, { reason: "expired" });
  }, waitMs);
  record.ageTimer.unref();
}

function toInfo(record: BackgroundProcessRecord): BackgroundProcessInfo {
  const start = record.startedAt.getTime();
  const end = (record.endedAt ?? getCurrentDate()).getTime();
  const slept = sleepsBetween(start, end);
  return {
    command: record.command,
    durationMs: awakeMs(start, end),
    ...(slept.length > 0 ? { slept } : {}),
    ...(record.exitCode === undefined ? {} : { exitCode: record.exitCode }),
    ...(record.explanation === undefined
      ? {}
      : { explanation: record.explanation }),
    id: record.id,
    logFilePath: record.logFilePath,
    logOmittedBytes: record.logWriter.omittedBytes,
    ...(record.logWriter.errorMessage
      ? { logWriteError: record.logWriter.errorMessage }
      : {}),
    pids: record.status === "running" ? [...record.handle.pids().running] : [],
    ...(record.spillFilePath === undefined
      ? {}
      : { spillFilePath: record.spillFilePath }),
    startedAt: record.startedAt,
    status: record.status,
    ...(record.stoppedBy === undefined ? {} : { stoppedBy: record.stoppedBy }),
  };
}

function waitForChange({
  record,
  signal,
  waitMs,
}: {
  record: BackgroundProcessRecord;
  signal?: AbortSignal;
  waitMs: number;
}): Promise<void> {
  if (record.status !== "running" || record.buffer.hasPending()) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let settled = false;
    // A holder rather than a plain binding: the timeout's callback is also what
    // clears the timeout, so one of the two would have to reference the other
    // before it is assigned.
    const pending: { timer?: NodeJS.Timeout } = {};
    const done = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(pending.timer);
      record.waiters.delete(done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    pending.timer = setTimeout(done, waitMs);
    record.waiters.add(done);
    signal?.addEventListener("abort", done, { once: true });
  });
}
