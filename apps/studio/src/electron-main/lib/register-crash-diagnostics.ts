import { isExpectedNetworkError } from "@instrument-org/shared";
import {
  type ExceptionEvent,
  ExceptionEventSchema,
  formatExceptionEvent,
} from "@instrument-org/shared/exceptions";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildMainExceptionEvent,
  recordExceptionEvent,
} from "./capture-server-exception";
import { isAppWindow } from "../browser-view/guest-registry";
import { diagnosticsDirOf } from "./diagnostics-dir";
import { createScopedLogger, stopConsoleLogging } from "./electron-logger";
import { gpuExitCause, isSessionGone, watchGpuDrawing } from "./gpu-drawing";
import { takeEndByApp } from "./process-ends-by-app";
import { describeGpuStatus } from "./gpu-status";
import { storeExceptionEvent } from "./exception-store";
import {
  describeFreeze,
  type Freeze,
  FREEZE_MARKER_FILE,
  readFreezeMarker,
} from "./main-thread-freezes";
import {
  type CrashDump,
  describeDump,
  type MinidumpFacts,
  readMinidump,
} from "./minidump";
import { keyringAnswered } from "./key-file";
import { createRepeatLimiter } from "./repeat-limiter";
import {
  asWindowRenderer,
  createWindowCrashDiagnosis,
  type DumpFile,
  type WindowCrashFacts,
  windowCrashSignature,
} from "./window-crash";
import { neverOpened } from "./startup-history";
import { pastLaunches } from "./startup-stages";

const log = createScopedLogger("CrashDiagnostics");

// Bounded on the way back in: an event's data has no contracted size.
const MAX_CRASH_RECORD_BYTES = 2_000_000;

// Latched while the record below is being written, because writing it can
// itself throw and Node would promote that into another uncaught exception,
// re-entering the handler that is mid-write.
let isWritingCrashRecord = false;

/**
 * Write down the ways a process can die, from the one process still running.
 *
 * A renderer or a child process that dies takes its stack with it, and a
 * native crash is over before any of its own JavaScript could react. The main
 * process is the only place left to record that it happened, and the log file
 * is the only record that outlives the session.
 *
 * A throw in the main process does not end it. Electron installs an
 * `uncaughtException` listener of its own that never exits: when it is the only
 * listener it shows a "JavaScript error occurred in the main process" dialog,
 * and when any other listener is attached it does nothing. The listener here is
 * that other listener, so a main-process throw is reported and the app carries
 * on without a dialog. It must not throw itself: Node ends the process outright
 * when an `uncaughtException` listener does.
 *
 * An unhandled rejection is answered the same way. A promise nobody awaited is
 * routine in an app this size -- an aborted fetch, a cancelled query, an actor
 * torn down mid-flight -- and Node's default is to promote it to an uncaught
 * exception.
 *
 * Both are captured as unhandled exception events like every other
 * exception, except the network drops `isExpectedNetworkError` recognizes.
 * Those are a property of the user's connection: a dependency that downloads
 * without an error listener turns a network change into an uncaught throw,
 * and nothing about it is a bug here. A renderer or child process that ends
 * abnormally is an event too, at level `fatal` with the `process-gone`
 * mechanism, carrying its type, name, reason and exit code. An app window's
 * renderer that crashes also carries what its minidump and the last read of
 * its memory say (`createWindowCrashReporter`).
 *
 * Two records cover what no JavaScript handler can see. Crashpad, which
 * `boot.ts` starts before the app loads (`startup-stages.ts`), writes a
 * minidump for any process that dies natively, kept in `crashDumps` and never
 * uploaded; the next start logs each one it has not reported yet. A session
 * marker, written at start and removed on the way out, says the last session
 * ended some other way than exiting: a force-quit after a freeze, a native
 * crash in main, a power loss. A freeze marker beside it, which the freeze
 * watchdog keeps only while the main thread is stuck, says which: the session
 * stopped responding and was ended that way.
 *
 * Reporting an error must never cause the next one. Logging it can fail (a
 * full disk, a closed terminal), and that failure arrives later as an error
 * of its own, so a handler that reports whatever it is handed reports its own
 * fallout forever. Three things stop that. An error raised by anything
 * reporting started, however much later, is counted once and dropped: the
 * reporting runs in an async context its continuations inherit. A failed
 * write to the terminal or the disk is the environment rather than a bug: it
 * is said once, and a broken terminal turns console logging off. And each
 * problem, by fingerprint, is recorded a few times a minute at most, with
 * every problem together capped, the next recorded event counting the ones
 * held back.
 */
