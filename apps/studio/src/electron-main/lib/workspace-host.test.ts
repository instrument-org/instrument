import { EventEmitter } from "node:events";
import path from "node:path";
import { PassThrough } from "node:stream";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A forked host, as much of `UtilityProcessWrapper` as the code uses. */
type FakeChild = EventEmitter & {
  argv: string[];
  options: { execArgv?: string[]; serviceName?: string };
  pid: number;
  postMessage: (message: unknown, ports: unknown[]) => void;
  stderr: PassThrough;
};

const { children, crashes, ports, published, runKind } = vi.hoisted(() => ({
  children: [] as FakeChild[],
  crashes: [] as { lines: readonly string[]; reason: string; run: number }[],
  ports: [] as (EventEmitter & {
    close: () => void;
    postMessage: (message: unknown) => void;
    sent: unknown[];
    start: () => void;
  })[],
  published: [] as string[],
  /** Whether this computer has a workspace with a folder. */
  runKind: { value: "placed" },
}));

const appEvents = new EventEmitter();

vi.mock("electron", async () => {
  const { EventEmitter: Emitter } = await import("node:events");
  const { PassThrough: Pipe } = await import("node:stream");
  const port = () =>
    Object.assign(new Emitter(), {
      close: () => undefined,
      postMessage(this: { sent: unknown[] }, message: unknown) {
        this.sent.push(message);
      },
      sent: [] as unknown[],
      start: () => undefined,
    });
  return {
    app: {
      getAppPath: () => "app",
      getVersion: () => "1.0.0",
      isPackaged: false,
      off: (event: string, listener: (...args: unknown[]) => void) =>
        appEvents.off(event, listener),
      on: (event: string, listener: (...args: unknown[]) => void) =>
        appEvents.on(event, listener),
    },
    powerMonitor: new Emitter(),
    MessageChannelMain: class {
      port1 = port();
      port2 = port();
      constructor() {
        ports.push(this.port1);
      }
    },
    utilityProcess: {
      fork: (
        _path: string,
        argv: string[],
        options: {
          execArgv?: string[];
          serviceName?: string;
          stdio?: string[];
        },
      ) => {
        // As Electron on Windows does in an app with no stdout of its own:
        // one stream set and the other inherited crashes main.
        const streams = options.stdio?.slice(1) ?? [];
        if (
          streams.includes("inherit") &&
          streams.some((stream) => stream !== "inherit")
        ) {
          throw new Error("One inherited stream crashes main on Windows");
        }
        const child = Object.assign(new Emitter(), {
          argv,
          options,
          kill: () => true,
          pid: 500 + children.length,
          postMessage: () => undefined,
          stderr: new Pipe(),
        });
        children.push(child);
        return child;
      },
    },
  };
});
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: {
    publish: (event: string) => {
      published.push(event);
    },
  },
}));
vi.mock("./electron-logger", () => {
  const quiet = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { createScopedLogger: () => quiet, logger: quiet };
});
vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./load-note", () => ({ readHostLoadWith: vi.fn() }));
vi.mock("./mac-native", () => ({
  macModulePath: () => undefined,
  recordsCopierLauncherPath: () => undefined,
}));
vi.mock("./refused-files", () => ({
  appViewRule: () => ({ chatCopies: [], refused: [], viewable: [], work: [] }),
}));
vi.mock("./workspace-run", () => ({
  getLocalWorkspace: () => ({
    id: "w1",
    machineDir: path.join("machine", "w1"),
  }),
  getWorkspaceRun: () => ({ kind: runKind.value }),
}));
vi.mock("./problem-reports", () => ({
  recordHostCrash: (crash: (typeof crashes)[number]) => {
    crashes.push(crash);
    return Promise.resolve();
  },
}));

/** This file's modules loaded afresh, so each test starts with no host started. */
async function load() {
  vi.resetModules();
  return {
    ...(await import("./workspace-host-runs")),
    ...(await import("./workspace-host-fork")),
    ...(await import("./workspace-host")),
  };
}

