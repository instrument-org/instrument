import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

const { closeEnded } = vi.hoisted(() => ({ closeEnded: vi.fn() }));

vi.mock("electron", () => ({
  app: { getAppPath: () => "" },
  utilityProcess: { fork: vi.fn() },
}));
vi.mock("./electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    throw error;
  },
}));
// The real one closes the daemons of every app on this computer that ended.
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/electron")
  >()),
  closeAgentBrowserSessionsOfEndedApps: closeEnded,
}));

const {
  endHostRunProcesses,
  hostShellExited,
  noteHostShell,
  noteHostTreeSettled,
  noteHostTreeStarted,
} = await import("./host-process-trees");
const { emitHostEnd } = await import("./workspace-host-runs");

const started: ChildProcess[] = [];
afterEach(() => {
  for (const child of started.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  }
  closeEnded.mockClear();
});

/** Runs Node with `script` as a tree of its own, as the agent's background programs run. */
function startTree(script = "setInterval(() => {}, 1000);") {
  const child = spawn(process.execPath, ["-e", script], {
    detached: process.platform !== "win32",
    stdio: "ignore",
  });
  started.push(child);
  const { pid } = child;
  if (pid === undefined) {
    throw new Error("the tree did not start");
  }
  return { child, pid };
}

/** Settles with `"ended"` once `child` has ended; never where it keeps running. */
function exitOf(child: ChildProcess): Promise<"ended"> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve("ended");
      return;
    }
    child.once("exit", () => {
      resolve("ended");
    });
  });
}

/** A shell's process as Electron gives one, which exits when told to stop. */
function fakeShell(pid: number) {
  const shell = Object.assign(new EventEmitter(), {
    pid: pid as number | undefined,
    postMessage: vi.fn((message: { type: string }) => {
      if (message.type === "shutdown") {
        shell.pid = undefined;
        shell.emit("exit", 0);
      }
    }),
  });
  return shell;
}

describe("the processes a run of the host started", () => {
  it("ends a tree the run reported once the run ends", async () => {
    const { child, pid } = startTree();
    noteHostTreeStarted({ pid, run: 1 });

    emitHostEnd({ pid: 900, reason: "crashed", run: 1 });

    expect(await exitOf(child)).toBe("ended");
    await vi.waitFor(() => {
      expect(closeEnded).toHaveBeenCalled();
    });
  });

  it("ends a child started with no group of its own", async () => {
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000);"],
      {
        stdio: "ignore",
      },
    );
    started.push(child);
    noteHostTreeStarted({ pid: child.pid ?? 0, run: 2 });

    await endHostRunProcesses(2);

    expect(await exitOf(child)).toBe("ended");
  });

  it("leaves a tree alone once its leader settled", async () => {
    const { child, pid } = startTree();
    noteHostTreeStarted({ pid, run: 3 });
    noteHostTreeSettled({ pid, run: 3 });

    await endHostRunProcesses(3);

    expect(child.exitCode).toBeNull();
    expect(child.signalCode).toBeNull();
  });

  it("ends at once a tree reported after its run ended", async () => {
    await endHostRunProcesses(4);
    const { child, pid } = startTree();

    noteHostTreeStarted({ pid, run: 4 });

    expect(await exitOf(child)).toBe("ended");
  });

  it("stops the run's shells before it closes the browser daemons of processes gone", async () => {
    const shell = fakeShell(1234);
    const order: string[] = [];
    shell.on("exit", () => order.push("shell exited"));
    closeEnded.mockImplementation(() => {
      order.push("daemons closed");
      return Promise.resolve();
    });
    // `as`: only what the run's end reaches of Electron's process.
    expect(noteHostShell(5, shell as never)).toBe(true);

    await endHostRunProcesses(5);

    expect(shell.postMessage).toHaveBeenCalledWith({ type: "shutdown" });
    expect(order).toEqual(["shell exited", "daemons closed"]);
    expect(noteHostShell(5, fakeShell(1235) as never)).toBe(false);
  });

  it("ends the trees a shell reported when that shell exits mid-run", async () => {
    const { child, pid } = startTree();
    const other = startTree();
    noteHostTreeStarted({ pid, run: 6 }, 1234);
    noteHostTreeStarted({ pid: other.pid, run: 6 }, 1236);

    await hostShellExited(6, 1234);

    expect(await exitOf(child)).toBe("ended");
    expect(other.child.exitCode).toBeNull();
    expect(other.child.signalCode).toBeNull();
  });
});