export function registerCrashDiagnostics(app: Electron.App) {
  const crashRecord = reportPreviousCrash(app);
  const exit = reportUncleanExit(app);
  const freeze = reportPreviousFreeze(app, exit.previousPid);
  const dumps = reportNewCrashDumps(app, exit.previousPid);
  const endedAt = Date.now();
  // A launch that never opened the app is the recovery window's to report,
  // or Help's as one that didn't open (`boot.ts`).
  const { context, launches } = pastLaunches(app);
  const unclean =
    exit.unclean && !neverOpened(exit.previousPid, launches, context);
  // Once the keyring has answered, because the report is redacted with the
  // accounts signed in, and the stores naming them read as empty until then.
  // Problem reports load only then too, since they read the workspace, which
  // loads after the first window.
  void app
    .whenReady()
    .then(async () => {
      await keyringAnswered;
      const { recordEndedSession } = await import("./problem-reports");
      await recordEndedSession({
        crashRecord,
        dumps,
        endedAt,
        freeze,
        previousPid: exit.previousPid,
        previousVersion: exit.previousVersion,
        unclean,
      });
    })
    .catch((error: unknown) => {
      log.error("Could not record how the last session ended", error);
    });

  const gate = createFaultGate();
  // The event the monitor built for the throw the listener is about to get,
  // none when the gate held it back.
  let monitored:
    | { error: unknown; event: ExceptionEvent | undefined }
    | undefined;

  // Written synchronously, ahead of the listeners below, so the record exists
  // whatever reporting does. See `writeCrashRecord`. A network drop is left
  // out, since the listener below already logs it and it is not a bug. The
  // event is the one the listener then records, so the crash record and the
  // exception store hold the same event under one id.
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    gate.handle(error, () => {
      if (isExpectedNetworkError(error)) {
        return;
      }
      monitored = { error, event: undefined };
      const event = gate.admit(
        buildMainExceptionEvent(error, { handled: false, mechanism: origin }),
      );
      monitored.event = event;
      if (event) {
        writeCrashRecord(app, event);
      }
    });
  });

  process.on("uncaughtException", (error) => {
    const seen = monitored?.error === error ? monitored : undefined;
    monitored = undefined;
    gate.handle(error, () => {
      if (seen) {
        if (seen.event) {
          recordExceptionEvent(seen.event);
        }
        return;
      }
      reportProcessError(error, "uncaughtException", gate);
    });
  });

  process.on("unhandledRejection", (error) => {
    gate.handle(error, () => {
      reportProcessError(error, "unhandledRejection", gate);
    });
  });

  const diagnoseWindowCrash = createWindowCrashReporter(app, gate);
  app.on("render-process-gone", (_event, webContents, details) => {
    if (details.reason === "clean-exit") {
      return;
    }
    if (
      !webContents.isDestroyed() &&
      isAppWindow(webContents) &&
      WINDOW_CRASH_REASONS.has(details.reason)
    ) {
      diagnoseWindowCrash(details, identifyWebContents(webContents));
      return;
    }
    logProcessGone(
      gate,
      details,
      `render-process-gone ${identifyWebContents(webContents)} reason=${details.reason} exitCode=${details.exitCode}`,
      {
        data: {
          exitCode: details.exitCode,
          reason: details.reason,
          webContents: identifyWebContents(webContents),
        },
        type: "RenderProcessGone",
        value: `A renderer ended: ${details.reason}`,
      },
    );
  });

  app.on("child-process-gone", (_event, details) => {
    const byApp = details.name !== undefined && takeEndByApp(details.name);
    if (details.reason === "clean-exit") {
      return;
    }
    const name = details.name ?? details.serviceName ?? "unknown";
    const cause = details.type === "GPU" ? gpuExitCause(details) : undefined;
    const line = `child-process-gone type=${details.type} name=${name} reason=${details.reason} exitCode=${details.exitCode}${cause ? ` (${cause})` : ""}`;
    // A logout, which the app quits on (`unattended-quit.ts`), and not a
    // fault, or a process the app ended itself, which says why where it does.
    if (byApp || isSessionGone(details)) {
      log.info(line);
      return;
    }
    logProcessGone(gate, details, line, {
      data: {
        ...(cause && { cause }),
        exitCode: details.exitCode,
        name,
        reason: details.reason,
        type: details.type,
      },
      type: "ChildProcessGone",
      value: `The ${name} ${details.type} process ended: ${cause ?? details.reason}`,
    });
  });

  recordGpuFallback(app, gate);

  // The app's own windows only: a guest's page is a site that never opted in
  // to handing over its stack.
  app.on("web-contents-created", (_event, contents) => {
    if (contents.getType() === "window") {
      watchUnresponsive(gate, contents);
    }
  });
}

