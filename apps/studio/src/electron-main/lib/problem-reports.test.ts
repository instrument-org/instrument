import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  buildExceptionEvent,
  type ExceptionEvent,
} from "@instrument-org/shared/exceptions";

import { type ChatId } from "@instrument-org/workspace/schemas";

import {
  actionsFeedback,
  chatFeedback,
  newestRecordsOnly,
  redactedAction,
} from "./feedback-description";
import { FEEDBACK_LOG_PATH } from "./feedback-report";
import { type EndedSession } from "./problem-reports";

// Loaded fresh for each test, so its store opens in that test's folder.
let reports: typeof import("./problem-reports");

const {
  appAccounts,
  chats,
  electronApp,
  preferences,
  publish,
  signedIn,
  stored,
  systemProxy,
  userData,
  workspaceFolder,
} = vi.hoisted(() => ({
  // The accounts the workspace's apps are signed in as.
  appAccounts: [] as string[],
  // The workspace's chats, the deleted ones apart, and the record folder `chatDir` gives for any of them.
  chats: {
    deleted: [] as string[],
    dir: "",
    ids: [] as string[],
    /** Whether main has no host process at all, as before setup places a workspace. */
    notStarted: false,
    /** Whether the first run of the host process is still starting. */
    starting: false,
    stopped: false,
    /** Whether the host process is up and answers nothing. */
    stuck: false,
  },
  electronApp: { isPackaged: true },
  preferences: { sendErrorReportsAutomatically: false },
  publish: vi.fn(),
  signedIn: {
    later: [] as { email: string; name?: string }[],
    now: [{ email: "sam.rivera@example.com", name: "Sam Rivera" }] as {
      email: string;
      name?: string;
    }[],
    unknownAccount: false,
  },
  stored: { events: [] as ExceptionEvent[] },
  // The proxy the system names for the app's server; none goes direct.
  systemProxy: { uri: undefined as string | undefined },
  userData: { dir: "" },
  workspaceFolder: { dir: "" },
}));

// The worker runs what it is handed here, in the test's own thread.
vi.mock("./feedback-report", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./feedback-report")>();
  const { describeFeedbackSources } = await import("./feedback-description");
  return {
    ...actual,
    describeInWorker: (
      _start: unknown,
      sources: Parameters<typeof describeFeedbackSources>[0],
    ) => describeFeedbackSources(sources),
  };
});

vi.mock("./exception-store", () => ({
  listExceptionEvents: () => stored.events,
}));

/** What every call to the workspace meets while chats are stopped. */
class ChatsStoppedError extends Error {}
// The running workspace, as the host client answers for it; while
// `chats.starting`, no run has started to answer, while `chats.stopped`, no run answers any call, while `chats.notStarted`, asking
// for it throws, and while `chats.stuck`, a call ends only by its signal.
vi.mock("./workspace-host-client", () => ({
  hostClientNow: () => {
    if (chats.starting) {
      throw new ChatsStoppedError();
    }
    return hostClient();
  },
  startedHost: () =>
    chats.starting
      ? new Promise(() => undefined)
      : Promise.resolve({ client: hostClient() }),
  isWorkspaceNotStarted: (error: unknown) => error instanceof ChatsStoppedError,
}));

function hostClient() {
  return {
    internal:
      chats.stopped || chats.notStarted || chats.stuck
        ? silentHost()
        : {
            activity: {
              chatDir: () => {
                if (!chats.dir) {
                  return Promise.reject(new Error("No chat in this test"));
                }
                return Promise.resolve(chats.dir);
              },
              chatIds: () => Promise.resolve(chats.ids),
              chatSessions: () => Promise.resolve([]),
              deletedChats: () => Promise.resolve(chats.deleted),
              readActions: () => Promise.resolve([]),
            },
            appConnections: {
              namedAppAccounts: () => Promise.resolve([...appAccounts]),
            },
            chatInfo: {
              chatModelURI: () => Promise.resolve(undefined),
              chatStartedWithApp: () => Promise.resolve(undefined),
            },
          },
  };
}

/** Every group's every call as no run answers it, or no groups at all while `chats.notStarted`. */
function silentHost(): unknown {
  if (chats.notStarted) {
    throw new ChatsStoppedError();
  }
  const call = (_input: unknown, options?: { signal?: AbortSignal }) =>
    chats.stuck
      ? new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            reject(new Error("The call was given up"));
          });
        })
      : Promise.reject(new ChatsStoppedError());
  return new Proxy({}, { get: () => new Proxy(call, { get: () => call }) });
}

// `now` is who is known without asking, `later` who asking adds.
vi.mock("./get-workspace-folder", () => ({
  getWorkspaceFolder: () => workspaceFolder.dir,
  workspaceMachineDir: () => userData.dir,
}));
vi.mock("@/electron-main/lib/get-signed-in-user", () => ({
  knownSignedInPeople: () => signedIn.now,
  signedInPeople: () =>
    Promise.resolve({
      people: [...signedIn.now, ...signedIn.later],
      unknownAccount: signedIn.unknownAccount,
    }),
}));

vi.mock("electron", () => ({
  // The global `fetch` a test stubs stands in for Chromium's.
  net: { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) },
  app: {
    getLocale: () => "en-US",
    getPath: () => userData.dir,
    getVersion: () => "2.0.5",
    get isPackaged() {
      return electronApp.isPackaged;
    },
  },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: { publish } }));
vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({
    get: (key: keyof typeof preferences) => preferences[key],
  }),
}));
vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => "https://api.example.test",
}));
vi.mock("@/electron-main/lib/system-proxy", () => ({
  lastKnownSystemProxyFor: () => systemProxy.uri,
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  hasToken: () => false,
}));
vi.mock("@/electron-main/platform-api/headers", () => ({
  getPlatformApiHeaders: () => ({}),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
  // No log in tests, as in development.
  getMainLogFilePath: () => path.join(userData.dir, "logs", "main.log"),
}));

// Electron adds this to Node's process, and these tests run in plain Node.
Object.assign(process, { getSystemVersion: () => "26.1" });

const THROW = [
  "2026-10-09T16:12:04.000Z uncaughtException: Error: EPIPE: broken pipe, write",
  "    at afterWriteDispatched (node:internal/stream_base_commons:161:15)",
  "    at send (/Applications/Instrument.app/Contents/Resources/app.asar/out/main/mac-native-Bq3k9xZa.js:1:18234)",
].join("\n");

const APP = "/Applications/Instrument.app/Contents/Resources/app.asar";

/** The event an uncaught throw leaves in the crash record. */
const crashEvent = (stack = THROW, message = "EPIPE: broken pipe, write") =>
  buildExceptionEvent(
    Object.assign(new Error(message), {
      stack: stack.replace(/^\S+ uncaughtException: /, ""),
    }),
    {
      breadcrumbs: [],
      context: { handled: false, mechanism: "uncaughtException" },
      contexts: {
        app: {
          channel: "latest",
          flavor: "release",
          packaged: true,
          version: "2.0.4",
        },
        culture: { locale: "en-US", timeZone: "UTC" },
        os: { arch: "arm64", platform: "darwin", version: "26.1" },
        process: { rssMb: 400, uptimeMs: 1000 },
        runtime: { chrome: "1", electron: "1", node: "1" },
      },
      defaultArea: "studio",
      paths: { appRoot: APP },
    },
  );

