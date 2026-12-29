import { signInRelay } from "@/electron-main/platform-api/sign-in-relay";
import {
  bundledBuild,
  type HostPortGrant,
  HostResponseSchema,
  type HostStart,
  type HostWatchdogNote,
} from "@instrument-org/workspace/workspace-host-protocol";
import { APP_FLAVOR } from "@instrument-org/shared";
import { publisher } from "@/electron-main/rpc/publisher";
import { threadPoolEnv } from "@/electron-main/thread-pool";
import {
  app,
  MessageChannelMain,
  type MessagePortMain,
  powerMonitor,
  utilityProcess,
} from "electron";
import path from "node:path";

import { createScopedLogger, logger } from "./electron-logger";
import { readHostLoadWith } from "./load-note";
import { macModulePath, recordsCopierLauncherPath } from "./mac-native";
import { appViewRule } from "./refused-files";
import {
  emitHostEnd,
  emitHostRun,
  emitHostStoppedForGood,
} from "./workspace-host-runs";
import { followHostStderr, lastHostLines } from "./workspace-host-stderr";
import {
  type HostConnection,
  type HostEnd,
  type SeamEnd,
  type SupervisedEnd,
  HostSupervisor,
} from "./workspace-host-supervisor";
import {
  HOST_SERVICE_NAME,
  noteEndByApp,
  takeEndByApp,
} from "./process-ends-by-app";
import { getLocalWorkspace } from "./workspace-run";

/** The host's own lines: what it writes to stderr. */
const hostLog = createScopedLogger("workspaceHost");

/**
 * How long after the process's own exit, or Chromium's word that it is
 * gone, the other is waited for, and the end of its stderr: the reason
 * comes only with the second, and what it wrote last may still be in the
 * pipe. A process of its own that kept the pipe open does not hold up the end.
 */
const GONE_SETTLE_MS = 200;

/**
 * Ends that are the host's fault rather than the quit's or the system's,
 * each put in Help as a problem to report: a crash, running out of memory,
 * and the heartbeat's kills of a host that stopped answering. An end after
 * which no run follows is put there too, whatever its reason, a host that
 * never started among them (`NEVER_RETRIED`).
 */
const FAULTS: ReadonlySet<string> = new Set([
  "abnormal-exit",
  "crashed",
  "oom",
  "unresponsive",
  "waited-too-long",
]);

/**
 * Ends that cut off what the host was doing without the app asking: the
 * faults, and a kill from outside the app (Force Quit, or the system ending
 * it for memory). The app's own kills are told as `unresponsive` or
 * `waited-too-long`, as a seam's, or come with the quit.
 */
const CUT_OFF: ReadonlySet<string> = new Set([...FAULTS, "killed"]);

/**
 * The host's JavaScript heap limit, in MB: past it V8 ends the host as out
 * of memory and the supervisor starts it again, rather than a runaway
 * growing to the system's own limit. About twice the most the agent has
 * been measured using.
 */
export const HOST_HEAP_LIMIT_MB = 2048;

/** What V8 writes to stderr as it ends a process that ran out of heap. */
// oxlint-disable-next-line studio/no-word-matching -- V8's own fatal error, whose exit code and reason are those of any crash
const OUT_OF_MEMORY = /heap out of memory|OOM error in V8/;

/** When the supervisor stopped starting the host for the rest of the app's run. */
let stoppedAt: string | undefined;

/** The supervisor of this run's host, once started. */
let running: HostSupervisor<ForkedHost> | undefined;

/** How many times the computer has gone to sleep since the host was first started. */
let sleeps = 0;

/**
 * How many times the computer has gone to sleep since the host was first
 * started, for the waits on the host that a sleep should not run out
 * (`awakeTimeout`).
 */
export function computerSleeps(): number {
  return sleeps;
}

/**
 * Marks the running host as ending on purpose, by a development seam, until
 * `done` is called (`HostSupervisor.markSeam`): its end is told as `reason`,
 * which puts nothing in Help and counts toward no restart limit. Nothing
 * where no host runs.
 */
export function markHostSeam(reason: SeamEnd): () => void {
  return running?.markSeam(reason) ?? (() => undefined);
}

