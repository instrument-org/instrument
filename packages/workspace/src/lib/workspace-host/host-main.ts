import ms from "ms";

import { setAppExecPath } from "../app-exec-path";
import { refuseRecordsCopiesHere } from "../local-records/held-copies";
import { acceptGrant, startInHost } from "./boot";
import { type HostPort, serveHostPort, watchParent } from "./host";
import { measureHostLoad } from "./host-load";
import { logPayloadTotals } from "./host-rpc-interceptors";
import { watchHostStalls } from "./host-stalls";
import { setHostStart } from "./host-start";
import { startHostWatchdog } from "./host-watchdog";
import { reportProcessErrors } from "./process-setup";
import {
  bundledBuild,
  HOST_BAD_START_EXIT_CODE,
  HostPortGrantSchema,
  type HostStart,
  HostStartSchema,
} from "./protocol";

/**
 * The workspace's host process: an Electron utility process the main
 * process forks for one workspace (`workspace-host.ts` in Studio), with the
 * start as its one argument. It answers `hello`, `ping`, `start` and
 * `shutdown` on the control port main grants it, hands every other port
 * main grants to the boot (`boot.ts`), and ends when main does.
 *
 * Plain Node otherwise: nothing here or below it imports Electron, which
 * the main build's guard enforces (`electron-builder/no-electron-in-workspace.ts`).
 */

/** How often the host looks for its main process. */
const PARENT_CHECK_MS = ms("1 second");

/** What this process uses of Electron's `process.parentPort`. */
interface ParentPort {
  on(
    event: "message",
    listener: (event: { data: unknown; ports: HostPort[] }) => void,
  ): void;
}

function readStart(): HostStart | undefined {
  try {
    return HostStartSchema.parse(JSON.parse(process.argv[2] ?? ""));
  } catch {
    return undefined;
  }
}

function exitWith(code: number, why: string): never {
  process.stderr.write(`Workspace host ${process.pid}: ${why}\n`);
  process.exit(code);
}

// Every import above has loaded by the time this line runs.
const loadedAt = Date.now();

// First, so that no error nothing catches ends the host, in the migrations
// run before the start as anywhere else.
reportProcessErrors(process);

// What the workspace writes here goes out only through the copier main
// started, never a copy of this process's own.
refuseRecordsCopiesHere();

// A logout, a stop of the app's process group and Ctrl-C in a terminal
// signal every process at once. Main's quit stops the workspace here stage
// by stage and then ends this process, and its port closing or its pid
// going ends it where main is gone (`watchParent`).
for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => undefined);
}

const start = readStart();
if (!start) {
  exitWith(HOST_BAD_START_EXIT_CODE, "its start could not be read");
}
setAppExecPath(start.execPath);
setHostStart(start);
if (!("parentPort" in process)) {
  exitWith(HOST_BAD_START_EXIT_CODE, "not started as a utility process");
}
// Electron sets it on a utility process; its type is in electron.d.ts, which
// this package does not load.
const parentPort = process.parentPort as ParentPort;

watchParent({
  exit: () => {
    exitWith(0, `its main process ${start.parentPid} is gone`);
  },
  intervalMs: PARENT_CHECK_MS,
  parentPid: start.parentPid,
});

const readLoad = measureHostLoad();

// The host's own thread watched as main watches its: stalls logged with the
// calls that ran, and a held thread told to main and its stack taken from a
// worker before main's heartbeat kills the host.
const watchdog = startHostWatchdog();
watchHostStalls({ onTick: watchdog.beat });
logPayloadTotals((line) => {
  console.info(line);
});

parentPort.on("message", ({ data, ports }) => {
  const grant = HostPortGrantSchema.safeParse(data);
  const [port] = ports;
  if (!grant.success || !port) {
    return;
  }
  if (grant.data.name !== "control") {
    try {
      acceptGrant(grant.data, port);
    } catch (error) {
      process.stderr.write(
        `Workspace host ${process.pid}: the ${grant.data.name} port it was granted failed: ${String(error)}\n`,
      );
    }
    return;
  }
  serveHostPort(port, {
    build: bundledBuild() ?? start.build,
    loadedAt,
    nonce: grant.data.nonce,
    // Main's port closes when main ends, before the watchdog's next look.
    onClose: () => {
      exitWith(0, "its main process let go of its port");
    },
    onShutdown: () => {
      // After the answer is on its way; main waits for the exit, not it.
      setImmediate(() => {
        process.exit(0);
      });
    },
    onStart: startInHost,
    pid: process.pid,
    ping: readLoad,
    processStartedAt: performance.timeOrigin,
    run: start.run,
  });
});