const SESSION_PID = 12_180;

/** The main process's dump, as Crashpad on Windows writes one. */
const MAIN_DUMP = {
  at: 1_000,
  exceptionCode: "0xc0000005",
  module: "Instrument.exe",
  pid: SESSION_PID,
  processType: "browser",
};

const ended = (overrides: Partial<EndedSession>) =>
  reports.recordEndedSession({
    crashRecord: undefined,
    dumps: [],
    endedAt: 1_000,
    freeze: undefined,
    previousPid: SESSION_PID,
    previousVersion: "2.0.4",
    unclean: true,
    ...overrides,
  });

describe("problem reports", () => {
  beforeEach(async () => {
    userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), "problem-reports-"));
    vi.resetModules();
    reports = await import("./problem-reports");
    electronApp.isPackaged = true;
    return () => {
      appAccounts.length = 0;
      chats.starting = false;
      chats.stopped = false;
      signedIn.later = [];
      signedIn.unknownAccount = false;
      preferences.sendErrorReportsAutomatically = false;
      systemProxy.uri = undefined;
      vi.unstubAllGlobals();
      fs.rmSync(userData.dir, { force: true, recursive: true });
    };
  });

  it("leaves a session that exited normally out of Help, whatever it survived", async () => {
    await ended({
      crashRecord: crashEvent(),
      dumps: [MAIN_DUMP, MAIN_DUMP],
      unclean: false,
    });

    expect(reports.listPendingProblems()).toEqual([]);
  });

  it("calls a session that never exited with a throw on record a crash, titled by the throw", async () => {
    await ended({ crashRecord: crashEvent() });

    const [problem] = reports.listPendingProblems();
    expect(problem).toMatchObject({
      count: 1,
      kind: "crash",
      title: "Error: EPIPE: broken pipe, write",
    });
    expect(problem?.details).toContain("appVersion: 2.0.4");
    expect(problem?.details).toContain(
      "ended: crashed after an uncaught error",
    );
  });

  it.each([
    { expected: "proxy: direct", uri: undefined },
    {
      expected: "proxy: http://proxy.corp.example:8080",
      uri: "http://jo:secret@proxy.corp.example:8080",
    },
  ])(
    "names how the app reaches its server: $expected",
    async ({ expected, uri }) => {
      systemProxy.uri = uri;
      await ended({ crashRecord: crashEvent() });

      const [problem] = reports.listPendingProblems();
      expect(problem?.details).toContain(expected);
      expect(problem?.details).not.toContain("secret");
    },
  );

  it("records how the last session ended while the host is still starting, other chats' ids taken out", async () => {
    chats.starting = true;

    await ended({
      crashRecord: crashEvent(
        THROW,
        "Could not read 2026-10-21-plan-the-garden",
      ),
    });

    const [problem] = reports.listPendingProblems();
    expect(problem?.title).toBe("Error: Could not read [other chat]");
    expect(problem?.details).not.toContain("plan-the-garden");
  });

  it("calls a session that never exited with only a crash dump a crash, named by its dump", async () => {
    await ended({ dumps: [MAIN_DUMP] });

    const [problem] = reports.listPendingProblems();
    expect(problem).toMatchObject({
      kind: "crash",
      title: "Instrument quit unexpectedly",
    });
    expect(problem?.details).toContain(
      "ended: crashed (main process, 0xc0000005 in Instrument.exe; 1 crash dump kept on",
    );
  });

  it("keeps native crashes apart by the process, exception and module in their dumps", async () => {
    const gpu = {
      at: 2_000,
      exceptionCode: "0x80000003",
      module: "nvwgf2umx.dll",
      pid: 51,
      processType: "gpu-process",
    };
    await ended({ dumps: [MAIN_DUMP] });
    await ended({ dumps: [gpu] });
    await ended({ dumps: [{ at: 3_000 }] });

    const fingerprints = reports
      .listPendingProblems()
      .map((p) => p.fingerprint);
    expect(new Set(fingerprints).size).toBe(3);
    // A dump that told nothing groups where every native crash did before.
    expect(fingerprints).toContain(reports.fingerprintOf("native", "crash"));
  });

  it("leaves a later launch's startup crash out of the session it came after", async () => {
    await ended({
      dumps: [
        {
          ...MAIN_DUMP,
          at: Date.parse("2026-12-19T00:27:33.675Z"),
          pid: 7284,
          startupStage: "take-lock",
        },
      ],
    });

    const [problem] = reports.listPendingProblems();
    expect(problem).toMatchObject({
      kind: "hang",
      title: "Instrument didn't close properly",
    });
    expect(problem?.details).toContain(
      "laterLaunchCrashed: 2026-12-19T00:27:33.675Z (main process, 0xc0000005 in Instrument.exe, while at take-lock)",
    );
  });

  it("calls a session that never exited with nothing on record a hang", async () => {
    await ended({});

    expect(reports.listPendingProblems()[0]).toMatchObject({
      kind: "hang",
      title: "Instrument didn't close properly",
    });
  });

  it("puts a window that crashed in Help once a launch for each kind of crash", async () => {
    const windowEvent = (module: string) => ({
      ...crashEvent(),
      fingerprint: `window-${module}`,
    });
    const crash = (module: string) =>
      reports.recordWindowCrash({
        dump: {
          at: 1_000,
          exceptionCode: "0x80000003",
          module,
          // Never this process, whose crash is named the main process's.
          pid: process.pid + 1,
          processType: "renderer",
        },
        event: windowEvent(module),
        reason: "crashed",
      });

    await crash("Electron Framework");
    await crash("Electron Framework");
    await crash("libGLESv2.dylib");

    const pending = reports.listPendingProblems();
    expect(
      pending.map(({ count, fingerprint }) => ({ count, fingerprint })),
    ).toEqual([
      { count: 1, fingerprint: "crash:window-Electron Framework" },
      { count: 1, fingerprint: "crash:window-libGLESv2.dylib" },
    ]);
    expect(pending[0]).toMatchObject({
      kind: "crash",
      title:
        "A window crashed (crashed, renderer process, 0x80000003 in Electron Framework)",
      version: "2.0.5",
      windowOnly: true,
    });
    expect(pending[0]?.details).toContain(
      "windowCrashed: crashed, renderer process, 0x80000003 in Electron Framework",
    );
    expect(pending[0]?.events?.[0]?.fingerprint).toBe(
      "window-Electron Framework",
    );
  });

  it("puts a workspace host process that crashed in Help once a launch for each cause, with its last lines", async () => {
    const crash = (reason: string) =>
      reports.recordHostCrash({
        exitCode: null,
        lines: [
          "<--- Last few GCs --->",
          "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory",
        ],
        reason,
        run: 2,
      });

    await crash("oom");
    await crash("oom");
    await crash("unresponsive");

    const pending = reports.listPendingProblems();
    expect(
      pending.map(({ count, fingerprint, title }) => ({
        count,
        fingerprint,
        title,
      })),
    ).toEqual([
      {
        count: 1,
        fingerprint: "crash:workspace-host:oom",
        title: "Instrument ran into a problem (oom)",
      },
      {
        count: 1,
        fingerprint: "crash:workspace-host:unresponsive",
        title: "Instrument stopped responding",
      },
    ]);
    expect(pending[0]).toMatchObject({ hostOnly: true, kind: "crash" });
    expect(pending[0]?.details).toContain("workspaceProcessEnded: oom, run 2");
    expect(pending[0]?.details).toContain(
      "Last workspace process lines:\n<--- Last few GCs --->\nFATAL ERROR: Reached heap limit",
    );
  });

  it("holds back the report of a run that is still slow until the app has restarted", async () => {
    const listeners = new Map<string, () => void>();
    let compositing = "enabled";
    const fakeApp = {
      commandLine: { appendSwitch: vi.fn(), removeSwitch: vi.fn() },
      getGPUFeatureStatus: () => ({ gpu_compositing: compositing }),
      on: (event: string, listener: () => void) =>
        listeners.set(event, listener),
    };
    const { watchGpuDrawing } = await import("./gpu-drawing");
    // The few members it reads of an app far too large to implement.
    const watch = () => {
      watchGpuDrawing(fakeApp as unknown as Electron.App, vi.fn());
    };
    watch();
    listeners.get("gpu-info-update")?.();
    compositing = "disabled_software";
    listeners.get("gpu-info-update")?.();

    await reports.recordSlowdown({ ...crashEvent(), fingerprint: "slow" });

    expect(publish).toHaveBeenCalledWith("notices.updated", null);
    expect(await reports.pendingProblemsAsShown()).toEqual([]);
    // A new run, which has not fallen back.
    watch();
    expect(await reports.pendingProblemsAsShown()).toMatchObject([
      {
        details: expect.stringContaining("drawing: in software since"),
        fingerprint: "crash:slow",
        slowOnly: true,
      },
    ]);
  });

  it("keeps a launch that stopped while starting with its own steps as the details", () => {
    reports.recordFailedStart({
      id: "41@2026-12-16T09:00:00.000Z",
      lines: [
        { at: "2026-12-16T09:00:00.100Z", text: "stage open-workspace" },
        { at: "2026-12-16T09:00:01.000Z", text: "failed: database is locked" },
      ],
      pid: 41,
      startedAt: "2026-12-16T09:00:00.000Z",
      version: "2.0.4",
    });

    const [problem] = reports.listPendingProblems();
    expect(problem).toMatchObject({
      lastAt: Date.parse("2026-12-16T09:00:01.000Z"),
      version: "2.0.4",
      whileStarting: true,
    });
    expect(problem?.details).toContain("failed: database is locked");
  });

  it("calls a session that never exited while frozen one that stopped responding, apart from other hangs", async () => {
    const freeze = {
      cpu: { system: 1, user: 99 },
      frozenMs: 42_000,
      startedAt: Date.parse("2026-11-14T12:00:00.000Z"),
      starvedMs: 0,
    };
    await ended({ crashRecord: crashEvent(), dumps: [MAIN_DUMP], freeze });
    await ended({});

    const [frozen, hang] = reports.listPendingProblems();
    expect(frozen).toMatchObject({
      fingerprint: reports.fingerprintOf("main-thread-freeze", "hang"),
      kind: "hang",
      title: "Instrument stopped responding",
    });
    expect(hang?.fingerprint).not.toBe(frozen?.fingerprint);
    expect(frozen?.details).toContain(
      "ended: stopped responding, its main thread frozen for 42 s, CPU 99% user and 1% system\nfrozenSince: 2026-11-14T12:00:00.000Z",
    );
    // The throw it survived before freezing is not what the report is about.
    expect(frozen?.details).not.toContain("The error:");
  });

  it("records a freeze in development too, where its marker says the session really froze", async () => {
    electronApp.isPackaged = false;
    await ended({
      freeze: {
        cpu: { system: 0, user: 0 },
        frozenMs: 12_000,
        startedAt: 0,
        starvedMs: 0,
      },
    });

    expect(reports.listPendingProblems()).toMatchObject([
      { title: "Instrument stopped responding" },
    ]);
  });

  it("leaves a hang out of Help in development, where stopping the dev server ends every session", async () => {
    electronApp.isPackaged = false;
    await ended({});
    await ended({ dumps: [MAIN_DUMP] });

    expect(reports.listPendingProblems()).toMatchObject([{ kind: "crash" }]);
  });

  it("counts the same crash again instead of listing it twice", async () => {
    await ended({ crashRecord: crashEvent(), endedAt: 1_000 });
    await ended({
      crashRecord: crashEvent(
        THROW.replace("1:18234", "1:18990").replace("Bq3k9xZa", "Lm22pQrT"),
      ),
      endedAt: 2_000,
    });

    expect(reports.listPendingProblems()).toMatchObject([
      { count: 2, firstAt: 1_000, lastAt: 2_000 },
    ]);
  });

  it("takes a problem off the list once it's sent or dismissed", async () => {
    await ended({});
    const [problem] = reports.listPendingProblems();

    reports.clearPendingProblem(problem?.fingerprint ?? "");

    expect(reports.listPendingProblems()).toEqual([]);
    expect(publish).toHaveBeenCalledWith("problems.updated", null);
  });

  it("carries the crash's event first, then the other recent problems", async () => {
    const other = crashEvent(
      "x: y\n    at render (/Applications/Instrument.app/Contents/Resources/app.asar/out/main/index.js:1:1)",
      "Cannot render",
    );
    stored.events = [other];
    const crash = crashEvent();

    await ended({ crashRecord: crash });

    const [problem] = reports.listPendingProblems();
    expect(problem?.fingerprint).toBe(`crash:${crash.fingerprint}`);
    expect(problem?.events?.map((event) => event.id)).toEqual([
      crash.id,
      other.id,
    ]);
    expect(problem?.details).toContain(
      "The error:\n[studio, uncaughtException, unhandled",
    );
    expect(problem?.details).toContain("Another recent error:");
    expect(problem?.details).toContain("Error: Cannot render");
    stored.events = [];
  });

  it("leaves out the oldest events until the report fits", async () => {
    const huge = (index: number) => ({
      ...crashEvent(THROW, `big ${index}`),
      data: { blob: "x".repeat(400_000) },
      fingerprint: `fp${index}`,
      lastAt: index,
    });
    stored.events = [1, 2, 3, 4, 5, 6].map(huge);

    const { details, events } = await reports.describeProblem({
      surface: "help-menu",
    });

    // Each is in the details and in the events, so two of the six fit.
    expect(events.map((event) => event.lastAt)).toEqual([6, 5]);
    expect(Buffer.byteLength(JSON.stringify({ details, events }))).toBeLessThan(
      2_000_000,
    );
    stored.events = [];
  });

  it("says where this launch draws, in feedback and in every report but one on an ended launch", async () => {
    const listeners = new Map<string, () => void>();
    const fakeApp = {
      getGPUFeatureStatus: () => ({ gpu_compositing: "enabled" }),
      on: (event: string, listener: () => void) =>
        listeners.set(event, listener),
    };
    const { watchGpuDrawing } = await import("./gpu-drawing");
    // The few members it reads of an app far too large to implement.
    watchGpuDrawing(fakeApp as unknown as Electron.App, vi.fn());
    listeners.get("gpu-info-update")?.();

    const line = "drawing: on the GPU";
    expect(
      (await reports.describeProblem({ surface: "help-menu" })).details,
    ).toContain(line);
    expect(
      (await reports.describeProblem({ ended: "crashed", surface: "crash" }))
        .details,
    ).not.toContain(line);
    const { diagnostics } = await reports.describeFeedback(undefined);
    expect(
      diagnostics.files.find((each) => each.path === "diagnostics/about.json")
        ?.content,
    ).toContain('"drawing": "on the GPU"');
  });

  it.each(["stopped", "notStarted"] as const)(
    "describes feedback while chats are %s, leaving out what only a run of the workspace reads",
    async (state) => {
      chats[state] = true;
      try {
        const { diagnostics } = await reports.describeFeedback(
          "2026-11-17-names-zbe0" as ChatId,
        );
        expect(
          diagnostics.files.some(
            (each) => each.path === "diagnostics/about.json",
          ),
        ).toBe(true);
      } finally {
        chats[state] = false;
      }
    },
  );

  it("writes the home folder as ~ in what it sends", async () => {
    const event = crashEvent(
      THROW,
      `ENOENT: open '${os.homedir()}/Documents/notes.md'`,
    );
    const { details } = await reports.describeProblem({
      lead: event,
      surface: "route-error",
    });

    expect(details).toContain("ENOENT: open '~/Documents/notes.md'");
    expect(details).not.toContain(os.homedir());
  });

  it("takes the person and any secret out of the details and the events", async () => {
    const token = `ghp_${"aB3dE5gH7j".repeat(3)}aB3dE5`;
    const event = crashEvent(
      THROW,
      `Sync for Sam Rivera <sam.rivera@example.com> failed with ${token}`,
    );
    const { details, events } = await reports.describeProblem({
      lead: event,
      surface: "route-error",
    });

    const expected =
      "Sync for [name] <[email]> failed with [secret: GitHub token]";
    expect(details).toContain(expected);
    expect(events[0]?.exceptions.at(-1)?.value).toBe(expected);
  });

  it("takes an account learned after launch out of a waiting problem, in what Help shows", async () => {
    const message = "Sync for Robin Okafor <robin@example.org> failed";
    await ended({ crashRecord: crashEvent(THROW, message) });
    // Recorded before the account was known, so it is still there on disk.
    expect(reports.listPendingProblems()[0]?.details).toContain(
      "robin@example.org",
    );

    signedIn.later = [{ email: "robin@example.org", name: "Robin Okafor" }];
    const [shown] = await reports.pendingProblemsAsShown();

    const expected = "Sync for [name] <[email]> failed";
    expect(shown?.details).toContain(expected);
    expect(shown?.details).not.toContain("robin");
    expect(shown?.title).toBe(`Error: ${expected}`);
    expect(shown?.events?.[0]?.exceptions.at(-1)?.value).toBe(expected);
  });

  it("takes the accounts the apps are signed in as out of an error report", async () => {
    appAccounts.push("ops@acme.example", "robin-handle");
    const message = "Post as robin-handle for ops@acme.example failed";
    await ended({ crashRecord: crashEvent(THROW, message) });

    const expected = "Post as [account] for [email] failed";
    const [shown] = await reports.pendingProblemsAsShown();
    expect(shown?.details).toContain(expected);
    expect(shown?.title).toBe(`Error: ${expected}`);
    expect(shown?.events?.[0]?.exceptions.at(-1)?.value).toBe(expected);
    expect(await reports.reportTitleAsSent(message)).toBe(expected);
    const { accounts, people } = await reports.reportAccounts();
    const { details } = await reports.describeProblem({
      accounts,
      lead: crashEvent(THROW, message),
      people,
      surface: "route-error",
    });
    expect(details).toContain(expected);
  });

  /** Two apps signed in to on this computer, as the host's file has them. */
  const signInApps = () => {
    fs.mkdirSync(path.join(userData.dir, "keys"));
    fs.writeFileSync(
      path.join(userData.dir, "keys", "app-connections.json"),
      JSON.stringify({
        connections: {
          slack: { account: "robin-handle", status: "connected" },
          gmail: { account: "ops@acme.example", status: "connected" },
        },
      }),
    );
  };

  it("takes the apps' accounts out of an error report before any run of the host has started", async () => {
    signInApps();
    chats.notStarted = true;
    onTestFinished(() => {
      chats.notStarted = false;
    });

    expect(
      await reports.reportTitleAsSent(
        "Post as robin-handle for ops@acme.example failed",
      ),
    ).toBe("Post as [account] for [email] failed");
  });

  it.each([
    {
      name: "this computer's sign-ins",
      before: () => {
        signInApps();
        return Promise.resolve();
      },
    },
    {
      name: "the accounts the host last named",
      before: async () => {
        await reports.reportAccounts();
      },
    },
  ])(
    "takes the apps' accounts out of an error report while chats are stopped, from $name",
    async ({ before }) => {
      appAccounts.push("ops@acme.example", "robin-handle");
      await before();
      chats.stopped = true;
      const message = "Post as robin-handle for ops@acme.example failed";

      expect(await reports.reportTitleAsSent(message)).toBe(
        "Post as [account] for [email] failed",
      );
    },
  );

  it("sends a waiting problem automatically as Help would show it", async () => {
    const send = vi.fn((_url: URL, _init: RequestInit) =>
      Promise.resolve(Response.json({ id: "r1" })),
    );
    vi.stubGlobal("fetch", send);
    preferences.sendErrorReportsAutomatically = true;
    await ended({
      crashRecord: crashEvent(THROW, "Sync for robin@example.org failed"),
    });
    signedIn.later = [{ email: "robin@example.org" }];

    await reports.sendPendingAutomatically();

    const body = send.mock.calls[0]?.[1].body;
    expect(typeof body).toBe("string");
    expect(body).toContain("Sync for [email] failed");
    expect(body).not.toContain("robin@example.org");
    expect(reports.listPendingProblems()).toEqual([]);
  });

  it("files a problem from an earlier session under the build it happened in", async () => {
    const send = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(Response.json({ id: "r1" })),
    );
    vi.stubGlobal("fetch", send);
    preferences.sendErrorReportsAutomatically = true;
    await ended({ crashRecord: crashEvent(), previousVersion: "2.0.4" });

    await reports.sendPendingAutomatically();

    expect(send.mock.calls[0]?.[1].headers).toMatchObject({
      "x-client-version": "2.0.4",
    });
  });

  it("says a report couldn't reach us when Chromium's request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("net::ERR_INTERNET_DISCONNECTED"))),
    );
    await expect(
      reports.sendReport({
        automatic: false,
        kind: "feedback",
        note: "The list jumps.",
        surface: "rail",
        title: "The list jumps.",
      }),
    ).rejects.toThrow("Check your connection and try again.");
  });

  // What Help says of an error can name a chat, which a report never does.
  it("never sends what Help says of an error", async () => {
    const send = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(Response.json({ id: "r1" })),
    );
    vi.stubGlobal("fetch", send);
    const problem = {
      details: "details",
      fingerprint: "error:f1",
      kind: "error" as const,
      lastAt: 5,
      shown: { body: "Check the reply in “Trip to Oslo”.", title: "Missed" },
      title: "History left out",
    };

    expect(await reports.sendAutomatically(problem)).toBe(false);
    expect(send).not.toHaveBeenCalled();

    preferences.sendErrorReportsAutomatically = true;
    expect(await reports.sendAutomatically(problem)).toBe(true);
    const body = send.mock.calls[0]?.[1].body;
    expect(body).toContain("History left out");
    expect(body).not.toContain("Oslo");
  });

  it("keeps a sent problem that still helps the person, and sends it once", async () => {
    const send = vi.fn(() => Promise.resolve(Response.json({ id: "r1" })));
    vi.stubGlobal("fetch", send);
    const problem = {
      details: "details",
      kind: "error" as const,
      lastAt: 5,
      title: "It broke",
    };
    reports.addPendingProblem({
      ...problem,
      fingerprint: "error:helps",
      shown: {
        body: "Chats may be missing.",
        evenIfSent: true,
        title: "Chats aren’t syncing",
        until: "chats-sync",
      },
    });
    reports.addPendingProblem({
      ...problem,
      fingerprint: "error:does-not",
      shown: { body: "Some may be missing.", title: "Part of a chat" },
    });
    preferences.sendErrorReportsAutomatically = true;

    await reports.sendPendingAutomatically();
    await reports.sendPendingAutomatically();

    expect(send).toHaveBeenCalledTimes(2);
    expect(reports.listPendingProblems()).toMatchObject([
      { fingerprint: "error:helps", sent: true },
    ]);

    reports.clearProblemsUntil("chats-sync");
    expect(reports.listPendingProblems()).toEqual([]);
  });

  it("holds a problem back from sending automatically while the account is unknown", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    preferences.sendErrorReportsAutomatically = true;
    signedIn.unknownAccount = true;
    await ended({ crashRecord: crashEvent() });

    await reports.sendPendingAutomatically();

    expect(send).not.toHaveBeenCalled();
    expect(reports.listPendingProblems()).toHaveLength(1);
  });
});