/**
 * Whether the host's development seams answer (holding and crashing it): in
 * a development run and a preview build, never in a released one, the gate
 * of main's own freeze on a signal (`freezeMainOnSignal`).
 */
export function hostSeamsOn(): boolean {
  return !app.isPackaged || APP_FLAVOR.kind === "preview";
}

/**
 * When the host stopped for good this run, having ended more times than
 * the supervisor starts it again (`HOST_RESTART_LIMIT`), or in a way that
 * starting it again would repeat: Help's notice asks for a restart.
 */
export function workspaceProcessStoppedAt(): string | undefined {
  return stoppedAt;
}

/** A forked host: its control connection, and the grant of more ports to it. */
type ForkedHost = HostConnection & {
  /** Posts `port` to the process, named by `grant`. */
  grant: (grant: HostPortGrant, port: MessagePortMain) => void;
};

/** The host's entry, one of the workspace's programs (`electron.vite.config.ts`). */
function workspaceHostPath(): string {
  return path.join(app.getAppPath(), "out", "workspace", "workspace-host.js");
}

/**
 * Starts the host process of the workspace this run opened
 * (`@instrument-org/workspace/workspace-host`), an Electron utility process
 * of its own, and keeps it running until the quit. One per workspace rather
 * than one for the app: the workspace package reads one workspace's places
 * process-wide, and a process per workspace keeps a crash to its own
 * workspace (docs/plans/agent-turn-off-the-main-thread.md). Each start is
 * a run, told to `onHostRun` once it answers `hello` and to `onHostEnd` once
 * it ends.
 */
export function startWorkspaceHost(): HostSupervisor<ForkedHost> {
  // A second host would be a second writer of this device's records.
  if (running) {
    throw new Error("The workspace process has already been started");
  }
  const { id, machineDir } = getLocalWorkspace();
  // Names the process in `app.getAppMetrics()` and `child-process-gone`,
  // which is how its end is told apart from every other process's.
  const serviceName = `${HOST_SERVICE_NAME} ${id}`;
  const build = bundledBuild() ?? app.getVersion();
  /** Each run told to `onHostRun`, by its number, until its end is told. */
  const told = new Map<number, number>();
  /** The host's last ping, its event loop's longest hold since the load line last read it. */
  let pinged:
    | { eventLoopDelayMaxMs: number; heapUsedBytes: number; pid: number }
    | undefined;
  readHostLoadWith(() => {
    const read = pinged;
    if (pinged) {
      pinged = { ...pinged, eventLoopDelayMaxMs: 0 };
    }
    return read;
  });
  const ended = (end: SupervisedEnd) => {
    pinged = undefined;
    const pid = told.get(end.run);
    if (pid !== undefined) {
      told.delete(end.run);
      emitHostEnd({
        ...(CUT_OFF.has(end.reason) && end.next !== "quit" && { cutOff: true }),
        pid,
        reason: end.reason,
        run: end.run,
      });
    }
    if (FAULTS.has(end.reason) || end.next === "none") {
      recordFault(end);
    }
    if (end.next === "none") {
      stoppedAt = new Date().toISOString();
      emitHostStoppedForGood();
      publisher.publish("notices.updated", null);
    }
  };
  powerMonitor.on("suspend", () => {
    sleeps += 1;
  });
  const host = new HostSupervisor({
    build,
    connect: ({ nonce, run }) =>
      forkHost({
        execArgv: hostExecArgv({
          // A development run's only: a packaged build's fuse refuses the
          // inspector anyway. The heartbeat holds off while it is open.
          inspect: app.isPackaged
            ? undefined
            : process.env.INSTRUMENT_INSPECT_HOST,
        }),
        nonce,
        serviceName,
        start: {
          build,
          canAnswerTabAsks: true,
          downloader: recordsCopierLauncherPath(),
          execPath: process.execPath,
          hasCamera: true,
          hasPersonHistory: true,
          hasWindow: true,
          launchedAt: performance.timeOrigin,
          nativeModulePath: macModulePath(),
          parentPid: process.pid,
          run,
          seams: hostSeamsOn(),
          signInRelay: signInRelay(),
          viewRule: appViewRule(),
          workspaceMachineDir: machineDir,
          // Every key, so an optional one left out here is a type error.
        } satisfies Record<keyof HostStart, unknown>,
      }),
    cpuSeconds: (pid) =>
      app.getAppMetrics().find((metric) => metric.pid === pid)?.cpu
        .cumulativeCPUUsage,
    log: {
      info: (line) => {
        logger.info(line);
      },
      warn: (line) => {
        logger.warn(line);
      },
    },
    onPing: (ping, pid) => {
      pinged = {
        eventLoopDelayMaxMs: Math.max(
          ping.eventLoopDelayMaxMs,
          pinged?.pid === pid ? pinged.eventLoopDelayMaxMs : 0,
        ),
        heapUsedBytes: ping.heapUsedBytes,
        pid,
      };
    },
    runs: {
      ended,
      started: ({ connection, pid, run, start }) => {
        told.set(run, pid);
        emitHostRun({ grant: connection.grant, pid, run, start });
      },
    },
    sleeps: computerSleeps,
  });
  running = host;
  host.start();
  return host;
}

