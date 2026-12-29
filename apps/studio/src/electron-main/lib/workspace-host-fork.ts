import { signInRelay } from "@/electron-main/platform-api/sign-in-relay";
import { threadPoolEnv } from "@/electron-main/thread-pool";
import { APP_FLAVOR } from "@instrument-org/shared";
import {
  bundledBuild,
  type HostStart,
} from "@instrument-org/workspace/workspace-host-protocol";
import { app, type UtilityProcess, utilityProcess } from "electron";
import path from "node:path";

import { createScopedLogger } from "./electron-logger";
import { macModulePath, recordsCopierLauncherPath } from "./mac-native";
import { HOST_SERVICE_NAME } from "./process-ends-by-app";
import { appViewRule } from "./refused-files";
import { getLocalWorkspace, getWorkspaceRun } from "./workspace-run";

const hostLog = createScopedLogger("workspaceHost");

/**
 * The host's JavaScript heap limit, in MB: past it V8 ends the host as out
 * of memory and the supervisor starts it again, rather than a runaway
 * growing to the system's own limit. About twice the most the agent has
 * been measured using.
 */
export const HOST_HEAP_LIMIT_MB = 2048;

/** A process forked for the workspace's host, which does nothing of the workspace's until main starts it. */
export interface HostProcess {
  child: UtilityProcess;
  /** When it was forked, in epoch ms. */
  forkedAt: number;
  /** Names it in `app.getAppMetrics()` and `child-process-gone`. */
  serviceName: string;
}

/** The build the host is forked by and answers `hello` with. */
export function hostBuild(): string {
  return bundledBuild() ?? app.getVersion();
}

/**
 * Whether the host's development seams answer (holding and crashing it): in
 * a development run and a preview build, never in a released one, the gate
 * of main's own freeze on a signal (`freezeMainOnSignal`).
 */
export function hostSeamsOn(): boolean {
  return !app.isPackaged || APP_FLAVOR.kind === "preview";
}

/** The host's entry, one of the workspace's programs (`electron.vite.config.ts`). */
function workspaceHostPath(): string {
  return path.join(app.getAppPath(), "out", "workspace", "workspace-host.js");
}

/**
 * The options the host's Node starts with: its heap limit
 * (`HOST_HEAP_LIMIT_MB`), and its inspector on the port `inspect` names,
 * where it names one. A utility process takes these as command line
 * switches, so the heap limit goes in `--js-flags`, which the process reads
 * as it makes its isolate: a bare `--max-old-space-size` would reach
 * `process.execArgv` and change nothing.
 */
function hostExecArgv({ inspect }: { inspect: string | undefined }): string[] {
  return [
    `--js-flags=--max-old-space-size=${HOST_HEAP_LIMIT_MB}`,
    ...(inspect ? [`--inspect=${inspect}`] : []),
  ];
}

/** Forks a process for run `run` of the host, with that run's start. */
export function forkHostProcess(run: number): HostProcess {
  const { id, machineDir } = getLocalWorkspace();
  // How its end is told apart from every other process's, and from another
  // run's, whose end Chromium can tell of after this one was forked.
  const serviceName = `${HOST_SERVICE_NAME} ${id} ${run}`;
  const start = {
    build: hostBuild(),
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
  } satisfies Record<keyof HostStart, unknown> satisfies HostStart;
  const forkedAt = Date.now();
  const child = utilityProcess.fork(
    workspaceHostPath(),
    [JSON.stringify(start)],
    {
      env: threadPoolEnv("host"),
      execArgv: hostExecArgv({
        // A development run's only: a packaged build's fuse refuses the
        // inspector anyway. The heartbeat holds off while it is open.
        inspect: app.isPackaged
          ? undefined
          : process.env.INSTRUMENT_INSPECT_HOST,
      }),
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
  // A V8 fatal error in the host, just before it crashes, which then ends
  // it as any crash does. An `error` with no listener is thrown from the
  // emit, as an uncaught throw in main. The report, a Node diagnostic
  // report, carries the host's environment, so only where it failed is
  // logged.
  child.on("error", (type, location) => {
    hostLog.error(`${type} at ${location}`);
  });
  return { child, forkedAt, serviceName };
}

/** The process forked ahead of the workspace's start, until that start takes it or it ends. */
let early: HostProcess | undefined;

/**
 * Forks the process of the host's first run ahead of the workspace's start,
 * so the host's code loads while the rest of main does. It opens nothing of
 * the workspace's: it loads, and waits for the ports `startWorkspaceHost`
 * grants it. Nothing where the workspace has no folder yet, or the fork
 * fails, which the start's own fork then meets.
 */
export function forkHostEarly(): void {
  if (early || getWorkspaceRun().kind !== "placed") {
    return;
  }
  try {
    const forked = forkHostProcess(1);
    early = forked;
    // The crash diagnostics log and report how it ended.
    forked.child.once("exit", () => {
      if (early === forked) {
        early = undefined;
      }
    });
  } catch (error) {
    hostLog.warn("Could not fork the workspace process early", error);
  }
}

/** The process `forkHostEarly` forked, where one still runs, once. */
export function takeEarlyHost(): HostProcess | undefined {
  const taken = early;
  early = undefined;
  return taken;
}