/**
 * Record a window that stops responding, with the JavaScript stack its
 * renderer is stuck in, once per hang: Chromium repeats `unresponsive` while
 * the hang lasts, and `responsive` ends it. The stack comes from interrupting
 * the renderer's script, so it arrives while the hang is still going on; a
 * page that did not opt in, or a hang outside JavaScript (layout, paint, the
 * GPU), gives none, and the event says so. Chromium raises it only for a
 * window it counts as visible, so a covered window's hang goes unrecorded.
 */
function watchUnresponsive(gate: FaultGate, contents: Electron.WebContents) {
  let hung = false;
  contents.on("responsive", () => {
    hung = false;
  });
  contents.on("unresponsive", () => {
    // Asked as it hangs: a page's popup is known for one only once it is
    // being made.
    if (hung || !isAppWindow(contents)) {
      return;
    }
    hung = true;
    const startedAt = Date.now();
    void readCallStack(contents).then((stack) => {
      const value = "A window stopped responding";
      const error = Object.assign(new Error(value), {
        name: "RendererUnresponsive",
      });
      error.stack =
        stack === undefined
          ? `RendererUnresponsive: ${value} (no JavaScript stack)`
          : `RendererUnresponsive: ${value}\n${stack}`;
      gate.handle(error, () => {
        const event = gate.admit(
          buildMainExceptionEvent(error, {
            data: {
              stackMs: Date.now() - startedAt,
              webContents: identifyWebContents(contents),
            },
            handled: false,
            level: "error",
            mechanism: "unresponsive",
          }),
        );
        if (event) {
          log.error(
            `unresponsive ${identifyWebContents(contents)}\n${error.stack ?? value}`,
          );
          recordExceptionEvent(event);
        }
      });
    });
  });
}

/**
 * The stack a hung renderer's main frame is stuck in, when it gives one. A
 * page that did not opt in answers with a sentence saying so, which has no
 * frames and is no stack.
 */
async function readCallStack(
  contents: Electron.WebContents,
): Promise<string | undefined> {
  try {
    const stack: unknown =
      await contents.mainFrame.collectJavaScriptCallStack();
    return typeof stack === "string" && /^\s+at /m.test(stack)
      ? stack
      : undefined;
  } catch {
    return undefined;
  }
}

/** How long the limits below count over. */
const FAULT_INTERVAL_MS = 60_000;

/** How often one problem, by fingerprint, is recorded per interval. */
const RECORDS_PER_FAULT = 5;

/** How many records of any problem are made per interval. */
const RECORDS_PER_INTERVAL = 30;

// A failed write to a stream: stdout or stderr gone (EPIPE), a terminal that
// closed under a running process (EIO), a descriptor no longer open (EBADF),
// a full disk (ENOSPC).
const WRITE_FAILURE_CODES = new Set(["EBADF", "EIO", "ENOSPC", "EPIPE"]);
const BROKEN_STREAM_CODES = new Set(["EBADF", "EIO", "EPIPE"]);

function writeFailureCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    "syscall" in error &&
    error.syscall === "write" &&
    typeof error.code === "string" &&
    WRITE_FAILURE_CODES.has(error.code)
  ) {
    return error.code;
  }
  return undefined;
}

type FaultGate = ReturnType<typeof createFaultGate>;

/**
 * What stands between an error and its report: the reentrancy guard, the
 * write-failure check, and the repeat limits. One per registration.
 */