const OWN = "ses_01JB2W0000000000000000000A";
const TASK = "ses_01JB2W0000000000000000000B";

describe("feedback", () => {
  beforeEach(async () => {
    vi.resetModules();
    reports = await import("./problem-reports");
  });

  const file = (name: string, content = `${name}\n`) => ({ content, name });

  // The trail before an error is every log line and call, which read as a
  // log of everything the person did under "Recent errors".
  it("keeps only the warnings and failures in a recent error's trail", () => {
    const crumb = (level: string, message: string) => ({
      category: "rpc",
      level,
      message,
      timestamp: 1,
    });
    const event = {
      ...crashEvent(),
      breadcrumbs: [
        crumb("info", "chats.list ok"),
        crumb("warn", "slow read"),
        crumb("error", "chats.get failed: gone"),
      ],
    };
    expect(
      reports
        .withProblemBreadcrumbs(event)
        .breadcrumbs.map((each) => each.message),
    ).toEqual(["slow read", "chats.get failed: gone"]);
  });

  it("leaves the chat's id, and a deleted chat's, out of the diagnostics sent without the chat", async () => {
    // The id's brand, since the module that parses one is mocked here.
    const chatId = "2026-11-17-give-me-five-names-for-zbe0" as ChatId;
    chats.dir = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-chat-"));
    chats.ids = [chatId];
    // Undated, so nothing but the list says it is a chat's.
    const deletedId = "allotment-shed-2";
    chats.deleted = [deletedId];
    stored.events = [
      crashEvent(THROW, `Couldn’t open ${chatId} after ${deletedId}`),
    ];
    try {
      const described = await reports.describeFeedback(chatId);
      const about = (item: typeof described.diagnostics | undefined) =>
        item?.files.find((each) => each.path === "diagnostics/about.json")
          ?.content;
      const withoutChat = described.diagnosticsWithoutChat;
      expect(about(described.diagnostics)).toContain(chatId);
      expect(JSON.stringify(described.diagnostics.events)).toContain(chatId);
      expect(about(withoutChat)).toContain("startedWith");
      expect(JSON.stringify(withoutChat)).not.toContain(chatId);
      expect(JSON.stringify(withoutChat)).not.toContain(deletedId);
      expect(JSON.stringify(withoutChat?.events)).toContain("[other chat]");
    } finally {
      fs.rmSync(chats.dir, { force: true, recursive: true });
      chats.deleted = [];
      chats.dir = "";
      chats.ids = [];
      stored.events = [];
    }
  });

  describe("of a workspace with a memory the errors repeat", () => {
    const text = "Water the tomatoes before the heat comes";

    beforeEach(() => {
      workspaceFolder.dir = fs.mkdtempSync(
        path.join(os.tmpdir(), "feedback-workspace-"),
      );
      const own = path.join(workspaceFolder.dir, ".instrument");
      fs.mkdirSync(own);
      fs.writeFileSync(path.join(own, "workspace.json"), "{}");
      const memories = path.join(workspaceFolder.dir, "Memory");
      fs.mkdirSync(memories);
      fs.writeFileSync(path.join(memories, "garden-watering.md"), `${text}\n`);
      stored.events = [crashEvent(THROW, `Couldn’t save ${text}`)];
      return () => {
        chats.stopped = false;
        chats.stuck = false;
        stored.events = [];
        fs.rmSync(workspaceFolder.dir, { force: true, recursive: true });
        workspaceFolder.dir = "";
        vi.restoreAllMocks();
      };
    });

    it("leaves it out of the diagnostics while chats are stopped", async () => {
      chats.stopped = true;
      const { diagnostics } = await reports.describeFeedback(undefined);
      expect(JSON.stringify(diagnostics.events)).not.toContain(text);
      expect(JSON.stringify(diagnostics.events)).toContain("[memory-1 text]");
    });

    it("leaves it out of an error report, and out of its title", async () => {
      const lead = stored.events[0];
      const { details, events } = await reports.describeProblem({
        lead,
        surface: "error",
      });
      const sent = [
        details,
        JSON.stringify(events),
        await reports.reportTitleAsSent(`Couldn’t save ${text}`),
      ];
      for (const part of sent) {
        expect(part).not.toContain(text);
        expect(part).toContain("[memory-1 text]");
      }
    });

    it("describes it without the chat where the workspace is up and never answers", async () => {
      chats.stuck = true;
      vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
        const controller = new AbortController();
        setImmediate(() => {
          controller.abort();
        });
        return controller.signal;
      });
      const described = await reports.describeFeedback(
        "2026-11-17-give-me-five-names-for-zbe0" as ChatId,
      );
      expect(described.chat).toBe(undefined);
      expect(JSON.stringify(described.diagnostics.events)).toContain(
        "[memory-1 text]",
      );
    });
  });

  it("offers a chat as one item, its sessions in order and its settings last", () => {
    const step = JSON.stringify({
      part: {
        input: { command: "cat notes.md" },
        output: { exitCode: 0, output: "what the file says" },
        type: "tool-bash",
      },
      seq: 1,
      t: "part",
    });
    const chat = chatFeedback({
      files: [
        file(
          "state.dev_AAAAAAAA.json",
          JSON.stringify({
            closedTabs: [
              { title: "Inbox (3)", url: "https://mail.google.com/mail/u/0" },
            ],
          }),
        ),
        file(`${TASK}.dev_AAAAAAAA.jsonl`, `${step}\n`),
        file(`${OWN}.dev_AAAAAAAA.jsonl`),
        file(`${OWN}.dev_BBBBBBBB.jsonl`),
        file("settings.dev_AAAAAAAA.jsonl"),
        file("handoff-notes.md"),
        // A sync engine's copy, and what is not a record, stay home.
        file(`${OWN}.dev_AAAAAAAA 2.jsonl`),
        file("CHAT.md"),
        file("chat.db"),
      ],
      sessions: [
        { id: OWN, title: "Help desk pricing" },
        { id: TASK, parentId: OWN, title: "Competitor pricing pages" },
      ],
    });

    expect(chat?.title).toBe("“Help desk pricing”");
    expect(chat?.item.files.map((each) => `${each.label ?? ""}: ${each.path}`))
      .toMatchInlineSnapshot(`
      [
        "“Help desk pricing”: chat/ses_01JB2W0000000000000000000A.dev_AAAAAAAA.jsonl",
        "“Help desk pricing”: chat/ses_01JB2W0000000000000000000A.dev_BBBBBBBB.jsonl",
        "Task: Competitor pricing pages: chat/ses_01JB2W0000000000000000000B.dev_AAAAAAAA.jsonl",
        "Chat settings: chat/settings.dev_AAAAAAAA.jsonl",
      ]
    `);
    // What the task read, the pages a device's tabs had open and the notes a
    // handoff left all stay home.
    expect(JSON.stringify(chat)).not.toContain("mail.google.com");
    expect(JSON.stringify(chat)).not.toContain("what the file says");
    expect(chat?.item.bytes).toBe(
      chat?.item.files.reduce(
        (sum, each) =>
          sum +
          Buffer.byteLength(
            JSON.stringify({ content: each.content, path: each.path }),
          ) +
          1,
        0,
      ),
    );
  });

  it("keeps a long chat's header and newest records, cutting its tasks first", () => {
    const log = (session: string, count: number) =>
      [
        JSON.stringify({ session, t: "header" }),
        ...Array.from({ length: count }, (_, seq) =>
          JSON.stringify({ seq, t: "note", text: "x".repeat(100) }),
        ),
      ].join("\n") + "\n";
    const offer = (maxBytes: number) =>
      chatFeedback({
        files: [
          file(`${OWN}.dev_AAAAAAAA.jsonl`, log(OWN, 40)),
          file(`${TASK}.dev_AAAAAAAA.jsonl`, log(TASK, 40)),
        ],
        maxBytes,
        sessions: [
          { id: OWN, title: "Help desk pricing" },
          { id: TASK, parentId: OWN, title: "Competitor pricing pages" },
        ],
      });
    // Half the whole chat: more than the task alone gives back.
    const maxBytes = Math.floor((offer(Infinity)?.item.bytes ?? 0) / 2);
    const chat = offer(maxBytes);
    const kept = chat?.item.files.map((each) =>
      each.content
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const record = JSON.parse(line) as { seq?: number; t: string };
          return record.seq ?? record.t;
        }),
    );

    expect(chat?.item.bytes).toBeLessThanOrEqual(maxBytes);
    // The task keeps only its header; the chat's own keeps its newest.
    expect(kept?.[1]).toEqual(["header"]);
    expect(kept?.[0]?.[0]).toBe("header");
    expect(kept?.[0]?.at(-1)).toBe(39);
    expect(kept?.[0]?.length).toBeLessThan(41);
    expect(chat?.trimmed).toEqual({
      droppedLogs: 0,
      droppedRecords: 40 + 41 - (kept?.[0]?.length ?? 0),
    });
    expect(offer(Infinity)?.trimmed).toBeUndefined();
  });

  it("sends only the newest record of each message and part, so nothing a reader sees is cut", () => {
    const part = (seq: number, state: string) =>
      JSON.stringify({
        part: { metadata: { id: "prt_1" }, state, type: "tool-bash" },
        seq,
        t: "part",
      });
    const message = (seq: number, finishReason?: string) =>
      JSON.stringify({
        message: { id: "msg_1", metadata: { finishReason } },
        seq,
        t: "message",
      });
    const log = [
      JSON.stringify({ t: "session" }),
      message(1),
      part(2, "input-streaming"),
      part(3, "input-available"),
      message(4, "tool-calls"),
      part(5, "output-available"),
      "not a record",
      "",
    ].join("\n");

    expect(
      newestRecordsOnly(log)
        .split("\n")
        .map((line) => (line.startsWith("{") ? JSON.parse(line).seq : line)),
    ).toEqual([undefined, 4, 5, "not a record", ""]);
  });

  it("leaves out the oldest tasks' logs when a chat has more than a report may carry", () => {
    const tasks = ["B", "C", "D"].map(
      (letter) => `ses_01JB2W000000000000000000${letter}${letter}`,
    );
    const chat = chatFeedback({
      files: [OWN, ...tasks].map((session) =>
        file(`${session}.dev_AAAAAAAA.jsonl`),
      ),
      maxFiles: 2,
      sessions: [
        { id: OWN, title: "Help desk pricing" },
        // Listed newest first, which the cut does not go by.
        ...tasks.toReversed().map((id) => ({ id, parentId: OWN, title: id })),
      ],
    });

    expect(chat?.item.files.map((each) => each.label)).toEqual([
      "“Help desk pricing”",
      `Task: ${tasks[2]}`,
    ]);
    expect(chat?.trimmed).toEqual({ droppedLogs: 2, droppedRecords: 2 });
  });

  const item = (
    id: string,
    files: { content: string; path: string }[],
    events?: ExceptionEvent[],
  ) => ({
    bytes: 0,
    events,
    files,
    id,
    kind: "chat" as const,
    label: id,
  });

  const input = (items: ReturnType<typeof item>[]) =>
    reports.feedbackReportInput({
      items,
      note: "It never checked the per-resolution price.",
      surface: "chat-menu",
      title: "It never checked the per-resolution price.",
    });

  it("redacts a write-up, as the dialog shows it, and a title taken from it, and leaves the person's own words", async () => {
    signedIn.later = [{ email: "robin@example.org" }];
    const text = `The model failed for robin@example.org: cannot open ${os.homedir()}/Letters/terms.gguf, see https://proxy.example.com/logs?token=k39fz`;
    const redacted =
      "The model failed for [email]: cannot open ~/Letters/terms.gguf, see https://proxy.example.com/logs?[query]";
    const [shown] = await reports.writeupsAsSent([{ text, title: text }]);
    expect(shown).toEqual({ text: redacted, title: redacted });
    // What the dialog was given comes back to be sent, and reads the same.
    expect(await reports.writeupsAsSent(shown ? [shown] : [])).toEqual([shown]);

    const items = [
      {
        ...item("writeup", [{ content: text, path: "writeup.md" }]),
        kind: "writeup" as const,
      },
    ];
    const sent = await reports.feedbackAsSent({ items, title: text });
    expect(sent.title).toBe(redacted);
    expect(sent.items[0]?.files[0]?.content).toBe(redacted);
    expect(
      await reports.feedbackAsSent({ items: [], note: text, title: text }),
    ).toMatchObject({ note: text, title: text });
  });

  it("cuts a title to length after redacting it, so no key goes cut in half", async () => {
    const key = `sk-ant-oat01-${"Ab3".repeat(20)}`;
    const title = `${"The model failed. ".repeat(15)}${key}`;
    const [shown] = await reports.writeupsAsSent([{ text: title, title }]);
    const sent = await reports.feedbackAsSent({ items: [], title });

    for (const cut of [
      shown?.title,
      sent.title,
      await reports.reportTitleAsSent(title),
    ]) {
      expect(cut?.length).toBeLessThanOrEqual(300);
      expect(cut).not.toContain("sk-ant");
    }
  });

  it("sends the tag the person picked", () => {
    expect(
      reports.feedbackReportInput({
        items: [],
        surface: "rating-card",
        tag: "bad",
        title: "Feedback about a chat",
      }).tag,
    ).toBe("bad");
  });

  it("names the report it answers as the service reads it", () => {
    expect(
      reports.feedbackReportInput({
        answerTo: "k7q2mxa4hn3w",
        items: [],
        surface: "agent-offer",
        title: "The link was wrong",
      }),
    ).toHaveProperty("answer_to", "k7q2mxa4hn3w");
  });

  it("names where to answer feedback sent signed out", () => {
    expect(
      reports.feedbackReportInput({
        items: [],
        replyTo: "sam@chatgpt.example",
        surface: "help-menu",
        title: "Feedback",
      }),
    ).toHaveProperty("reply_to", "sam@chatgpt.example");
  });

  it("sends the items' files and events, with no details", () => {
    const sent = input([
      item("chat", [
        { content: "{}\n", path: `chat/${OWN}.dev_AAAAAAAA.jsonl` },
      ]),
      item("errors", [], [crashEvent()]),
    ]);

    expect(sent).toMatchObject({
      automatic: false,
      files: [{ path: `chat/${OWN}.dev_AAAAAAAA.jsonl` }],
      kind: "feedback",
    });
    expect(sent.events).toHaveLength(1);
    expect(sent).not.toHaveProperty("details");
  });

  it("trims the log from its top, in whole lines, before anything else", () => {
    const line = (index: number) =>
      `${String(index).padStart(6, "0")} ${"x".repeat(1000)}\n`;
    const log = Array.from({ length: 1500 }, (_, index) => line(index)).join(
      "",
    );
    const chat = "y".repeat(800_000);
    const sent = input([
      item("chat", [{ content: chat, path: `chat/${OWN}.dev_AAAAAAAA.jsonl` }]),
      item("errors", [], [crashEvent()]),
      item("log", [{ content: log, path: FEEDBACK_LOG_PATH }]),
    ]);

    const trimmed = sent.files?.find(
      (each) => each.path === FEEDBACK_LOG_PATH,
    )?.content;
    expect(Buffer.byteLength(JSON.stringify(sent))).toBeLessThanOrEqual(
      2_000_000,
    );
    expect(trimmed).toMatch(/^\d{6} x+\n/);
    expect(trimmed?.endsWith(line(1499))).toBe(true);
    expect(log.endsWith(trimmed ?? "-")).toBe(true);
    expect(trimmed?.length).toBeLessThan(log.length);
    expect(sent.events).toHaveLength(1);
    expect(
      sent.files?.find((each) => each.path.startsWith("chat/"))?.content,
    ).toBe(chat);
  });

  it("drops the oldest errors once the log is gone", () => {
    const huge = (index: number) => ({
      ...crashEvent(THROW, `big ${index}`),
      data: { blob: "x".repeat(400_000) },
      fingerprint: `fp${index}`,
      lastAt: index,
    });
    const sent = input([
      item("chat", [{ content: "y".repeat(500_000), path: "chat/a.jsonl" }]),
      item("errors", [], [1, 2, 3, 4, 5].map(huge)),
      item("log", [{ content: "z\n".repeat(1000), path: FEEDBACK_LOG_PATH }]),
    ]);

    expect(sent.files?.map((each) => each.path)).toEqual(["chat/a.jsonl"]);
    expect(sent.events?.map((event) => event.lastAt)).toEqual([5, 4, 3]);
  });

  it("offers what the person did as one file, without names or places, and nothing when they did nothing", async () => {
    const { createReportRedactor } = await import("./report-redaction");
    const redactor = createReportRedactor({
      chatIds: ["2026-10-01-roofer"],
      home: "/Users/sam",
    });
    const actions = [
      {
        at: "2026-11-05T22:18:00.000Z",
        kind: "folder" as const,
        path: "/Users/sam/Downloads",
      },
      {
        at: "2026-11-05T22:19:00.000Z",
        id: "2026-10-01-roofer",
        kind: "chat" as const,
        title: "Roof quotes",
      },
      {
        at: "2026-11-05T22:20:00.000Z",
        kind: "page" as const,
        title: "Reset your password",
        url: "https://accounts.example.com/reset?token=k39fz#done",
      },
    ];
    expect(actionsFeedback(actions, redactor)?.files).toMatchInlineSnapshot(`
        [
          {
            "content": "{"at":"2026-11-05T22:18:00.000Z","kind":"folder","path":"a folder"}
        {"at":"2026-11-05T22:19:00.000Z","id":"","kind":"chat","title":"another chat"}
        {"at":"2026-11-05T22:20:00.000Z","kind":"page","url":"https://accounts.example.com"}
        ",
            "label": "Your activity",
            "path": "diagnostics/actions.jsonl",
          },
        ]
      `);
    expect(actionsFeedback([], redactor)).toBeUndefined();
  });

  it.each([
    [
      { kind: "file", path: "/Users/mac-user/Taxes/W-2 2025.PDF" },
      { path: "a .pdf file" },
    ],
    [
      { kind: "move", from: "/a", names: ["/a/x.csv", "/a/notes"], to: "/b" },
      { from: "a folder", names: ["a .csv file", "a folder"], to: "a folder" },
    ],
    [
      { kind: "error", message: "Couldn't show “scan-0412.heic”." },
      { message: "Couldn't show “…”." },
    ],
    [{ kind: "screen", name: "Tasks › Draft the lease" }, { name: "Tasks" }],
    [
      {
        did: "moved",
        kind: "change",
        name: "Home",
        thing: "workspace",
        to: "/Users/mac-user/Documents/Instrument",
      },
      { name: "a workspace", to: "a folder" },
    ],
    [
      {
        did: "removed",
        from: "Garden",
        kind: "change",
        name: "/Users/mac-user/Sites/garden",
        thing: "folder",
      },
      { from: "a project", name: "a folder" },
    ],
    [
      { did: "added", kind: "change", name: "Trip plans", thing: "bookmark" },
      { name: "a bookmark" },
    ],
    [
      { kind: "setting", name: "Theme", value: "Dark" },
      { name: "Theme", value: "Dark" },
    ],
    [
      {
        kind: "setting",
        name: "Dictation microphone",
        value: "Sam’s Headphones",
      },
      { name: "Dictation microphone", value: "“…”" },
    ],
    [
      {
        kind: "setting",
        name: "Dictation microphone",
        value: "System default",
      },
      { value: "System default" },
    ],
    // What Undo of a chat's change to the computer's own settings records.
    [
      { kind: "setting", name: "Sound output", value: "Sam’s Speaker" },
      { name: "Sound output", value: "“…”" },
    ],
  ] as const)("keeps how %o was done and not what on", (fields, kept) => {
    const at = "2026-11-05T22:18:00.000Z";
    expect(
      redactedAction({ at, ...fields } as Parameters<typeof redactedAction>[0]),
    ).toMatchObject(kept);
  });

  it("drops the name a project had before a rename", () => {
    expect(
      redactedAction({
        at: "2026-11-05T22:18:00.000Z",
        did: "renamed",
        from: "Garden",
        kind: "change",
        name: "Yard",
        thing: "project",
      }),
    ).toEqual({
      at: "2026-11-05T22:18:00.000Z",
      did: "renamed",
      kind: "change",
      name: "a project",
      thing: "project",
    });
  });

  it.each([
    ["/Users/mac-user/Taxes/report.pdf", "a .pdf file"],
    ["/Users/mac-user/Backups/archive.tar.gz", "a .gz file"],
    ["/Users/mac-user/Dr. Patel records", "a folder"],
    ["/Users/mac-user/Offer letter.Jane Doe", "a folder"],
    ["/Users/mac-user/Dr. Patel records/", "a folder"],
    ["C:\\Users\\windows-user\\Dr. Patel records\\notes", "a folder"],
    ["C:\\Users\\windows-user\\Dr. Patel records\\report.pdf", "a .pdf file"],
  ])("names %s as %s, with none of its name", (filePath, kind) => {
    expect(
      redactedAction({
        at: "2026-11-05T22:18:00.000Z",
        kind: "file",
        path: filePath,
      }),
    ).toMatchObject({ path: kind });
  });

  it("keeps the newest of what the person did when there is a lot of it", () => {
    const actions = Array.from({ length: 2000 }, (_, index) => ({
      at: new Date(index * 1000).toISOString(),
      kind: "error" as const,
      message: `${index} ${"x".repeat(200)}`,
    }));
    const content =
      actionsFeedback(actions, { deep: (value) => value })?.files[0]?.content ??
      "";
    expect(Buffer.byteLength(content)).toBeLessThanOrEqual(256 * 1024);
    expect(content.split("\n").at(-2)).toContain('"1999 x');
    expect(content).not.toContain('"0 x');
  });

  it("refuses a chat too big to send rather than cutting it short", () => {
    expect(() =>
      input([
        item("chat", [
          { content: "y".repeat(2_100_000), path: "chat/a.jsonl" },
        ]),
      ]),
    ).toThrow(reports.FeedbackTooLargeError);
  });
});