/** The last forked host's control port and process. */
function lastHost() {
  const child = children.at(-1);
  const port = ports.at(-1);
  if (!child || !port) {
    throw new Error("No host was forked");
  }
  const start = JSON.parse(child.argv[0] ?? "{}") as { run: number };
  /** Has Chromium tell that this process is gone. */
  const gone = (reason: string) => {
    appEvents.emit("child-process-gone", undefined, {
      exitCode: 5,
      name: child.options.serviceName,
      reason,
      type: "Utility",
    });
  };
  return {
    /** Refuses `hello` with the error `code`. */
    refuseHello: (code: number) => {
      const hello = port.sent.find(
        (message) => (message as { method: string }).method === "hello",
      ) as { id: number };
      port.emit("message", {
        data: {
          error: { code, message: "another build" },
          id: hello.id,
          jsonrpc: "2.0",
        },
      });
    },
    /** Answers `hello` as the run it was started as. */
    answerHello: () => {
      const hello = port.sent.find(
        (message) => (message as { method: string }).method === "hello",
      ) as { id: number; params: { nonce: string } };
      port.emit("message", {
        data: {
          id: hello.id,
          jsonrpc: "2.0",
          result: {
            build: "1.0.0",
            loadedAt: Date.now(),
            nonce: hello.params.nonce,
            pid: child.pid,
            processStartedAt: Date.now(),
            protocolVersion: 2,
            run: start.run,
          },
        },
      });
    },
    /** Answers control `start`, once asked. */
    answerStart: () => {
      const asked = port.sent.find(
        (message) => (message as { method: string }).method === "start",
      ) as { id: number };
      port.emit("message", {
        data: { id: asked.id, jsonrpc: "2.0", result: null },
      });
    },
    /** Ends the process as Chromium and Node both say a crash. */
    crash: (reason: string) => {
      gone(reason);
      child.emit("exit", 5);
    },
    child,
    gone,
    start,
  };
}

