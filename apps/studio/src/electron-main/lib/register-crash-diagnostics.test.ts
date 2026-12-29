import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { guests } from "@/electron-main/browser-view/guest-registry";
import { type CaptureContext } from "@instrument-org/shared";
import {
  buildExceptionEvent,
  type ExceptionEvent,
} from "@instrument-org/shared/exceptions";

import { describeGpuDrawing } from "./gpu-drawing";
import { type MinidumpFacts } from "./minidump";
import { noteEndByApp } from "./process-ends-by-app";
import {
  endedSessionRecorded,
  noteSystemEndingSession,
  registerCrashDiagnostics,
} from "./register-crash-diagnostics";

const CONTEXTS = {
  app: {
    channel: "latest",
    flavor: "release",
    packaged: true,
    version: "2.0.0",
  },
  culture: { locale: "en-US", timeZone: "UTC" },
  os: { arch: "arm64", platform: "darwin", version: "26.1" },
  process: { rssMb: 400, uptimeMs: 1000 },
  runtime: { chrome: "1", electron: "1", node: "1" },
};

const {
  buildMainExceptionEvent,
  keyring,
  lastProcessRead,
  log,
  readWindowDump,
  recordEndedSession,
  recordExceptionEvent,
  recordSlowdown,
  recordWindowCrash,
  stopConsoleLogging,
  storeExceptionEvent,
} = vi.hoisted(() => ({
  buildMainExceptionEvent: vi.fn(),
  keyring: { answered: Promise.resolve() },
  lastProcessRead: vi.fn<() => unknown>(() => undefined),
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
  /** What a dump whose bytes read `window` says, standing in for a renderer's. */
  readWindowDump: vi.fn<() => MinidumpFacts>(() => ({})),
  recordEndedSession: vi.fn(),
  recordExceptionEvent: vi.fn(),
  recordSlowdown: vi.fn(),
  recordWindowCrash: vi.fn(),
  stopConsoleLogging: vi.fn(),
  storeExceptionEvent: vi.fn(),
}));

vi.mock("electron", () => ({}));
vi.mock("./problem-reports", () => ({
  recordEndedSession,
  recordSlowdown,
  recordWindowCrash,
}));
vi.mock("./key-file", () => ({
  get keyringAnswered() {
    return keyring.answered;
  },
}));
vi.mock("./process-cpu", () => ({ lastProcessRead }));
vi.mock("./minidump", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./minidump")>();
  return {
    ...actual,
    readMinidump: (bytes: Buffer) =>
      bytes.toString() === "window"
        ? readWindowDump()
        : actual.readMinidump(bytes),
  };
});

vi.mock("./electron-logger", () => ({
  createScopedLogger: () => log,
  stopConsoleLogging,
}));
vi.mock("./capture-server-exception", () => ({
  buildMainExceptionEvent,
  recordExceptionEvent,
}));
vi.mock("./exception-store", () => ({ storeExceptionEvent }));

const eventFor = (error: unknown, context?: CaptureContext): ExceptionEvent =>
  buildExceptionEvent(error, {
    breadcrumbs: [],
    context,
    contexts: CONTEXTS,
    defaultArea: "studio",
    paths: {},
  });

// A real directory, because the crash record is written with real `fs`: the
// point of the record is that it survives a process the logger does not.
let crashDir = "";
const crashRecordPath = () => path.join(crashDir, "last-crash.json");
const sessionMarkerPath = () => path.join(crashDir, "app.lock");
const freezeMarkerPath = () => path.join(crashDir, "main-freeze.json");
const crashDumpsDir = () => path.join(crashDir, "Crashpad");

/** What the fake app reports of Chromium's GPU features. */
let gpuFeatures: Record<string, string> = {};

// Test double for the two `Electron.App` events this module subscribes to and
// its readiness, which `ready` settles; the real interface is far too large to
// implement.
function createFakeApp(userData = crashDir) {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const switches = new Set<string>();
  let ready = () => {};
  const whenReady = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const app = {
    whenReady: () => whenReady,
    getPath: (name: string) =>
      name === "crashDumps" ? path.join(userData, "Crashpad") : userData,
    getGPUFeatureStatus: () => gpuFeatures,
    commandLine: {
      appendSwitch: (name: string) => switches.add(name),
      removeSwitch: (name: string) => switches.delete(name),
    },
    getVersion: () => "2.0.0",
    on: (event: string, listener: (...args: unknown[]) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return app;
    },
  };
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) {
      listener(...args);
    }
  };
  return { app: app as unknown as Electron.App, emit, ready, switches };
}

function createFakeWebContents(type: string) {
  return { getType: () => type, id: 7, isDestroyed: () => false };
}