function createFaultGate() {
  // Set for the whole of a report, and inherited by every timer, tick and
  // promise the report starts, so an error any of them raises is known to
  // come from reporting. Node delivers an uncaught throw and a rejection in
  // the async context of the code that raised it.
  const reporting = new AsyncLocalStorage<true>();
  const sameFault = createRepeatLimiter({
    intervalMs: FAULT_INTERVAL_MS,
    limit: RECORDS_PER_FAULT,
  });
  const anyFault = createRepeatLimiter({
    intervalMs: FAULT_INTERVAL_MS,
    limit: RECORDS_PER_INTERVAL,
  });
  let raisedWhileReporting = 0;
  let writeFailures = 0;

  /** Run `report` for `error`, unless reporting or the environment raised it. */
  const handle = (error: unknown, report: () => void) => {
    try {
      if (reporting.getStore()) {
        raisedWhileReporting += 1;
        if (raisedWhileReporting === 1) {
          reporting.run(true, () => {
            log.warn(
              "Reporting an error raised another; it and any more like it are left out",
              error,
            );
          });
        }
        return;
      }
      const code = writeFailureCode(error);
      if (code) {
        if (BROKEN_STREAM_CODES.has(code)) {
          stopConsoleLogging();
        }
        writeFailures += 1;
        if (writeFailures === 1) {
          reporting.run(true, () => {
            log.warn(`A write failed with ${code}; later ones are left out`);
          });
        }
        return;
      }
      reporting.run(true, report);
    } catch {
      // An `uncaughtException` listener that throws ends the process, which
      // is worse than losing one report.
    }
  };

  /**
   * The event to record, or none when its problem has been recorded enough
   * for now. The first one through after a quiet spell counts the ones held
   * back.
   */
  const admit = (event: ExceptionEvent): ExceptionEvent | undefined => {
    const now = Date.now();
    const same = sameFault(event.fingerprint, now);
    if (!same.allowed) {
      return undefined;
    }
    const any = anyFault("", now);
    if (!any.allowed) {
      return undefined;
    }
    return same.suppressed > 0
      ? { ...event, count: event.count + same.suppressed }
      : event;
  };

  return { admit, handle };
}

// SIGTERM is how a quit, and a dev relaunch, ends every child process, so a
// process killed by it is ordinary teardown rather than something that went
// wrong.
const SIGTERM_EXIT_CODE = 15;

/** The ways a window's renderer ends that leave a dump to read. */
const WINDOW_CRASH_REASONS = new Set(["crashed", "oom"]);

/**
 * Records an app window's renderer that crashed, once what it left is
 * found (`createWindowCrashDiagnosis`): the dump's process, exception and
 * module and the renderer's last memory reading in the event's data, and
 * the dump's signature as its fingerprint, so window crashes of one kind
 * group apart from every other renderer's. The dump it read is noted as
 * reported, so the next start does not report it again, and the crash
 * waits in Help (`recordWindowCrash`). Nothing is read or loaded until a
 * window crashes.
 */
function createWindowCrashReporter(app: Electron.App, gate: FaultGate) {
  let diagnosis:
    | Promise<ReturnType<typeof createWindowCrashDiagnosis>>
    | undefined;
  const diagnose = async (goneAt: number) => {
    diagnosis ??= import("./process-cpu").then(({ lastProcessRead }) =>
      createWindowCrashDiagnosis({
        lastRead: lastProcessRead,
        listDumps: () => listDumpFiles(app.getPath("crashDumps")),
        mainPid: process.pid,
        readDump: readDumpFileAsync,
        wait: (ms) =>
          new Promise((resolve) => {
            setTimeout(resolve, ms);
          }),
      }),
    );
    return (await diagnosis)(goneAt);
  };
  return (details: { exitCode: number; reason: string }, who: string) => {
    const goneAt = Date.now();
    void diagnose(goneAt)
      .catch((error: unknown): WindowCrashFacts => {
        log.warn(
          new Error("Could not read what a window crash left", {
            cause: error,
          }),
        );
        return {};
      })
      .then((facts) => {
        if (facts.dump) {
          noteDumpReported(app, facts.dump.path);
        }
        const dump = facts.dump
          ? `; ${describeDump(asWindowRenderer(facts.dump), process.pid)}, its minidump is ${facts.dump.path}`
          : "; no minidump found";
        const event = logProcessGone(
          gate,
          details,
          `render-process-gone ${who} reason=${details.reason} exitCode=${details.exitCode}${dump}`,
          {
            data: {
              ...(facts.dump && {
                dump: {
                  exceptionCode: facts.dump.exceptionCode,
                  module: facts.dump.module,
                  processType: facts.dump.processType,
                },
              }),
              dumpWaitMs: Date.now() - goneAt,
              exitCode: details.exitCode,
              ...(facts.memory && { memory: facts.memory }),
              reason: details.reason,
              webContents: who,
            },
            fingerprint: createHash("sha256")
              .update(
                `RenderProcessGone\n${windowCrashSignature(details.reason, facts)}`,
              )
              .digest("hex")
              .slice(0, 32),
            type: "RenderProcessGone",
            value: `A window's renderer ended: ${details.reason}`,
          },
        );
        if (event) {
          void import("./problem-reports")
            .then(({ recordWindowCrash }) =>
              recordWindowCrash({
                dump: facts.dump && asWindowRenderer(facts.dump),
                event,
                reason: details.reason,
              }),
            )
            .catch((error: unknown) => {
              log.error("Could not put a window crash in Help", error);
            });
        }
      });
  };
}