describe("feedback images", () => {
  beforeEach(async () => {
    userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), "problem-reports-"));
    vi.resetModules();
    reports = await import("./problem-reports");
    return () => {
      fs.rmSync(userData.dir, { force: true, recursive: true });
    };
  });

  const PNG = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2,
  ]);

  it("sends JSON alone when there are no images", () => {
    const { body, headers } = reports.reportRequestBody('{"a":1}', []);
    expect(body).toBe('{"a":1}');
    expect(headers["content-type"]).toBe("application/json");
  });

  it("sends the report part and each image part as multipart", async () => {
    const { body, headers } = reports.reportRequestBody('{"kind":"feedback"}', [
      { bytes: PNG, name: "limit note.png", type: "image/png" },
      { bytes: PNG, name: "second.png", type: "image/png" },
    ]);
    // `fetch` sets the multipart type with its boundary.
    expect(headers).not.toHaveProperty("content-type");
    const request = new Request("http://reports.test/reports", {
      body,
      method: "POST",
    });
    expect(request.headers.get("content-type")).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    const form = await request.formData();
    expect(form.get("report")).toBe('{"kind":"feedback"}');
    const parts = form.getAll("image").filter((part) => part instanceof File);
    expect(parts.map((part) => [part.name, part.type, part.size])).toEqual([
      ["limit note.png", "image/png", PNG.length],
      ["second.png", "image/png", PNG.length],
    ]);
    const first = parts[0];
    expect(first && new Uint8Array(await first.arrayBuffer())).toEqual(PNG);
  });

  it("reads the images' types from their bytes", async () => {
    const images = await reports.readFeedbackImages([
      { data: new Blob([PNG], { type: "application/pdf" }), name: "a.png" },
    ]);
    expect(images.map(({ name, type }) => [name, type])).toEqual([
      ["a.png", "image/png"],
    ]);
  });

  it("refuses what the dialog would have left out", async () => {
    await expect(
      reports.readFeedbackImages([
        {
          data: new Blob(["%PDF-1.7"], { type: "image/png" }),
          name: "notes.pdf",
        },
      ]),
    ).rejects.toThrow(
      "“notes.pdf” wasn't attached because it isn't an image. You can attach PNG, JPEG, WebP or GIF.",
    );
    await expect(
      reports.readFeedbackImages(
        Array.from({ length: 5 }, (_, index) => ({
          data: new Blob([PNG]),
          name: `${index}.png`,
        })),
      ),
    ).rejects.toThrow(reports.FeedbackImageRefusedError);
  });
});

describe("feedback log age", () => {
  it("keeps lines since the cutoff, a stampless line going with the one before it", async () => {
    const { logLinesSince } = await import("./problem-reports");
    const lines = [
      "[2026-09-23 10:37:19.524] [error] old failure",
      "    at old frame",
      "[2026-11-13T13:55:29.697Z] [info] recent line",
      "    at recent frame",
      "[2026-11-14 08:00:00.000] [warn] newer local-time line",
    ];
    expect(logLinesSince(lines, Date.parse("2026-11-09T00:00:00Z")))
      .toMatchInlineSnapshot(`
      [
        "[2026-11-13T13:55:29.697Z] [info] recent line",
        "    at recent frame",
        "[2026-11-14 08:00:00.000] [warn] newer local-time line",
      ]
    `);
  });
});