describe("registerCrashDiagnostics", () => {
  let inheritedMonitor: readonly NodeJS.UncaughtExceptionListener[] = [];
  let inheritedUncaught: readonly NodeJS.UncaughtExceptionListener[] = [];
  let inheritedRejection: readonly NodeJS.UnhandledRejectionListener[] = [];
  let inheritedExit: readonly NodeJS.ExitListener[] = [];

  const addedExitListeners = () =>
    process
      .listeners("exit")
      .filter((listener) => !inheritedExit.includes(listener));

  const addedMonitorListeners = () =>
    process
      .listeners("uncaughtExceptionMonitor")
      .filter((listener) => !inheritedMonitor.includes(listener));

  const addedUncaughtListeners = () =>
    process
      .listeners("uncaughtException")
      .filter((listener) => !inheritedUncaught.includes(listener));

  const addedRejectionListeners = () =>
    process
      .listeners("unhandledRejection")
      .filter((listener) => !inheritedRejection.includes(listener));

  beforeEach(() => {
    // Long up, so a marker in a test reads as from this boot unless it says not.
    vi.spyOn(os, "uptime").mockReturnValue(1e10);
    vi.clearAllMocks();
    buildMainExceptionEvent.mockImplementation(eventFor);
    crashDir = fs.mkdtempSync(path.join(os.tmpdir(), "crash-diagnostics-"));
    inheritedMonitor = process.listeners("uncaughtExceptionMonitor");
    inheritedUncaught = process.listeners("uncaughtException");
    inheritedRejection = process.listeners("unhandledRejection");
    inheritedExit = process.listeners("exit");

    // The handlers attach to the shared process object, so leaving one on
    // would let this test's registration answer the next test's throw.
    return () => {
      vi.unstubAllEnvs();
      for (const listener of addedMonitorListeners()) {
        process.off("uncaughtExceptionMonitor", listener);
      }
      for (const listener of addedUncaughtListeners()) {
        process.off("uncaughtException", listener);
      }
      for (const listener of addedRejectionListeners()) {
        process.off("unhandledRejection", listener);
      }
      for (const listener of addedExitListeners()) {
        process.off("exit", listener);
      }
      fs.rmSync(crashDir, { force: true, recursive: true });
    };
  });

  it("records a renderer crash without naming the page it was showing", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    emit("render-process-gone", {}, createFakeWebContents("webview"), {
      exitCode: 133,
      reason: "crashed",
    });

    expect(log.error).toHaveBeenCalledWith(
      "render-process-gone type=webview id=7 reason=crashed exitCode=133",
    );
    expect(buildMainExceptionEvent).toHaveBeenCalledWith(
      expect.objectContaining({ name: "RenderProcessGone" }),
      {
        data: {
          exitCode: 133,
          reason: "crashed",
          webContents: "type=webview id=7",
        },
        handled: false,
        level: "fatal",
        mechanism: "process-gone",
      },
    );
    expect(recordExceptionEvent).toHaveBeenCalledOnce();
  });

  it("treats a page's popup as a site's page, not a window of the app's", async () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);
    const collectJavaScriptCallStack = vi.fn(() => Promise.resolve(""));
    const popup = Object.assign(new EventEmitter(), {
      ...createFakeWebContents("window"),
      id: 41,
      mainFrame: { collectJavaScriptCallStack },
    });
    emit("web-contents-created", {}, popup);
    // The fields a record reads; a real `WebContents` needs Electron.
    guests.track(popup as unknown as Electron.WebContents, "popup");

    popup.emit("unresponsive");
    await Promise.resolve();
    expect(collectJavaScriptCallStack).not.toHaveBeenCalled();
    expect(recordExceptionEvent).not.toHaveBeenCalled();

    emit("render-process-gone", {}, popup, { exitCode: 5, reason: "crashed" });
    expect(log.error).toHaveBeenCalledWith(
      "render-process-gone type=window id=41 reason=crashed exitCode=5",
    );
  });

  it("says so when a renderer that already went away crashed", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    emit(
      "render-process-gone",
      {},
      { ...createFakeWebContents("window"), isDestroyed: () => true },
      { exitCode: 1, reason: "oom" },
    );

    expect(log.error).toHaveBeenCalledWith(
      "render-process-gone type=destroyed reason=oom exitCode=1",
    );
  });

  it("records a window's renderer crash with what its dump and memory say, and leaves the dump out of the next start", async () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);
    const pending = path.join(crashDumpsDir(), "pending");
    fs.mkdirSync(pending, { recursive: true });
    const dumpPath = path.join(pending, "w.dmp");
    fs.writeFileSync(dumpPath, "window");
    readWindowDump.mockReturnValue({
      exceptionCode: "0x80000003",
      module: "Electron Framework",
      pid: process.pid + 1,
    });
    lastProcessRead.mockReturnValue({
      at: Date.now(),
      metrics: [
        {
          memory: {
            peakWorkingSetSize: 2048 * 1024,
            workingSetSize: 1024 * 1024,
          },
          pid: process.pid + 1,
          type: "Tab",
        },
      ],
    });

    emit("render-process-gone", {}, createFakeWebContents("window"), {
      exitCode: 5,
      reason: "crashed",
    });

    await vi.waitFor(() => {
      expect(recordExceptionEvent).toHaveBeenCalledOnce();
    });
    expect(buildMainExceptionEvent.mock.calls[0]?.[1]).toMatchObject({
      data: {
        dump: {
          exceptionCode: "0x80000003",
          module: "Electron Framework",
        },
        memory: { peakWorkingSetMB: 2048, workingSetMB: 1024 },
        reason: "crashed",
        webContents: "type=window id=7",
      },
      level: "fatal",
      mechanism: "process-gone",
    });
    const [recorded] = recordExceptionEvent.mock.calls[0] ?? [];
    const [error, context] = buildMainExceptionEvent.mock.calls[0] ?? [];
    // Grouped by what the dump names, apart from every other renderer crash.
    expect(recorded?.fingerprint).not.toBe(
      eventFor(error, context).fingerprint,
    );
    await vi.waitFor(() => {
      expect(recordWindowCrash).toHaveBeenCalledWith({
        dump: expect.objectContaining({
          path: dumpPath,
          processType: "renderer",
        }),
        event: recorded,
        reason: "crashed",
      });
    });
    expect(log.error).toHaveBeenCalledWith(
      `render-process-gone type=window id=7 reason=crashed exitCode=5; renderer process, 0x80000003 in Electron Framework, its minidump is ${dumpPath}`,
    );

    await vi.waitFor(() => {
      expect(
        fs.existsSync(
          path.join(crashDir, "crash-dumps-reported-while-running"),
        ),
      ).toBe(true);
    });
    vi.clearAllMocks();
    registerCrashDiagnostics(createFakeApp().app);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("records a child process crash by name", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    emit(
      "child-process-gone",
      {},
      {
        exitCode: 5,
        name: "Network Service",
        reason: "crashed",
        serviceName: "network.mojom.NetworkService",
        type: "Utility",
      },
    );

    expect(log.error).toHaveBeenCalledWith(
      "child-process-gone type=Utility name=Network Service reason=crashed exitCode=5",
    );
  });

  it("files no crash for a process the app killed itself, and files the next end by that name", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);
    const killed = {
      exitCode: 9,
      name: "Instrument Workspace default",
      reason: "killed",
      serviceName: "node.mojom.NodeService",
      type: "Utility",
    };

    noteEndByApp(killed.name);
    emit("child-process-gone", {}, killed);
    expect(log.error).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      "child-process-gone type=Utility name=Instrument Workspace default reason=killed exitCode=9",
    );

    emit("child-process-gone", {}, killed);
    expect(log.error).toHaveBeenCalledWith(
      "child-process-gone type=Utility name=Instrument Workspace default reason=killed exitCode=9",
    );
  });

  it("leaves the workspace's id, made of the person's name for it, out of the event of its host's crash", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    emit(
      "child-process-gone",
      {},
      {
        exitCode: 11,
        name: "Instrument Workspace garden-plans",
        reason: "crashed",
        serviceName: "node.mojom.NodeService",
        type: "Utility",
      },
    );

    expect(buildMainExceptionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "The Instrument Workspace Utility process ended: crashed",
      }),
      expect.objectContaining({
        data: {
          exitCode: 11,
          name: "Instrument Workspace",
          reason: "crashed",
          type: "Utility",
        },
      }),
    );
  });

  it("falls back to the service name when a child process has no display name", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    emit(
      "child-process-gone",
      {},
      {
        exitCode: 9,
        reason: "killed",
        serviceName: "network.mojom.NetworkService",
        type: "Utility",
      },
    );

    expect(log.error).toHaveBeenCalledWith(
      "child-process-gone type=Utility name=network.mojom.NetworkService reason=killed exitCode=9",
    );
  });

  it.each([
    ["render-process-gone", createFakeWebContents("window")],
    ["child-process-gone", undefined],
  ])(
    "stays quiet about the clean exits %s reports, which every teardown produces",
    (event, webContents) => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);

      const details = { exitCode: 0, reason: "clean-exit", type: "Utility" };
      if (webContents) {
        emit(event, {}, webContents, details);
      } else {
        emit(event, {}, details);
      }

      expect(log.error).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "render-process-gone",
      createFakeWebContents("window"),
      "render-process-gone type=window id=7 reason=killed exitCode=15",
    ],
    [
      "child-process-gone",
      undefined,
      "child-process-gone type=GPU name=GPU reason=killed exitCode=15",
    ],
  ])(
    "keeps the SIGTERM a quit sends %s out of the errors",
    (event, webContents, line) => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);

      const details = {
        exitCode: 15,
        name: "GPU",
        reason: "killed",
        type: "GPU",
      };
      if (webContents) {
        emit(event, {}, webContents, details);
      } else {
        emit(event, {}, details);
      }

      expect(log.error).not.toHaveBeenCalled();
      expect(log.info).toHaveBeenCalledWith(line);
    },
  );

  describe("drawing on the GPU", () => {
    const GPU = { gpu_compositing: "enabled", rasterization: "enabled" };
    const SOFTWARE = {
      gpu_compositing: "disabled_software",
      rasterization: "disabled_software",
    };
    const NO_CRASH_LIMIT = "disable-gpu-process-crash-limit";
    const report = (emit: (event: string) => void, features: typeof GPU) => {
      gpuFeatures = features;
      emit("gpu-info-update");
    };
    const recorded = (type: string) =>
      recordExceptionEvent.mock.calls
        .map(([event]) => event as ExceptionEvent)
        .filter((event) => event.exceptions.at(-1)?.type === type);
    // The code of a GPU process that ends itself when it stops responding.
    const HUNG = process.platform === "win32" ? 2 : 2 << 8;
    const LOST = process.platform === "win32" ? 34 : 34 << 8;
    const endGpu = (
      emit: (event: string, ...args: unknown[]) => void,
      exitCode: number,
      reason = "abnormal-exit",
    ) => {
      emit(
        "child-process-gone",
        {},
        { exitCode, name: "GPU", reason, type: "GPU" },
      );
    };

    it("records falling back to software once, with the GPU processes that ended", async () => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);
      report(emit, GPU);
      endGpu(emit, LOST);
      endGpu(emit, HUNG);
      expect(recorded("GpuFallback")).toHaveLength(0);

      report(emit, SOFTWARE);
      report(emit, SOFTWARE);

      const [event, ...more] = recorded("GpuFallback");
      expect(more).toHaveLength(0);
      expect(event?.data).toMatchObject({
        ends: [{ cause: "lost the GPU" }, { cause: "stopped responding" }],
        features: SOFTWARE,
      });
      expect(describeGpuDrawing()).toMatch(
        /^in software since \S+, after falling back from the GPU; last GPU process ended \S+ \(stopped responding\)$/,
      );
      await vi.waitFor(() => {
        expect(recordSlowdown.mock.calls).toEqual([[event]]);
      });
    });

    it("records the fallback when enough other faults were recorded to reach the limit", () => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);
      report(emit, GPU);
      for (let index = 0; index < 100; index += 1) {
        emit(
          "child-process-gone",
          {},
          {
            exitCode: 11,
            name: `Helper ${"x".repeat(index)}`,
            reason: "crashed",
            type: "Utility",
          },
        );
      }
      expect(recorded("ChildProcessGone").length).toBeLessThan(100);

      report(emit, SOFTWARE);

      expect(recorded("GpuFallback")).toHaveLength(1);
    });

    it("records no fallback for a run in software from its start", () => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);
      report(emit, SOFTWARE);
      endGpu(emit, 11, "crashed");
      report(emit, SOFTWARE);

      expect(recorded("GpuFallback")).toHaveLength(0);
      expect(describeGpuDrawing()).toMatch(
        /^in software since the app started/,
      );
    });

    it("lets four GPU processes that hung or lost the GPU end close together before the next falls back", () => {
      vi.useFakeTimers();
      try {
        const { app, emit, switches } = createFakeApp();
        registerCrashDiagnostics(app);
        report(emit, GPU);
        const lifted = [LOST, HUNG, HUNG, LOST].map((code) => {
          endGpu(emit, code);
          vi.advanceTimersByTime(60_000);
          return switches.has(NO_CRASH_LIMIT);
        });
        expect(lifted).toEqual([true, true, true, false]);

        // Those are long past, so they no longer count.
        vi.advanceTimersByTime(10 * 60_000);
        endGpu(emit, HUNG);
        expect(switches).toContain(NO_CRASH_LIMIT);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps Chromium's crash limit for a GPU process that crashed, with others that hung", () => {
      const { app, emit, switches } = createFakeApp();
      registerCrashDiagnostics(app);
      report(emit, GPU);
      endGpu(emit, HUNG);
      expect(switches).toContain(NO_CRASH_LIMIT);
      endGpu(emit, 11, "crashed");
      expect(switches).not.toContain(NO_CRASH_LIMIT);
      endGpu(emit, HUNG);
      expect(switches).not.toContain(NO_CRASH_LIMIT);
    });

    it("lifts Chromium's crash limit while drawing is in software", () => {
      const { app, emit, switches } = createFakeApp();
      registerCrashDiagnostics(app);
      // Rasterizing in software still leaves a GPU to fall back from.
      report(emit, { ...GPU, rasterization: "disabled_software" });
      expect(switches).not.toContain(NO_CRASH_LIMIT);
      report(emit, SOFTWARE);
      expect(switches).toContain(NO_CRASH_LIMIT);
      report(emit, GPU);
      expect(switches).not.toContain(NO_CRASH_LIMIT);
    });

    it.skipIf(process.platform === "win32")(
      "outlasts a Linux logout, which no GPU process can start after, with no fault recorded",
      () => {
        const platform = process.platform;
        Object.defineProperty(process, "platform", { value: "linux" });
        try {
          const { app, emit, switches } = createFakeApp();
          registerCrashDiagnostics(app);
          report(emit, GPU);
          endGpu(emit, 1002, "launch-failed");

          expect(switches).toContain(NO_CRASH_LIMIT);
          expect(recorded("ChildProcessGone")).toHaveLength(0);
        } finally {
          Object.defineProperty(process, "platform", { value: platform });
        }
      },
    );

    it("keeps a GPU process that hung apart from one that lost the GPU", () => {
      const { app, emit } = createFakeApp();
      registerCrashDiagnostics(app);
      endGpu(emit, HUNG);
      endGpu(emit, LOST);

      const events = recorded("ChildProcessGone");
      expect(events.map((event) => event.exceptions.at(-1)?.value))
        .toMatchInlineSnapshot(`
        [
          "The GPU GPU process ended: stopped responding",
          "The GPU GPU process ended: lost the GPU",
        ]
      `);
      expect(new Set(events.map((event) => event.fingerprint)).size).toBe(2);
    });
  });

  it("handles process-level errors for every install", () => {
    registerCrashDiagnostics(createFakeApp().app);

    expect(addedMonitorListeners()).toHaveLength(1);
    expect(addedUncaughtListeners()).toHaveLength(1);
    expect(addedRejectionListeners()).toHaveLength(1);
  });

  // Electron's own listener shows an error dialog only while it is the sole
  // `uncaughtException` listener, and never exits, so this one is what keeps a
  // main-process throw quiet for the user.
  it("reports an uncaught throw with the app's identity", () => {
    registerCrashDiagnostics(createFakeApp().app);
    const error = new Error("boom");

    // Invoked directly: emitting on the real process would reach the test
    // runner's own handler and fail the run.
    addedUncaughtListeners()[0]?.(error, "uncaughtException");

    expect(buildMainExceptionEvent).toHaveBeenCalledWith(error, {
      handled: false,
      mechanism: "uncaughtException",
    });
    expect(recordExceptionEvent).toHaveBeenCalledOnce();
  });

  it("records the same event the crash record holds", () => {
    registerCrashDiagnostics(createFakeApp().app);
    const error = new Error("boom");

    addedMonitorListeners()[0]?.(error, "uncaughtException");
    addedUncaughtListeners()[0]?.(error, "uncaughtException");

    const record: unknown = JSON.parse(
      fs.readFileSync(crashRecordPath(), "utf8"),
    );
    expect(buildMainExceptionEvent).toHaveBeenCalledOnce();
    expect(recordExceptionEvent).toHaveBeenCalledWith(record);
  });

  // A throw from an `uncaughtException` listener ends the process.
  it("survives a report that throws", () => {
    registerCrashDiagnostics(createFakeApp().app);
    recordExceptionEvent.mockImplementationOnce(() => {
      throw new Error("reporting is down");
    });

    expect(() =>
      addedUncaughtListeners()[0]?.(new Error("boom"), "uncaughtException"),
    ).not.toThrow();
  });

  // A dependency that downloads through Electron's `net` without an error
  // listener turns a dropped connection into an uncaught throw.
  it.each([
    ["uncaughtException", "net::ERR_NAME_NOT_RESOLVED"],
    ["uncaughtException", "net::ERR_NETWORK_CHANGED"],
    ["uncaughtException", "net::ERR_CONNECTION_RESET"],
    ["unhandledRejection", "net::ERR_INTERNET_DISCONNECTED"],
  ] as const)(
    "logs rather than reports a network drop delivered by %s: %s",
    (origin, message) => {
      registerCrashDiagnostics(createFakeApp().app);
      const error = new Error(message);

      if (origin === "uncaughtException") {
        addedUncaughtListeners()[0]?.(error, origin);
      } else {
        addedRejectionListeners()[0]?.(error, Promise.resolve());
      }

      expect(recordExceptionEvent).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(
        `${origin} from a network failure`,
        error,
      );
    },
  );

  it.each([
    ["a message that only mentions the network stack", "failed: net::ERR_X"],
    ["an unrelated failure", "Cannot read properties of undefined"],
  ])("still reports %s", (_label, message) => {
    registerCrashDiagnostics(createFakeApp().app);
    const error = new Error(message);

    addedUncaughtListeners()[0]?.(error, "uncaughtException");

    expect(buildMainExceptionEvent).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ mechanism: "uncaughtException" }),
    );
  });

  // A failed console write surfaces a tick later as an error of its own, and
  // reporting that one logs again: the loop that once logged over a million
  // errors overnight against a full disk.
  it("leaves out an error its own reporting raised, however late it arrives", async () => {
    registerCrashDiagnostics(createFakeApp().app);
    const [listener] = addedUncaughtListeners();
    let fallout = 0;
    recordExceptionEvent.mockImplementation(() => {
      // Bounded, so the unguarded loop ends the test rather than hanging it.
      if (fallout < 100) {
        fallout += 1;
        setImmediate(() => {
          listener?.(new Error("logging failed"), "uncaughtException");
        });
      }
    });

    listener?.(new Error("boom"), "uncaughtException");
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(recordExceptionEvent).toHaveBeenCalledOnce();
    expect(log.warn).toHaveBeenCalledOnce();

    recordExceptionEvent.mockReset();
    listener?.(new Error("unrelated, later"), "uncaughtException");
    expect(recordExceptionEvent).toHaveBeenCalledOnce();
  });

  it.each([
    ["EIO", true],
    ["EPIPE", true],
    ["ENOSPC", false],
  ])(
    "says once and records nothing for a write that failed with %s",
    (code, stopsConsole) => {
      registerCrashDiagnostics(createFakeApp().app);
      const [monitor] = addedMonitorListeners();
      const [listener] = addedUncaughtListeners();

      for (let index = 0; index < 50; index += 1) {
        const error = Object.assign(new Error(`write ${code}`), {
          code,
          syscall: "write",
        });
        monitor?.(error, "uncaughtException");
        listener?.(error, "uncaughtException");
      }

      expect(buildMainExceptionEvent).not.toHaveBeenCalled();
      expect(recordExceptionEvent).not.toHaveBeenCalled();
      expect(fs.existsSync(crashRecordPath())).toBe(false);
      expect(log.warn).toHaveBeenCalledOnce();
      expect(stopConsoleLogging.mock.calls.length > 0).toBe(stopsConsole);
    },
  );

  it("records one problem a few times a minute and counts the rest", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const writeFileSync = vi.spyOn(fs, "writeFileSync");
    try {
      registerCrashDiagnostics(createFakeApp().app);
      writeFileSync.mockClear();
      const [monitor] = addedMonitorListeners();
      const [listener] = addedUncaughtListeners();
      const throwOnce = () => {
        const error = new Error("boom");
        monitor?.(error, "uncaughtException");
        listener?.(error, "uncaughtException");
      };

      for (let index = 0; index < 50; index += 1) {
        throwOnce();
      }
      expect(recordExceptionEvent).toHaveBeenCalledTimes(5);
      expect(writeFileSync).toHaveBeenCalledTimes(5);

      now.mockReturnValue(1_060_000);
      throwOnce();
      expect(recordExceptionEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({ count: 46 }),
      );
    } finally {
      now.mockRestore();
      writeFileSync.mockRestore();
    }
  });

  it("records a child process that keeps crashing a few times a minute", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);

    for (let index = 0; index < 50; index += 1) {
      emit(
        "child-process-gone",
        {},
        {
          exitCode: 5,
          name: "Network Service",
          reason: "crashed",
          type: "Utility",
        },
      );
    }

    expect(recordExceptionEvent).toHaveBeenCalledTimes(5);
    expect(log.error).toHaveBeenCalledTimes(5);
  });

  it("writes an uncaught throw somewhere a quit cannot lose it", () => {
    registerCrashDiagnostics(createFakeApp().app);
    const error = new Error("boom");

    addedMonitorListeners()[0]?.(error, "uncaughtException");

    // Not through the logger, whose file transport queues and never drains on
    // the way out.
    expect(log.error).not.toHaveBeenCalled();
    expect(
      JSON.parse(fs.readFileSync(crashRecordPath(), "utf8")),
    ).toMatchObject({
      exceptions: [{ type: "Error", value: "boom" }],
      handled: false,
      mechanism: "uncaughtException",
    });
  });

  it("keeps a network drop out of the crash record", () => {
    registerCrashDiagnostics(createFakeApp().app);

    addedMonitorListeners()[0]?.(
      new Error("net::ERR_NETWORK_CHANGED"),
      "uncaughtException",
    );

    expect(fs.existsSync(crashRecordPath())).toBe(false);
  });

  it("folds the previous session's crash into this session's log, once", () => {
    const event = eventFor(new Error("from last time"), {
      handled: false,
      mechanism: "uncaughtException",
    });
    fs.writeFileSync(crashRecordPath(), JSON.stringify(event));

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.error).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Previous session hit an uncaught exception:\n.*\nError: from last time\n/,
      ),
    );
    expect(storeExceptionEvent).toHaveBeenCalledWith(event, { once: true });
    expect(fs.existsSync(crashRecordPath())).toBe(false);

    vi.clearAllMocks();
    registerCrashDiagnostics(createFakeApp().app);
    expect(log.error).not.toHaveBeenCalled();
  });

  // Routine in an app this size, and Node's default is to promote one into an
  // uncaught exception.
  it("reports an unhandled rejection without a crash record", () => {
    registerCrashDiagnostics(createFakeApp().app);
    const error = new Error("nobody awaited this");

    addedRejectionListeners()[0]?.(error, Promise.resolve());

    expect(buildMainExceptionEvent).toHaveBeenCalledWith(error, {
      handled: false,
      mechanism: "unhandledRejection",
    });
    expect(fs.existsSync(crashRecordPath())).toBe(false);
  });

  it("says when the last session never exited, and marks this one", () => {
    fs.writeFileSync(
      sessionMarkerPath(),
      JSON.stringify({
        pid: 999_999_999,
        startedAt: "2026-10-09T12:00:00.000Z",
        version: "2.0.0-beta.40",
      }),
    );

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.warn).toHaveBeenCalledWith(
      "Previous session (2.0.0-beta.40, started 2026-10-09T12:00:00.000Z) did not exit cleanly: it was force-quit, stopped responding, or crashed.",
    );
    expect(
      JSON.parse(fs.readFileSync(sessionMarkerPath(), "utf8")),
    ).toMatchObject({ pid: process.pid, version: "2.0.0" });
  });

  it("says nothing was wrong when the computer restarted since the last session started", () => {
    fs.writeFileSync(
      sessionMarkerPath(),
      JSON.stringify({
        pid: 999_999_999,
        startedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        version: "2.0.0-beta.40",
      }),
    );
    vi.spyOn(os, "uptime").mockReturnValue(3600);

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.warn).not.toHaveBeenCalled();
  });

  it("reads a session the system ended while it quit as no problem", () => {
    registerCrashDiagnostics(createFakeApp().app);
    noteSystemEndingSession("SIGTERM");
    // The process the logout killed, seen from the next start.
    const marker: unknown = JSON.parse(
      fs.readFileSync(sessionMarkerPath(), "utf8"),
    );
    expect(marker).toMatchObject({ endedBy: "SIGTERM", pid: process.pid });
    fs.writeFileSync(
      sessionMarkerPath(),
      JSON.stringify({ ...Object(marker), pid: 999_999_999 }),
    );
    vi.clearAllMocks();

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining(
        "was ended by the system (SIGTERM) while it quit",
      ),
    );
  });

  it("leaves a marker Windows already took away gone", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);
    const once = vi.fn();
    emit("browser-window-created", {}, { once });
    once.mock.calls[0]?.[1]();

    noteSystemEndingSession("session-end");

    expect(fs.existsSync(sessionMarkerPath())).toBe(false);
  });

  it("takes the marker away when Windows ends the session", () => {
    const { app, emit } = createFakeApp();
    registerCrashDiagnostics(app);
    const once = vi.fn();

    emit("browser-window-created", {}, { once });
    expect(fs.existsSync(sessionMarkerPath())).toBe(true);
    expect(once.mock.calls[0]?.[0]).toBe("session-end");
    once.mock.calls[0]?.[1]();

    expect(fs.existsSync(sessionMarkerPath())).toBe(false);
  });

  it.each([
    { opened: false, unclean: false },
    { opened: true, unclean: true },
  ])(
    "leaves a session that never opened the app to the stage log (opened: $opened)",
    async ({ opened, unclean }) => {
      vi.stubEnv("INSTRUMENT_RECOVERY_WINDOW", "1");
      const pid = 2 ** 30;
      const startedAt = new Date().toISOString();
      const at = `${startedAt} ${pid.toString()}@${startedAt} +5ms`;
      fs.writeFileSync(
        path.join(crashDir, "startup-stages.log"),
        `${at} version 2.0.0\n${at} stage open-workspace\n${opened ? `${at} started\n` : ""}`,
      );
      fs.writeFileSync(
        sessionMarkerPath(),
        JSON.stringify({ pid, startedAt, version: "2.0.0" }),
      );

      const { app, ready } = createFakeApp();
      registerCrashDiagnostics(app);
      ready();
      await vi.waitFor(
        () => {
          expect(recordEndedSession).toHaveBeenCalled();
        },
        { interval: 1 },
      );

      expect(recordEndedSession).toHaveBeenCalledWith(
        expect.objectContaining({ unclean }),
      );
    },
  );

  it("counts the bare marker an older build left as an unclean exit", () => {
    fs.writeFileSync(sessionMarkerPath(), "running");

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.warn).toHaveBeenCalledWith(
      "Previous session did not exit cleanly: it was force-quit, stopped responding, or crashed.",
    );
  });

  it("leaves the marker of another instance still running alone", () => {
    const marker = JSON.stringify({
      pid: process.ppid,
      startedAt: "2026-10-10T08:00:00.000Z",
      version: "2.0.0",
    });
    fs.writeFileSync(sessionMarkerPath(), marker);

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.warn).not.toHaveBeenCalled();
    expect(fs.readFileSync(sessionMarkerPath(), "utf8")).toBe(marker);
  });

  it("removes its marker on the way out", () => {
    registerCrashDiagnostics(createFakeApp().app);
    expect(fs.existsSync(sessionMarkerPath())).toBe(true);

    for (const listener of addedExitListeners()) {
      listener(0);
    }

    expect(fs.existsSync(sessionMarkerPath())).toBe(false);
  });

  it("logs each crash dump once", () => {
    const completed = path.join(crashDumpsDir(), "completed");
    fs.mkdirSync(completed, { recursive: true });
    const dumpPath = path.join(completed, "a.dmp");
    fs.writeFileSync(dumpPath, "");
    fs.writeFileSync(path.join(completed, "a.meta"), "");

    registerCrashDiagnostics(createFakeApp().app);

    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining(`its minidump is ${dumpPath}`),
    );

    vi.clearAllMocks();
    registerCrashDiagnostics(createFakeApp().app);
    expect(log.error).not.toHaveBeenCalled();
  });

  describe("a session that ended frozen", () => {
    const FREEZE = {
      cpu: { system: 1, user: 99 },
      frozenMs: 42_000,
      startedAt: Date.parse("2026-11-14T12:00:00.000Z"),
      starvedMs: 0,
    };
    const writeMarkers = (freezePid: number) => {
      fs.writeFileSync(
        sessionMarkerPath(),
        JSON.stringify({
          pid: 999_999_999,
          startedAt: "2026-11-14T11:00:00.000Z",
          version: "2.0.4",
        }),
      );
      fs.writeFileSync(
        freezeMarkerPath(),
        JSON.stringify({ ...FREEZE, pid: freezePid, version: "2.0.4" }),
      );
    };
    const expectEndedWith = async (ready: () => void, freeze: unknown) => {
      ready();
      await vi.waitFor(
        () => {
          expect(recordEndedSession).toHaveBeenCalledWith(
            expect.objectContaining({ freeze }),
          );
        },
        { interval: 1 },
      );
    };

    it("hands the last session's freeze to the problem reports and clears its marker", async () => {
      writeMarkers(999_999_999);

      const { app, ready } = createFakeApp();
      registerCrashDiagnostics(app);

      expect(log.warn).toHaveBeenCalledWith(
        "A session (2.0.4) ended with its main thread frozen for 42 s, CPU 99% user and 1% system.",
      );
      expect(fs.existsSync(freezeMarkerPath())).toBe(false);
      await expectEndedWith(ready, FREEZE);
    });

    it("logs the freeze of a process the session marker does not name, and reports none", async () => {
      writeMarkers(999_999_998);

      const { app, ready } = createFakeApp();
      registerCrashDiagnostics(app);

      expect(log.warn).toHaveBeenCalledWith(
        expect.stringContaining("ended with its main thread frozen"),
      );
      expect(fs.existsSync(freezeMarkerPath())).toBe(false);
      await expectEndedWith(ready, undefined);
    });

    it("leaves the marker of another instance frozen now alone", () => {
      writeMarkers(process.ppid);

      registerCrashDiagnostics(createFakeApp().app);

      expect(fs.existsSync(freezeMarkerPath())).toBe(true);
    });
  });

  it("hands how the last session ended to the problem reports once the keyring has answered", async () => {
    let answer = () => {};
    keyring.answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    fs.writeFileSync(
      sessionMarkerPath(),
      JSON.stringify({
        pid: 999_999_999,
        startedAt: "2026-10-09T12:00:00.000Z",
        version: "2.0.4",
      }),
    );
    const event = eventFor(new Error("boom"));
    fs.writeFileSync(crashRecordPath(), JSON.stringify(event));

    const { app, ready } = createFakeApp();
    registerCrashDiagnostics(app);

    // Until then the stores naming the signed-in accounts read as empty, so
    // the report's redaction would miss them.
    ready();
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    expect(recordEndedSession).not.toHaveBeenCalled();
    answer();
    await vi.waitFor(
      () => {
        expect(recordEndedSession).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    expect(recordEndedSession).toHaveBeenCalledWith(
      expect.objectContaining({
        crashRecord: event,
        dumps: [],
        previousVersion: "2.0.4",
        unclean: true,
      }),
    );
  });

  it("says the last session is recorded only once its problem is among the waiting ones", async () => {
    let record = () => {};
    recordEndedSession.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          record = resolve;
        }),
    );
    const { app, ready } = createFakeApp();
    registerCrashDiagnostics(app);
    const settled = vi.fn();
    void endedSessionRecorded().then(settled);

    ready();
    await vi.waitFor(
      () => {
        expect(recordEndedSession).toHaveBeenCalled();
      },
      { interval: 1 },
    );
    await new Promise(setImmediate);
    expect(settled).not.toHaveBeenCalled();
    record();
    await endedSessionRecorded();
  });
});