function logProcessGone(
  gate: FaultGate,
  details: { exitCode: number; reason: string },
  line: string,
  gone: {
    data: Record<string, unknown>;
    /** In place of the one the type and words give. */
    fingerprint?: string;
    type: string;
    value: string;
  },
): ExceptionEvent | undefined {
  if (details.reason === "killed" && details.exitCode === SIGTERM_EXIT_CODE) {
    log.info(line);
    return undefined;
  }
  // No stack to show: the process took its own with it. The error is made
  // here only to carry the type and the words, so its stack is dropped.
  const error = Object.assign(new Error(gone.value), { name: gone.type });
  error.stack = `${gone.type}: ${gone.value}`;
  let recorded: ExceptionEvent | undefined;
  gate.handle(error, () => {
    const built = buildMainExceptionEvent(error, {
      data: gone.data,
      handled: false,
      level: "fatal",
      mechanism: "process-gone",
    });
    const event = gate.admit(
      gone.fingerprint ? { ...built, fingerprint: gone.fingerprint } : built,
    );
    if (event) {
      log.error(line);
      recordExceptionEvent(event);
      recorded = event;
    }
  });
  return recorded;
}

/**
 * Record a run that stops drawing on the GPU, with the GPU processes that
 * ended before it: the app goes on working, slower, until it quits, and
 * nothing else says why. A run in software from its start (a VM,
 * `disable-hardware-acceleration`) is not one, and the launch log's GPU line
 * covers it. It happens once a run at most, so it is recorded past the
 * gate's limits, which the GPU processes ending just before it may have
 * filled. The person is told to restart (`runningSlowlyNotice`), and the
 * report waits in Help for after they have.
 */
function recordGpuFallback(app: Electron.App, gate: FaultGate) {
  watchGpuDrawing(app, ({ ends, status }) => {
    const value = "Drawing fell back to software after the GPU process ended";
    // No stack to show, as for a process that ended.
    const error = Object.assign(new Error(value), { name: "GpuFallback" });
    error.stack = `GpuFallback: ${value}`;
    gate.handle(error, () => {
      log.error(`gpu-fallback ${describeGpuStatus(status)}`);
      const event = buildMainExceptionEvent(error, {
        data: { ends, features: status.features },
        handled: false,
        mechanism: "gpu-fallback",
      });
      recordExceptionEvent(event);
      void import("./problem-reports")
        .then(({ recordSlowdown }) => recordSlowdown(event))
        .catch((importError: unknown) => {
          log.error("Could not put a slowdown in Help", importError);
        });
    });
  });
}

function getSessionMarkerPath(app: Electron.App) {
  return path.join(diagnosticsDirOf(app), "app.lock");
}

function getDumpsReportedPath(app: Electron.App) {
  return path.join(diagnosticsDirOf(app), "crash-dumps-reported");
}

/** The dumps a session already reported while it ran, one path a line. */
function getDumpsReportedWhileRunningPath(app: Electron.App) {
  return path.join(diagnosticsDirOf(app), "crash-dumps-reported-while-running");
}

/** Notes a dump reported while the app runs, for the next start to pass over. */
function noteDumpReported(app: Electron.App, dumpPath: string) {
  fs.promises
    .appendFile(getDumpsReportedWhileRunningPath(app), `${dumpPath}\n`)
    .catch((error: unknown) => {
      log.warn(
        new Error("Could not note a crash dump as reported", { cause: error }),
      );
    });
}