/**
 * Starts the workspace's host again once it stopped for good this run
 * (`workspaceProcessStoppedAt`), for a start of the workspace asked for
 * again: the supervisor starts the next run afresh, and the notice that
 * Instrument needs to restart goes. Nothing while a host may still run, which would be a
 * second writer of this device's records.
 */
export function startWorkspaceHostAfresh(): void {
  if (!running) {
    throw new Error("The workspace process was never started");
  }
  if (stoppedAt === undefined) {
    return;
  }
  stoppedAt = undefined;
  publisher.publish("notices.updated", null);
  running.startAfresh();
}

/** Puts a host's end in Help, with the last lines it wrote, once per cause a launch. */
function recordFault(end: SupervisedEnd) {
  const lines = lastHostLines();
  void import("./problem-reports")
    .then(({ recordHostCrash }) =>
      recordHostCrash({
        exitCode: end.exitCode,
        lines,
        reason: end.reason,
        run: end.run,
      }),
    )
    .catch((error: unknown) => {
      logger.error("Could not put the workspace process's end in Help", error);
    });
}

/**
 * The options the host's Node starts with: its heap limit
 * (`HOST_HEAP_LIMIT_MB`), and its inspector on the port `inspect` names,
 * where it names one. A utility process takes these as command line
 * switches, so the heap limit goes in `--js-flags`, which the process reads
 * as it makes its isolate: a bare `--max-old-space-size` would reach
 * `process.execArgv` and change nothing.
 */
export function hostExecArgv({
  inspect,
}: {
  inspect: string | undefined;
}): string[] {
  return [
    `--js-flags=--max-old-space-size=${HOST_HEAP_LIMIT_MB}`,
    ...(inspect ? [`--inspect=${inspect}`] : []),
  ];
}