describe("the workspace's host process", () => {
  beforeEach(() => {
    children.length = 0;
    crashes.length = 0;
    ports.length = 0;
    published.length = 0;
    runKind.value = "placed";
    appEvents.removeAllListeners();
    vi.useFakeTimers();
    // The fake hosts' pids are made up: a kill must signal no real process.
    vi.spyOn(process, "kill").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("tells each run and its end, reports each crash with the last lines the host wrote before it ended, and says once it stops for good", async () => {
    const {
      onHostEnd,
      onHostRun,
      onHostStoppedForGood,
      startWorkspaceHost,
      workspaceProcessStoppedAt,
    } = await load();
    const heard: string[] = [];
    onHostRun(({ pid, run }) => heard.push(`run ${run} ${pid}`));
    onHostEnd(({ reason, run }) => heard.push(`end ${run} ${reason}`));
    onHostStoppedForGood(() => heard.push("stopped for good"));
    const supervisor = startWorkspaceHost();

    for (let host = 1; host <= 4; host++) {
      const { answerHello, child, crash, start } = lastHost();
      expect(start.run).toBe(host);
      answerHello();
      crash("oom");
      // What the host wrote last reaches main after its exit.
      child.stderr.end(`run ${host} out of memory\n`);
      await vi.advanceTimersByTimeAsync(0);
      // To the next start, before its own hello could time out.
      await vi.advanceTimersToNextTimerAsync();
    }

    expect(heard).toEqual([
      "run 1 500",
      "end 1 oom",
      "run 2 501",
      "end 2 oom",
      "run 3 502",
      "end 3 oom",
      "run 4 503",
      "end 4 oom",
      "stopped for good",
    ]);
    expect(crashes.map(({ lines, reason }) => [reason, lines.at(-1)])).toEqual(
      [1, 2, 3, 4].map((run) => ["oom", `run ${run} out of memory`]),
    );
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(children).toHaveLength(4);
    expect(workspaceProcessStoppedAt()).toBeDefined();
    expect(published).toEqual(["notices.updated"]);
    supervisor.kill();
  });

  it("tells a crash V8 said was over memory as out of memory, and the next run's crash as itself", async () => {
    const { startWorkspaceHost } = await load();
    const supervisor = startWorkspaceHost();
    for (const wrote of [
      "[501:1/2.3:ERROR:node_bindings.cc(204)] OOM error in V8: Ineffective mark-compacts near heap limit Allocation failed - JavaScript heap out of memory\n",
      "",
    ]) {
      const { answerHello, child, crash } = lastHost();
      answerHello();
      crash("crashed");
      child.stderr.end(wrote);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersToNextTimerAsync();
    }

    expect(crashes.map(({ reason }) => reason)).toEqual(["oom", "crashed"]);
    supervisor.kill();
  });

  it("tells the crash diagnostics of the host's ends the app made, and of no end its port's close came before", async () => {
    const { startWorkspaceHost } = await load();
    const { takeEndByApp } = await import("./process-ends-by-app");
    const byApp: boolean[] = [];
    // First, as the crash diagnostics are registered before any host starts.
    appEvents.on("child-process-gone", (_event, details: { name: string }) => {
      byApp.push(takeEndByApp(details.name));
    });
    const supervisor = startWorkspaceHost();
    const { answerHello, child, crash } = lastHost();
    answerHello();
    // A crash, its port's close heard first.
    ports.at(-1)?.emit("close");
    crash("crashed");
    child.stderr.end();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersToNextTimerAsync();

    lastHost().answerHello();
    supervisor.kill();
    lastHost().crash("killed");

    expect(byApp).toEqual([false, true]);
  });

  it("takes Chromium's word of a run's end that comes late as that run's alone, and as the app's doing where it was", async () => {
    const { onHostEnd, startWorkspaceHost } = await load();
    const { takeEndByApp } = await import("./process-ends-by-app");
    const byApp: boolean[] = [];
    appEvents.on("child-process-gone", (_event, details: { name: string }) => {
      byApp.push(takeEndByApp(details.name));
    });
    const ended: string[] = [];
    onHostEnd(({ reason, run }) => ended.push(`${run} ${reason}`));
    const supervisor = startWorkspaceHost();
    const first = lastHost();
    first.answerHello();
    first.child.emit("exit", 5);
    first.child.stderr.end();
    // Past the wait for Chromium's word, to the next run.
    await vi.advanceTimersByTimeAsync(ms("2 seconds"));
    const second = lastHost();
    expect(second.start.run).toBe(2);
    second.answerHello();

    first.gone("crashed");
    await vi.advanceTimersByTimeAsync(ms("1 second"));
    expect(ended).toEqual(["1 exited"]);

    supervisor.kill();
    second.child.emit("exit", 9);
    await vi.advanceTimersByTimeAsync(ms("1 second"));
    second.gone("killed");
    expect(byApp).toEqual([false, true]);
  });

  it("never starts a second host, which would be a second writer of this device's records", async () => {
    const { startWorkspaceHost } = await load();
    const supervisor = startWorkspaceHost();

    expect(() => startWorkspaceHost()).toThrow(/already been started/);
    expect(children).toHaveLength(1);
    supervisor.kill();
  });

  it("tells an end as cutting off the run where the host failed or something outside the app killed it, and not where a development seam or the quit ended it", async () => {
    const { markHostSeam, onHostEnd, onHostRun, startWorkspaceHost } =
      await load();
    const heard: string[] = [];
    let startRun = () => Promise.resolve();
    onHostRun(({ start }) => {
      startRun = start;
    });
    onHostEnd(({ cutOff, reason }) => heard.push(`${reason} ${cutOff ?? "-"}`));
    const supervisor = startWorkspaceHost();
    const crashRun = async (reason = "crashed") => {
      const { answerHello, child, crash } = lastHost();
      answerHello();
      crash(reason);
      child.stderr.end();
      await vi.advanceTimersByTimeAsync(0);
      // To the next start.
      await vi.advanceTimersToNextTimerAsync();
    };

    await crashRun();
    await crashRun("killed");
    markHostSeam("crashed-by-seam");
    await crashRun();
    lastHost().answerHello();
    void startRun();
    lastHost().answerStart();
    supervisor.quitting();
    await crashRun();

    expect(heard).toEqual([
      "crashed true",
      "killed true",
      "crashed-by-seam -",
      "crashed -",
    ]);
    supervisor.kill();
  });

  it("starts a host that stopped for good afresh, once its process has ended, and takes Help's notice back", async () => {
    const {
      startWorkspaceHost,
      startWorkspaceHostAfresh,
      workspaceProcessStoppedAt,
    } = await load();
    const { isWorkingBehindIcon, setTrayUp } =
      await import("@/electron-main/tray/tray-up");
    setTrayUp(true);
    const supervisor = startWorkspaceHost();
    lastHost().answerHello();
    // While it runs, asking again starts no other.
    startWorkspaceHostAfresh();
    expect(children).toHaveLength(1);

    supervisor.giveUp("link-failed", "could not be linked");
    lastHost().crash("killed");
    lastHost().child.stderr.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(workspaceProcessStoppedAt()).toBeDefined();
    expect(isWorkingBehindIcon()).toBe(false);

    startWorkspaceHostAfresh();
    expect(isWorkingBehindIcon()).toBe(true);
    expect(children).toHaveLength(2);
    expect(lastHost().start.run).toBe(2);
    expect(workspaceProcessStoppedAt()).toBeUndefined();
    expect(published).toEqual(["notices.updated", "notices.updated"]);
    supervisor.kill();
  });

  it("puts a host that never started in Help, as it does a crash", async () => {
    const { HOST_ERROR } =
      await import("@instrument-org/workspace/workspace-host-protocol");
    const { startWorkspaceHost, workspaceProcessStoppedAt } = await load();
    const supervisor = startWorkspaceHost();
    const { child, refuseHello } = lastHost();

    // The app's files were replaced under it: no run follows.
    refuseHello(HOST_ERROR.buildMismatch);
    child.emit("exit", 9);
    await vi.advanceTimersByTimeAsync(ms("1 second"));

    expect(workspaceProcessStoppedAt()).toBeDefined();
    expect(crashes.map(({ reason }) => reason)).toEqual(["build-mismatch"]);
    expect(children).toHaveLength(1);
    supervisor.kill();
  });

  it("logs a V8 fatal error in the host as the host's, which main would otherwise throw as its own", async () => {
    const { startWorkspaceHost } = await load();
    const { createScopedLogger } = await import("./electron-logger");
    const supervisor = startWorkspaceHost();
    const { answerHello, child, crash } = lastHost();
    answerHello();

    // Electron's utility process is an EventEmitter: an `error` no
    // listener takes is thrown from the emit, an uncaught throw in main.
    expect(() =>
      child.emit("error", "FatalError", "v8::Isolate::Enter", "{}"),
    ).not.toThrow();
    crash("crashed");
    await vi.advanceTimersByTimeAsync(ms("1 second"));

    expect(createScopedLogger("workspaceHost").error).toHaveBeenCalledWith(
      expect.stringContaining("v8::Isolate::Enter"),
    );
    expect(crashes.map(({ reason }) => reason)).toEqual(["crashed"]);
    supervisor.kill();
  });

  it("starts its first run on the process forked ahead of it, and the next on one of its own", async () => {
    const { forkHostEarly, startWorkspaceHost } = await load();
    forkHostEarly();
    expect(children).toHaveLength(1);
    const supervisor = startWorkspaceHost();

    expect(children).toHaveLength(1);
    const { answerHello, child, crash, start } = lastHost();
    expect(start.run).toBe(1);
    answerHello();
    crash("crashed");
    child.stderr.end();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersToNextTimerAsync();

    expect(children).toHaveLength(2);
    expect(lastHost().start.run).toBe(2);
    supervisor.kill();
  });

  it("forks its first run afresh where the process forked ahead of it has ended", async () => {
    const { forkHostEarly, startWorkspaceHost } = await load();
    forkHostEarly();
    children[0]?.emit("exit", 5);
    const supervisor = startWorkspaceHost();

    expect(children).toHaveLength(2);
    expect(lastHost().start.run).toBe(1);
    supervisor.kill();
  });

  it("forks nothing ahead where the workspace has no folder yet", async () => {
    runKind.value = "unplaced";
    const { forkHostEarly } = await load();
    forkHostEarly();
    expect(children).toHaveLength(0);
  });

  it("starts the host with its heap limit, and with its inspector where a development run names a port", async () => {
    const { HOST_HEAP_LIMIT_MB, startWorkspaceHost } = await load();
    vi.stubEnv("INSTRUMENT_INSPECT_HOST", "9340");
    const supervisor = startWorkspaceHost();

    expect(lastHost().child.options.execArgv).toEqual([
      `--js-flags=--max-old-space-size=${HOST_HEAP_LIMIT_MB}`,
      "--inspect=9340",
    ]);
    supervisor.kill();
    vi.unstubAllEnvs();
  });
});