/** Whether `pid` is a process still running, other than this one. */
function isOtherLiveProcess(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  if (pid === process.pid) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** This session's marker, once `reportUncleanExit` has written it. */
let liveMarkerPath: string | undefined;

/**
 * Notes on this session's marker that the system is ending the session (a
 * signal, a logout, a shutdown), so a process killed before its quit's
 * teardown finishes is read at the next start as ended by the system rather
 * than as one that stopped responding. A WindowServer crash on macOS is one:
 * loginwindow logs the person out at once and kills what is still running a
 * moment later. A teardown that stalls is still ended by the quit watchdog,
 * and a frozen main thread is still reported through the freeze marker.
 * Leaves a marker already taken away (Windows' `session-end`) or another
 * instance's alone.
 */
export function noteSystemEndingSession(source: string) {
  if (!liveMarkerPath) {
    return;
  }
  try {
    const marker = readSessionMarker(liveMarkerPath);
    if (marker?.pid !== process.pid) {
      return;
    }
    fs.writeFileSync(
      liveMarkerPath,
      JSON.stringify({ ...marker, endedBy: source }),
    );
  } catch (error) {
    log.warn(
      new Error("Could not note the system ending this session", {
        cause: error,
      }),
    );
  }
}

/**
 * Say so when the last session never got to exit, then mark this one.
 *
 * The marker is removed on Node's `exit`, which every orderly ending reaches,
 * the quit teardown's `app.exit` included. A marker still there at the next
 * start is a session that ended without it. A marker held by a live process
 * belongs to another instance sharing this data folder (development runs one
 * per worktree), so it is neither reported nor taken over. A marker with no
 * readable details is one an older build wrote, and it still means the same.
 */
function reportUncleanExit(app: Electron.App): {
  previousPid: number | undefined;
  previousVersion: string | undefined;
  unclean: boolean;
} {
  const markerPath = getSessionMarkerPath(app);
  let previousPid: number | undefined;
  let previousVersion: string | undefined;
  let unclean = false;
  try {
    if (fs.existsSync(markerPath)) {
      const previous = readSessionMarker(markerPath);
      if (isOtherLiveProcess(previous?.pid)) {
        return {
          previousPid: undefined,
          previousVersion: undefined,
          unclean: false,
        };
      }
      if (previous?.pid !== process.pid) {
        previousPid = previous?.pid;
        previousVersion = previous?.version;
        const details = previous
          ? ` (${previous.version}, started ${previous.startedAt})`
          : "";
        if (previous && startedBeforeThisBoot(previous.startedAt)) {
          log.info(`Previous session${details} ended with the computer.`);
        } else if (previous?.endedBy) {
          log.info(
            `Previous session${details} was ended by the system (${previous.endedBy}) while it quit.`,
          );
        } else {
          unclean = true;
          log.warn(
            `Previous session${details} did not exit cleanly: it was force-quit, stopped responding, or crashed.`,
          );
        }
      }
    }
    fs.writeFileSync(
      markerPath,
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
        version: app.getVersion(),
      }),
    );
  } catch (error) {
    log.warn(
      new Error("Could not check the previous session's exit", {
        cause: error,
      }),
    );
    return { previousPid, previousVersion, unclean };
  }
  const removeMarker = () => {
    try {
      if (readSessionMarker(markerPath)?.pid === process.pid) {
        fs.rmSync(markerPath, { force: true });
      }
    } catch {
      // Already gone, or another instance has it.
    }
  };
  liveMarkerPath = markerPath;
  process.on("exit", removeMarker);
  // Windows ends the process with its session, before Node's `exit`. A shut
  // down with Fast Startup also keeps the uptime running, so the boot time
  // cannot tell afterward.
  app.on("browser-window-created", (_event, window) => {
    window.once("session-end", removeMarker);
  });
  return { previousPid, previousVersion, unclean };
}

/**
 * Say so when a session ended while its main thread was frozen, and hand the
 * freeze on when that session is the one the session marker found.
 *
 * The freeze watchdog takes its marker away when main comes back, so one
 * still here belongs to a process that ended frozen, unless that process is
 * still running: another instance sharing this data folder, frozen now, which
 * keeps it. A freeze of a process other than the last session's (a second
 * instance, which keeps no session marker) is logged and goes no further.
 */
function reportPreviousFreeze(
  app: Electron.App,
  previousPid: number | undefined,
): Freeze | undefined {
  const markerPath = path.join(diagnosticsDirOf(app), FREEZE_MARKER_FILE);
  try {
    if (!fs.existsSync(markerPath)) {
      return undefined;
    }
    const marker = readFreezeMarker(markerPath);
    if (isOtherLiveProcess(marker?.pid)) {
      return undefined;
    }
    fs.rmSync(markerPath, { force: true });
    if (!marker) {
      return undefined;
    }
    log.warn(
      `A session (${marker.version}) ended with its main thread frozen for ${describeFreeze(marker)}.`,
    );
    return marker.pid === previousPid
      ? {
          cpu: marker.cpu,
          frozenMs: marker.frozenMs,
          startedAt: marker.startedAt,
          starvedMs: marker.starvedMs,
        }
      : undefined;
  } catch (error) {
    log.warn(new Error("Could not read the previous freeze", { cause: error }));
    return undefined;
  }
}