function forkHost({
  execArgv,
  nonce,
  serviceName,
  start,
}: {
  execArgv: string[];
  nonce: string;
  serviceName: string;
  start: HostStart;
}): ForkedHost {
  const child = utilityProcess.fork(
    workspaceHostPath(),
    [JSON.stringify(start)],
    {
      env: threadPoolEnv("host"),
      execArgv,
      serviceName,
      // A utility process takes no stdin: only stdout and stderr can be set,
      // and stdin as anything but `ignore` fails the fork. Stderr is read
      // into main's log (`followHostStderr`), since V8 running out of
      // memory is written there and nowhere else.
      //
      // Stdout is never `inherit` beside it: on Windows an app opened from
      // Explorer, or by `app.relaunch()`, has no stdout to hand on, and the
      // fork then crashes main
      // (docs/findings/a-utility-process-with-one-inherited-stream-crashes-windows.md).
      // The host's console goes to main's log over its link.
      stdio: ["ignore", "ignore", "pipe"],
      // Never `disclaim`: the folders the agent reaches are reachable through
      // what macOS granted this app, and a disclaimed process is a separate
      // entity to TCC, outside those grants.
      //
      // No `session`: the process's `net` requests would use the system
      // network context, which has no HTTP cache. It makes none: the model
      // proxy runs here and fetches through Node's own `fetch`.
    },
  );
  const noted = new Set<(note: HostWatchdogNote) => void>();
  /** Whether V8 said on stderr that the host ran out of memory. */
  let isOutOfMemory = false;
  if (child.stderr) {
    followHostStderr(child.stderr, {
      log: (line) => {
        isOutOfMemory ||= OUT_OF_MEMORY.test(line);
        hostLog.warn(line);
      },
      note: (note) => {
        for (const listener of noted) {
          listener(note);
        }
      },
    });
  }
  const { port1: port, port2 } = new MessageChannelMain();
  child.postMessage(
    { name: "control", nonce, t: "port" } satisfies HostPortGrant,
    [port2],
  );

  const ended = new Set<(end: HostEnd) => void>();
  let isEnded = false;
  let exitCode: number | undefined;
  let gone: HostEnd | undefined;
  let settleTimer: NodeJS.Timeout | undefined;
  /** Whether the host's stderr was read to its end, or it has none. */
  let stderrRead = !child.stderr;
  const end = () => {
    if (isEnded) {
      return;
    }
    isEnded = true;
    clearTimeout(settleTimer);
    takeEndByApp(serviceName);
    app.off("child-process-gone", onGone);
    port.close();
    const said = gone ?? { exitCode: exitCode ?? null, reason: "exited" };
    // Chromium calls V8 ending the process over its heap a crash.
    const how =
      isOutOfMemory && said.reason === "crashed"
        ? { ...said, reason: "oom" }
        : said;
    for (const listener of ended) {
      listener(how);
    }
    ended.clear();
  };
  const heard = () => {
    if (gone && exitCode !== undefined && stderrRead) {
      end();
    } else {
      settleTimer ??= setTimeout(end, GONE_SETTLE_MS);
    }
  };
  const onGone = (_event: Electron.Event, details: Electron.Details): void => {
    // The fork's `serviceName` arrives as `name`; the details' own
    // `serviceName` is the Mojo service, the same for every Node process.
    if (details.type === "Utility" && details.name === serviceName) {
      gone = { exitCode: details.exitCode, reason: details.reason };
      heard();
    }
  };
  app.on("child-process-gone", onGone);
  // A V8 fatal error in the host, just before it crashes, which then ends
  // it as any crash does. An `error` with no listener is thrown from the
  // emit, as an uncaught throw in main. The report, a Node diagnostic
  // report, carries the host's environment, so only where it failed is
  // logged.
  child.on("error", (type, location) => {
    hostLog.error(`${type} at ${location}`);
  });
  child.once("exit", (code) => {
    exitCode = code;
    if (code === 0) {
      // A clean exit has no other reason to wait for.
      gone ??= { exitCode: 0, reason: "clean-exit" };
    }
    heard();
  });
  child.stderr?.once("end", () => {
    stderrRead = true;
    if (gone || exitCode !== undefined) {
      heard();
    }
  });
  const kill = () => {
    const { pid } = child;
    if (pid !== undefined && process.platform !== "win32") {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    } else {
      // On Windows TerminateProcess, no softer than SIGKILL; elsewhere a
      // process not started yet.
      child.kill();
    }
  };
  // The port closes when the process ends, and a port that closed with the
  // process still up leaves it unreachable: either way it is ended, and its
  // exit says how.
  port.on("close", () => {
    if (!isEnded) {
      kill();
    }
  });
  port.start();
  return {
    grant: (grant, granted) => {
      if (isEnded) {
        granted.close();
        return;
      }
      child.postMessage(grant, [granted]);
    },
    kill: () => {
      if (!isEnded) {
        // The supervisor says why it ended the host (`HostSupervisor`), and
        // the host's faults reach Help through `FAULTS`. A port that closed
        // as the process died is not this: that end is filed as it came.
        noteEndByApp(serviceName);
        kill();
      }
    },
    onEnd: (listener) => {
      ended.add(listener);
    },
    onWatchdogNote: (listener) => {
      noted.add(listener);
    },
    onMessage: (listener) => {
      port.on("message", ({ data }) => {
        const parsed = HostResponseSchema.safeParse(data);
        if (parsed.success) {
          listener(parsed.data);
        }
      });
    },
    get pid() {
      return child.pid;
    },
    send: (request) => {
      if (!isEnded) {
        port.postMessage(request);
      }
    },
  };
}
