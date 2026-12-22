import ms from "ms";

import { setAppExecPath } from "../app-exec-path";
import { refuseRecordsCopiesHere } from "../local-records/held-copies";
import { type HostPort, serveHostPort, watchParent } from "./host";
import {
  HOST_BAD_START_EXIT_CODE,
  HostPortGrantSchema,
  type HostStart,
  HostStartSchema,
} from "./protocol";

/**
 * The workspace's host process: an Electron utility process the main
 * process forks for one workspace (`workspace-host.ts` in Studio), with the
 * start as its one argument. It hosts nothing yet; it answers `hello`,
 * `ping`, `start` and `shutdown` on the control port main grants it, and
 * ends when main does.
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

// What the workspace writes here goes out only through the copier main
// started, never a copy of this process's own.
refuseRecordsCopiesHere();

const start = readStart();
if (!start) {
  exitWith(HOST_BAD_START_EXIT_CODE, "its start could not be read");
}
setAppExecPath(start.execPath);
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

parentPort.on("message", ({ data, ports }) => {
  const grant = HostPortGrantSchema.safeParse(data);
  const [port] = ports;
  // The control port is the one this process serves yet.
  if (!grant.success || grant.data.name !== "control" || !port) {
    return;
  }
  serveHostPort(port, {
    build: start.build,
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
    // Nothing is hosted here yet, so there is nothing to start.
    onStart: () => Promise.resolve(),
    pid: process.pid,
    run: start.run,
  });
});