/** Whether the computer has started since `startedAt`, which ends every app. */
function startedBeforeThisBoot(startedAt: string): boolean {
  return Date.parse(startedAt) < Date.now() - os.uptime() * 1000;
}

type SessionMarker = {
  /** What the system sent to end the session, once its quit has started. */
  endedBy?: string;
  pid: number;
  startedAt: string;
  version: string;
};

function readSessionMarker(markerPath: string): SessionMarker | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "pid" in parsed &&
      "startedAt" in parsed &&
      "version" in parsed &&
      typeof parsed.pid === "number" &&
      typeof parsed.startedAt === "string" &&
      typeof parsed.version === "string"
    ) {
      return {
        endedBy:
          "endedBy" in parsed && typeof parsed.endedBy === "string"
            ? parsed.endedBy
            : undefined,
        pid: parsed.pid,
        startedAt: parsed.startedAt,
        version: parsed.version,
      };
    }
  } catch {
    // Unreadable, or written by a build that kept no details.
  }
  return undefined;
}

/**
 * Log each Crashpad minidump written since the last start reported any, and
 * read what each says about its crash.
 *
 * Crashpad keeps its own database under `crashDumps` and prunes it by age and
 * size, so this only reads. The dumps stay on this computer; the log line says
 * where one is, for a report the user chooses to send. A dump the last
 * session already reported while it ran (a window's renderer crash) is
 * passed over.
 */
function reportNewCrashDumps(
  app: Electron.App,
  sessionPid: number | undefined,
): CrashDump[] {
  const reportedPath = getDumpsReportedPath(app);
  const reportedWhileRunningPath = getDumpsReportedWhileRunningPath(app);
  try {
    const reportedUntil = fs.existsSync(reportedPath)
      ? Number(fs.readFileSync(reportedPath, "utf8").trim()) || 0
      : 0;
    const reportedWhileRunning = new Set(
      fs.existsSync(reportedWhileRunningPath)
        ? fs.readFileSync(reportedWhileRunningPath, "utf8").split("\n")
        : [],
    );
    const written = fs
      .readdirSync(app.getPath("crashDumps"), {
        recursive: true,
        withFileTypes: true,
      })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".dmp"))
      .map((entry) => {
        const dumpPath = path.join(entry.parentPath, entry.name);
        return { dumpPath, mtimeMs: fs.statSync(dumpPath).mtimeMs };
      })
      .filter(({ mtimeMs }) => mtimeMs > reportedUntil)
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    const dumps = written.filter(
      ({ dumpPath }) => !reportedWhileRunning.has(dumpPath),
    );
    const read: CrashDump[] = [];
    for (const [index, { dumpPath, mtimeMs }] of dumps.entries()) {
      // A launch that crashed over and over left more than the report needs.
      const facts =
        index >= dumps.length - MAX_DUMPS_READ ? readDumpFile(dumpPath) : {};
      read.push({ ...facts, at: mtimeMs });
      log.error(
        `A process crashed at ${new Date(mtimeMs).toISOString()} (${describeDump({ ...facts, at: mtimeMs }, sessionPid)}); its minidump is ${dumpPath}`,
      );
    }
    const latest = written.at(-1);
    if (latest) {
      fs.writeFileSync(reportedPath, String(latest.mtimeMs));
    }
    // Every dump it names is now behind the mark above, or pruned.
    fs.rmSync(reportedWhileRunningPath, { force: true });
    return read;
  } catch (error) {
    // No `crashDumps` yet is the first start, not a failure.
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      log.warn(new Error("Could not read the crash dumps", { cause: error }));
    }
    return [];
  }
}

const MAX_DUMPS_READ = 20;

/** Past this a file is no minidump of ours, and is left unread. */
const MAX_DUMP_BYTES = 64 * 1024 * 1024;

/**
 * Every minidump Crashpad has finished writing, read without blocking. One
 * still being written is in `new/`, and moves out once whole.
 */
async function listDumpFiles(dumpsDir: string): Promise<DumpFile[]> {
  const entries = await fs.promises.readdir(dumpsDir, {
    recursive: true,
    withFileTypes: true,
  });
  const dumps = entries.filter(
    (entry) =>
      entry.isFile() &&
      entry.name.endsWith(".dmp") &&
      path.basename(entry.parentPath) !== "new",
  );
  const files = await Promise.all(
    dumps.map(async (entry) => {
      const dumpPath = path.join(entry.parentPath, entry.name);
      try {
        return {
          mtimeMs: (await fs.promises.stat(dumpPath)).mtimeMs,
          path: dumpPath,
        };
      } catch {
        // Pruned since it was listed.
        return undefined;
      }
    }),
  );
  return files.filter((file) => file !== undefined);
}

