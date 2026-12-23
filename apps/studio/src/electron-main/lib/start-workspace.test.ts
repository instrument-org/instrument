import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Each of main's starters of the workspace, counted as it runs. */
const { calls, startTray, workspaceActor } = vi.hoisted(() => {
  const started: string[] = [];
  return {
    calls: started,
    startTray: { fails: false },
    workspaceActor: {
      next: undefined as undefined | Promise<unknown>,
    },
  };
});

/** A stand-in that counts its calls under `name`. */
function counted(name: string, answer?: () => unknown) {
  return () => {
    calls.push(name);
    return answer?.();
  };
}

vi.mock("../browser-view/page-guides", () => ({
  writeGuidesAs: counted("writeGuidesAs"),
}));
vi.mock("../bookmarks/serve-bookmarks", () => ({
  openBookmarks: counted("openBookmarks", () => Promise.resolve()),
}));
vi.mock("@instrument-org/workspace/electron", () => ({
  localRecordsLayout: () => ({ chatsDir: "chats" }),
  settleSentDrafts: vi.fn(),
  StoreId: { newSessionId: () => "ses_1" },
}));
vi.mock("@instrument-org/workspace/layout", () => ({
  workspaceLayout: () => ({ chatsDir: "chats" }),
}));
vi.mock("../browser-view/guest-session", () => ({
  sessionCookiesRestored: () => Promise.resolve(),
  startBrowserExtensions: counted("startBrowserExtensions"),
}));
vi.mock("../browser-view/link-titles", () => ({
  startReplyLinkTitles: counted("startReplyLinkTitles"),
}));
vi.mock("../drafts/asked-draft-carries", () => ({
  askedDraftCarries: vi.fn(),
}));
vi.mock("../drafts/finish-answered-drafts", () => ({
  startFinishingAnsweredDrafts: counted("startFinishingAnsweredDrafts"),
}));
vi.mock("../drafts/send-asked-drafts", () => ({
  startSendingAskedDrafts: counted("startSendingAskedDrafts"),
}));
vi.mock("../drafts/settle-sent-drafts", () => ({
  settleSentDraftsAtLaunch: counted("settleSentDraftsAtLaunch", () =>
    Promise.resolve({ finished: [], released: [] }),
  ),
  settleSentDraftsOnLaterRuns: counted("settleSentDraftsOnLaterRuns"),
}));
vi.mock("../drafts/serve-drafts", () => ({
  applyDraftOpsInMain: vi.fn(),
  openDrafts: counted("openDrafts"),
  watchDrafts: vi.fn(),
}));
vi.mock("./set-default-model", () => ({ effectiveDefaultModelURI: vi.fn() }));
vi.mock("../windows/app-window", () => ({
  getAppWindow: () => null,
  listChatFromPhone: vi.fn(),
}));
vi.mock("./app-icon-attention", () => ({
  startAppIconAttention: counted("startAppIconAttention"),
}));
vi.mock("../windows/tab-groups-file", () => ({
  startTabGroupsFile: counted("startTabGroupsFile"),
}));
vi.mock("../windows/reveal-chat", () => ({ revealChat: vi.fn() }));
vi.mock("./agent-completion-notifications", () => ({
  markTurnFromPhone: vi.fn(),
  startAgentCompletionNotifications: counted(
    "startAgentCompletionNotifications",
  ),
  unmarkTurnFromPhone: vi.fn(),
}));
vi.mock("./boot-timing", () => ({
  timeBootStep: <T>(_name: string, run: () => Promise<T>) => run(),
  timeBootStepSync: <T>(_name: string, run: () => T) => run(),
}));
vi.mock("./create-workspace-actor", () => ({
  createWorkspaceActor: counted(
    "createWorkspaceActor",
    () =>
      workspaceActor.next ??
      Promise.resolve({
        recordsCopier: { lookedOnce: () => Promise.resolve() },
        started: Promise.resolve(true),
      }),
  ),
}));
vi.mock("./device-status", () => ({
  startDeviceStatus: counted("startDeviceStatus"),
  whenPhoneUsesWorkspace: vi.fn(),
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./electron-logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));
vi.mock("./follow-host", () => ({ followHost: vi.fn() }));
vi.mock("./get-workspace-folder", () => ({
  getWorkspaceFolder: () => "workspace",
  workspaceMachineDir: () => "machine",
}));
vi.mock("./launch-device-id", () => ({
  chooseLaunchDeviceId: counted("chooseLaunchDeviceId", () =>
    Promise.resolve("dev_7Q2M4K9X"),
  ),
  describeLaunchDevice: counted("describeLaunchDevice", () =>
    Promise.resolve(),
  ),
}));
vi.mock("./quit", () => ({ quitsWithLastWindow: () => false }));
vi.mock("./finder-view", () => ({
  adoptFinderViewOnce: () => Promise.resolve(),
}));
vi.mock("./workspace-cloud", () => ({
  logWorkspacePlace: counted("logWorkspacePlace", () => Promise.resolve()),
}));
vi.mock("./workspace-run", () => ({
  noteStarting: vi.fn(),
  startRun: counted("startRun"),
}));
vi.mock("./workspace-host-client", () => ({ hostClient: vi.fn() }));
vi.mock("../schedules/start-schedules", () => ({
  startSchedules: counted("startSchedules"),
}));
vi.mock("../tray/tray", () => ({
  startTray: counted("startTray", () => {
    if (startTray.fails) {
      throw new Error("The menu bar icon could not be made");
    }
  }),
}));

/** The module afresh, so each test starts on an app run with nothing started. */
async function load() {
  vi.resetModules();
  return import("./start-workspace");
}

/** How many times each starter ran. */
function counts() {
  return Object.fromEntries(
    [...new Set(calls)].map((name) => [
      name,
      calls.filter((call) => call === name).length,
    ]),
  );
}

beforeEach(() => {
  calls.length = 0;
  startTray.fails = false;
  workspaceActor.next = undefined;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("the workspace's start in main", () => {
  it("runs each starter once for the app's run when a start that failed is asked for again, the one that threw again", async () => {
    const { startWorkspace } = await load();
    startTray.fails = true;
    await expect(startWorkspace()).rejects.toThrow("could not be made");
    startTray.fails = false;

    await startWorkspace();
    await startWorkspace();

    expect(counts()).toEqual({
      chooseLaunchDeviceId: 1,
      // Its own retry is what it does again.
      createWorkspaceActor: 2,
      describeLaunchDevice: 1,
      logWorkspacePlace: 1,
      openBookmarks: 1,
      openDrafts: 1,
      settleSentDraftsAtLaunch: 1,
      settleSentDraftsOnLaterRuns: 1,
      startAgentCompletionNotifications: 1,
      startAppIconAttention: 1,
      startBrowserExtensions: 1,
      startDeviceStatus: 1,
      startFinishingAnsweredDrafts: 2,
      startReplyLinkTitles: 2,
      startRun: 1,
      startSchedules: 1,
      startSendingAskedDrafts: 1,
      startTabGroupsFile: 1,
      startTray: 2,
      writeGuidesAs: 1,
    });
  });

  it("serves main's routes once the start is done, the launch's upgrades among it, with the windows up before", async () => {
    const { openWindowsWhileStarting, startWorkspace } = await load();
    let upgraded: (opened: unknown) => void = () => undefined;
    workspaceActor.next = new Promise((resolve) => {
      upgraded = resolve;
    });
    const order: string[] = [];
    const launched = openWindowsWhileStarting({
      openWindows: () => order.push("windows"),
      quits: quitsAt(),
      serveRoutes: () => {
        order.push("routes");
        return Promise.resolve();
      },
      started: startWorkspace(),
    });
    await vi.waitFor(() => {
      expect(calls).toContain("createWorkspaceActor");
    });
    expect(order).toEqual(["windows"]);

    upgraded({
      recordsCopier: { lookedOnce: () => Promise.resolve() },
      started: Promise.resolve(true),
    });
    await launched;
    expect(order).toEqual(["windows", "routes"]);
  });

  it("fails the launch where the start fails, and serves no route", async () => {
    const { openWindowsWhileStarting, startWorkspace } = await load();
    workspaceActor.next = Promise.reject(
      new Error("The launch's upgrades failed"),
    );
    const serveRoutes = vi.fn(() => Promise.resolve());

    await expect(
      openWindowsWhileStarting({
        openWindows: () => undefined,
        quits: quitsAt(),
        serveRoutes,
        started: startWorkspace(),
      }),
    ).rejects.toThrow("upgrades failed");
    expect(serveRoutes).not.toHaveBeenCalled();
  });

  it("holds a quit asked while the workspace starts and asks it again once main's routes are served", async () => {
    const { openWindowsWhileStarting, startWorkspace } = await load();
    let upgraded: (opened: unknown) => void = () => undefined;
    workspaceActor.next = new Promise((resolve) => {
      upgraded = resolve;
    });
    const quits = quitsAt();
    const order: string[] = [];
    quits.app.quit.mockImplementation(() => order.push("quit"));
    const launched = openWindowsWhileStarting({
      openWindows: () => undefined,
      quits,
      serveRoutes: () => {
        order.push("routes");
        return Promise.resolve();
      },
      started: startWorkspace(),
    });
    await vi.waitFor(() => {
      expect(calls).toContain("createWorkspaceActor");
    });

    expect(quits.ask()).toBe(true);
    expect(order).toEqual([]);

    upgraded({
      recordsCopier: { lookedOnce: () => Promise.resolve() },
      started: Promise.resolve(true),
    });
    await launched;
    expect(order).toEqual(["routes", "quit"]);
    expect(quits.ask()).toBe(false);
  });

  it("asks a held quit again once the workspace's own quit is set up, with the upgrades still not answered", async () => {
    const { openWindowsWhileStarting, startWorkspace } = await load();
    // The launch's upgrades, which never answer.
    workspaceActor.next = new Promise(() => undefined);
    const quits = quitsAt();
    const serveRoutes = vi.fn(() => Promise.resolve());
    void openWindowsWhileStarting({
      openWindows: () => undefined,
      quits,
      serveRoutes,
      started: startWorkspace(),
    });
    await vi.waitFor(() => {
      expect(calls).toContain("createWorkspaceActor");
    });
    expect(quits.ask()).toBe(true);

    quits.handle();
    await vi.waitFor(() => {
      expect(quits.app.quit).toHaveBeenCalledTimes(1);
    });
    expect(quits.ask()).toBe(false);
    expect(serveRoutes).not.toHaveBeenCalled();
  });

  it("leaves a quit to the workspace's own quit once that is set up", async () => {
    const { openWindowsWhileStarting } = await load();
    const quits = quitsAt();
    quits.handle();
    let started: () => void = () => undefined;
    const launched = openWindowsWhileStarting({
      openWindows: () => undefined,
      quits,
      serveRoutes: () => Promise.resolve(),
      started: new Promise((resolve) => {
        started = resolve;
      }),
    });

    expect(quits.ask()).toBe(false);
    started();
    await launched;
    expect(quits.app.quit).not.toHaveBeenCalled();
  });
});

/** The app's quits as a launch sees them: `ask` sends a quit through every listener and answers whether one held it. */
function quitsAt() {
  let markHandled: () => void = () => undefined;
  const listeners = new Set<(event: { preventDefault: () => void }) => void>();
  const quits = {
    app: {
      off: (
        _: "before-quit",
        listener: (event: { preventDefault: () => void }) => void,
      ) => {
        listeners.delete(listener);
      },
      on: (
        _: "before-quit",
        listener: (event: { preventDefault: () => void }) => void,
      ) => {
        listeners.add(listener);
      },
      quit: vi.fn(),
    },
    ask: () => {
      let held = false;
      for (const listener of listeners) {
        listener({
          preventDefault: () => {
            held = true;
          },
        });
      }
      return held;
    },
    /** Sets up the workspace's own quit, as its start does before the upgrades. */
    handle: () => {
      quits.handledNow = true;
      markHandled();
    },
    handled: new Promise<void>((resolve) => {
      markHandled = resolve;
    }),
    handledNow: false,
    isHandled: () => quits.handledNow,
  };
  return quits;
}
