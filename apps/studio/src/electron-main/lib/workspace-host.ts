import {
  type HostPortGrant,
  HostResponseSchema,
  type HostStart,
} from "@instrument-org/workspace/workspace-host-protocol";
import { APP_FLAVOR } from "@instrument-org/shared";
import { app, MessageChannelMain, utilityProcess } from "electron";
import path from "node:path";

import { logger } from "./electron-logger";
import { macModulePath } from "./mac-native";
import {
  type HostConnection,
  type HostEnd,
  HostSupervisor,
} from "./workspace-host-supervisor";
import { getLocalWorkspace } from "./workspace-run";

/**
 * How long after the process's own exit, or Chromium's word that it is
 * gone, the other is waited for: the reason comes only with the second.
 */
const GONE_SETTLE_MS = 200;

/** The host's entry, built beside the main process's own (`electron.vite.config.ts`). */
function workspaceHostPath(): string {
  return path.join(app.getAppPath(), "out", "main", "workspace-host.js");
}

/**
 * Starts the host process of the workspace this run opened
 * (`@instrument-org/workspace/workspace-host`), an Electron utility process
 * of its own, and keeps it running until the quit. One per workspace rather
 * than one for the app: the workspace package reads one workspace's config
 * process-wide, and a process per workspace keeps a crash to its own
 * workspace (docs/plans/agent-turn-off-the-main-thread.md). It hosts nothing
 * yet, behind the Developer flag Workspace Process.
 */
export function startWorkspaceHost(): HostSupervisor {
  const { id, machineDir } = getLocalWorkspace();
  // Names the process in `app.getAppMetrics()` and `child-process-gone`,
  // which is how its end is told apart from every other process's.
  const serviceName = `Instrument Workspace ${id}`;
  const build = app.getVersion();
  const host = new HostSupervisor({
    build,
    connect: (nonce) =>
      forkHost({
        nonce,
        serviceName,
        start: {
          build,
          canAnswerTabAsks: true,
          execPath: process.execPath,
          hasCamera: true,
          hasPersonHistory: true,
          hasWindow: true,
          nativeModulePath: macModulePath(),
          parentPid: process.pid,
          run: 1,
          // The gate of main's own freeze on a signal (`freezeMainOnSignal`).
          seams: !app.isPackaged || APP_FLAVOR.kind === "preview",
          workspaceMachineDir: machineDir,
        },
      }),
    log: {
      info: (line) => {
        logger.info(line);
      },
      warn: (line) => {
        logger.warn(line);
      },
    },
  });
  host.start();
  return host;
}

function forkHost({
  nonce,
  serviceName,
  start,
}: {
  nonce: string;
  serviceName: string;
  start: HostStart;
}): HostConnection {
  const child = utilityProcess.fork(
    workspaceHostPath(),
    [JSON.stringify(start)],
    {
      serviceName,
      // A utility process takes no stdin: only stdout and stderr can be set,
      // and stdin as anything but `ignore` fails the fork.
      stdio: ["ignore", "inherit", "inherit"],
      // Never `disclaim`: the folders the agent reaches are reachable through
      // what macOS granted this app, and a disclaimed process is a separate
      // entity to TCC, outside those grants.
      //
      // No `session`: the process's `net` requests use the system network
      // context, which has no HTTP cache. It makes none yet; the model
      // proxy moving here is where that gets decided.
    },
  );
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
  const end = () => {
    if (isEnded) {
      return;
    }
    isEnded = true;
    clearTimeout(settleTimer);
    app.off("child-process-gone", onGone);
    port.close();
    const how = gone ?? { exitCode: exitCode ?? null, reason: "exited" };
    for (const listener of ended) {
      listener(how);
    }
    ended.clear();
  };
  const heard = () => {
    if (gone && exitCode !== undefined) {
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
  child.once("exit", (code) => {
    exitCode = code;
    if (code === 0) {
      // A clean exit has no other reason to wait for.
      gone ??= { exitCode: 0, reason: "clean-exit" };
    }
    heard();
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
    kill: () => {
      if (!isEnded) {
        kill();
      }
    },
    onEnd: (listener) => {
      ended.add(listener);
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