async function readDumpFileAsync(dumpPath: string): Promise<MinidumpFacts> {
  try {
    if ((await fs.promises.stat(dumpPath)).size > MAX_DUMP_BYTES) {
      return {};
    }
    return readMinidump(await fs.promises.readFile(dumpPath));
    // oxlint-disable-next-line studio/no-read-error-as-missing -- read for a report's details only; nothing is written back
  } catch {
    return {};
  }
}

function readDumpFile(dumpPath: string): MinidumpFacts {
  try {
    if (fs.statSync(dumpPath).size > MAX_DUMP_BYTES) {
      return {};
    }
    return readMinidump(fs.readFileSync(dumpPath));
    // oxlint-disable-next-line studio/no-read-error-as-missing -- read for a report's details only; nothing is written back
  } catch {
    return {};
  }
}

function getCrashRecordPath(app: Electron.App) {
  return path.join(diagnosticsDirOf(app), "last-crash.json");
}

function identifyWebContents(webContents: Electron.WebContents): string {
  // A `webContents` outlives its render process, but not dependably long
  // enough to answer for itself.
  if (webContents.isDestroyed()) {
    return "type=destroyed";
  }
  return `type=${webContents.getType()} id=${webContents.id}`;
}

/**
 * Fold the previous session's dying words into this session: the event its
 * last uncaught throw wrote, logged, and kept in the exception store unless
 * that session got to store it itself.
 *
 * Removed once read, so a later boot does not report the same crash again.
 */
function reportPreviousCrash(app: Electron.App): ExceptionEvent | undefined {
  const recordPath = getCrashRecordPath(app);
  try {
    if (!fs.existsSync(recordPath)) {
      return undefined;
    }
    const contents = fs.readFileSync(recordPath, "utf8");
    fs.rmSync(recordPath, { force: true });
    if (contents.length > MAX_CRASH_RECORD_BYTES) {
      log.warn("Previous session's crash record was too large to read");
      return undefined;
    }
    const parsed = ExceptionEventSchema.safeParse(JSON.parse(contents));
    if (!parsed.success) {
      log.warn("Previous session's crash record was unreadable", parsed.error);
      return undefined;
    }
    log.error(
      `Previous session hit an uncaught exception:\n${formatExceptionEvent(parsed.data, { breadcrumbs: 0 })}`,
    );
    storeExceptionEvent(parsed.data, { once: true });
    return parsed.data;
  } catch (error) {
    log.warn(
      new Error("Could not read the previous crash record", { cause: error }),
    );
    return undefined;
  }
}

function reportProcessError(
  error: unknown,
  origin: "uncaughtException" | "unhandledRejection",
  gate: FaultGate,
) {
  if (isExpectedNetworkError(error)) {
    log.warn(`${origin} from a network failure`, error);
    return;
  }
  const event = gate.admit(
    buildMainExceptionEvent(error, { handled: false, mechanism: origin }),
  );
  if (event) {
    recordExceptionEvent(event);
  }
}

/**
 * Put an uncaught throw's event somewhere it will still be there.
 *
 * Written synchronously rather than through the logger or the exception
 * store. The file logger queues asynchronous appends with no drain on exit,
 * and the store waits a moment to write a burst at once, so
 * anything queued just before the process ends is never read. A main-process
 * throw leaves the app running, but it is the throw most likely to be
 * followed by a quit or a force-quit, and this record has to outlive either.
 * It holds the session's last uncaught throw; the store has the rest.
 *
 * The next start reads it back into the log and the store, so the record
 * still reaches the one file a user can export and the reports they send.
 */
function writeCrashRecord(app: Electron.App, event: ExceptionEvent) {
  // VS Code's own crash diagnostics carry the same latch, after a CI run
  // looped into a 386 MB log without one.
  if (isWritingCrashRecord) {
    return;
  }
  isWritingCrashRecord = true;
  try {
    fs.writeFileSync(getCrashRecordPath(app), JSON.stringify(event));
  } catch {
    // The process is ending either way, and there is nowhere left to say so.
  } finally {
    isWritingCrashRecord = false;
  }
}
