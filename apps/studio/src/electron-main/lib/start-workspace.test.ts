import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Each of main's starters of the workspace, counted as it runs. */
const { calls, settling, startTray, workspaceActor } = vi.hoisted(() => {
  const started: string[] = [];
  return {
    calls: started,
    /** What the drafts' settling was handed, as it was. */
    settling: {
      host: undefined as unknown,
      /** What the drafts' reader settles them with as the workspace's word opens. */
      onOpening: undefined as
        | ((claimedBefore: number) => Promise<unknown>)
        | undefined,
      /** What the drafts tell of the ones a window that is gone was sending. */
      onClaimsLeft: undefined as ((draftIds: string[]) => void) | undefined,
      rule: [] as { messagesIn?: (chatId: string) => Promise<unknown> }[],
      sends: [] as {
        claimedBefore?: number;
        only?: readonly string[];
        settle: (drafts: never[]) => Promise<unknown>;
      }[],
    },
    startTray: { fails: false },
    workspaceActor: {
      next: undefined as undefined | Promise<unknown>,
    },
  };
});

/** Who reads what the workspace tells main, each time it was followed. */
const followed = vi.hoisted((): string[][] => []);
/** How a draft a phone asked for is sent, as the start wired it. */
const asked = vi.hoisted(() => ({
  options: undefined as
    | undefined
    | {
        send: (reply: {
          chatId: string;
          draftId: string;
          words: string;
        }) => Promise<void>;
      },
}));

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
vi.mock("../outside-links/serve-outside-links", () => ({
  openOutsideLinks: counted("openOutsideLinks", () => Promise.resolve()),
}));
vi.mock("../browser-view/extensions", () => ({
  openExtensionList: counted("openExtensionList", () => Promise.resolve()),
}));
vi.mock("@instrument-org/workspace/upgrade", () => ({
  settleSentDrafts: (options: (typeof settling.rule)[number]) => {
    settling.rule.push(options);
    return Promise.resolve({ finished: [], left: [], released: [] });
  },
}));
vi.mock("@instrument-org/workspace/schemas", () => ({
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
  linkTitlesReader: { what: "link titles" },
}));
vi.mock("../drafts/asked-draft-carries", () => ({
  askedDraftCarries: vi.fn(),
}));
vi.mock("../drafts/follow-sent-drafts", () => ({
  draftsReader: ({
    settle,
  }: {
    settle: NonNullable<typeof settling.onOpening>;
  }) => {
    settling.onOpening = settle;
    return { what: "drafts" };
  },
}));
vi.mock("../drafts/send-asked-drafts", () => ({
  isSendingAskedDraft: () => false,
  startSendingAskedDrafts: (options: typeof asked.options) => {
    calls.push("startSendingAskedDrafts");
    asked.options = options;
  },
}));
vi.mock("../drafts/settle-sent-drafts", () => ({
  settleSends: (options: (typeof settling.sends)[number]) => {
    calls.push("settleSends");
    settling.sends.push(options);
    return Promise.resolve({ finished: [], released: [] });
  },
}));
vi.mock("../drafts/serve-drafts", () => ({
  applyDraftOpsInMain: vi.fn(),
  lastDraftCopyAt: vi.fn(),
  openDrafts: (
    _device: string,
    { onClaimsLeft }: { onClaimsLeft: typeof settling.onClaimsLeft },
  ) => {
    calls.push("openDrafts");
    settling.onClaimsLeft = onClaimsLeft;
  },
  watchDrafts: vi.fn(),
}));
vi.mock("./app-use", () => ({ startAppUse: vi.fn() }));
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
vi.mock("./awake-hold", () => ({ awakeHoldReader: { what: "awake" } }));
vi.mock("./agent-completion-notifications", () => ({
  markTurnFromPhone: vi.fn(),
  startAgentCompletionNotifications: counted(
    "startAgentCompletionNotifications",
    () => ({ what: "notifications" }),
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
  whenOtherDeviceUsesWorkspace: vi.fn(),
  whenPhoneUsesWorkspace: vi.fn(),
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./electron-logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));
vi.mock("./notices", () => ({ checkDisks: vi.fn() }));
vi.mock("./feedback-question", () => ({ askOnceChatFinished: vi.fn() }));
vi.mock("./follow-agent", () => ({
  followAgent: (readers: { what: string }[]) => {
    calls.push("followAgent");
    followed.push(readers.map(({ what }) => what));
  },
}));
vi.mock("./follow-move", () => ({
  projectFolderReader: { what: "renamed projects" },
}));
vi.mock("./connections-reader", () => ({
  connectionsReader: { what: "connections" },
}));
vi.mock("./platform-refusals", () => ({
  platformRefusalsReader: { what: "refusals" },
}));
vi.mock("./get-workspace-folder", () => ({
  getWorkspaceFolder: () => "workspace",
  workspaceMachineDir: () => "machine",
}));
vi.mock("@instrument-org/workspace/launch", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/launch")
  >()),
  localRecordsLayout: () => ({ chatsDir: "chats" }),
  chooseLaunchDeviceId: counted("chooseLaunchDeviceId", () =>
    Promise.resolve("dev_7Q2M4K9X"),
  ),
}));
vi.mock("./launch-device-id", () => ({
  describeLaunchDevice: counted("describeLaunchDevice", () =>
    Promise.resolve(),
  ),
  machineStateDevice: vi.fn(),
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
vi.mock("./workspace-host-client", () => ({
  againOnNextRun: async (call: () => Promise<unknown>) => {
    try {
      return await call();
    } catch {
      return call();
    }
  },
  hostClient: () => settling.host,
  isWorkspaceNotStarted: vi.fn(),
}));
vi.mock("./workspace-host", () => ({
  workspaceProcessStoppedAt: () => undefined,
}));
vi.mock("../schedules/start-schedules", () => ({
  startSchedules: counted("startSchedules", () => ({ what: "schedules" })),
}));
vi.mock("../tray/tray", () => ({
  startTray: counted("startTray", () => {
    if (startTray.fails) {
      throw new Error("The menu bar icon could not be made");
    }
  }),
}));

const { markTurnFromPhone, unmarkTurnFromPhone } =
  await import("./agent-completion-notifications");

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
  followed.length = 0;
  settling.rule.length = 0;
  settling.sends.length = 0;
  settling.onOpening = undefined;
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
      openExtensionList: 1,
      openOutsideLinks: 1,
      followAgent: 1,
      settleSends: 1,
      startAgentCompletionNotifications: 1,
      startAppIconAttention: 1,
      startBrowserExtensions: 1,
      startDeviceStatus: 1,
      startRun: 1,
      startSchedules: 1,
      startSendingAskedDrafts: 1,
      startTabGroupsFile: 1,
      startTray: 2,
      writeGuidesAs: 1,
    });
    expect(followed).toEqual([
      [
        "drafts",
        "notifications",
        "schedules",
        "awake",
        "connections",
        "link titles",
        "refusals",
        "renamed projects",
      ],
    ]);
  });

  it("sends a phone's draft again where the run it reached ended, on the chat's own model, marking the turn its phone's each time", async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new Error("The run ended"))
      .mockResolvedValueOnce({ sessionId: "ses_1" });
    settling.host = { workspace: { message: { create } } };
    const { startWorkspace } = await load();
    await startWorkspace();
    await asked.options?.send({
      chatId: "2026-10-14-quiet-dishwashers",
      draftId: "d1",
      words: "Which is quietest?",
    });

    const sent = {
      fromDraft: "d1",
      id: "2026-10-14-quiet-dishwashers",
      prompt: "Which is quietest?",
    };
    expect(create.mock.calls).toEqual([[sent], [sent]]);
    expect(markTurnFromPhone).toHaveBeenCalledTimes(2);
    expect(unmarkTurnFromPhone).not.toHaveBeenCalled();
  });

  it("settles the drafts as the workspace's word opens by asking the run up for each chat's messages, and at launch from the records here", async () => {
    const draftMessagesIn = vi.fn(() => Promise.resolve(new Map()));
    settling.host = { internal: { chats: { draftMessagesIn } } };
    const { startWorkspace } = await load();
    await startWorkspace();
    const claimedBefore = Date.parse("2026-10-14T18:22:04.000Z");
    await settling.onOpening?.(claimedBefore);
    for (const { settle } of settling.sends) {
      await settle([]);
    }

    expect(settling.sends.map((sends) => sends.claimedBefore)).toEqual([
      undefined,
      claimedBefore,
    ]);
    const [atLaunch, onLaterRun] = settling.rule;
    expect(atLaunch?.messagesIn).toBeUndefined();
    await onLaterRun?.messagesIn?.("2026-10-14-quiet-dishwashers");
    expect(draftMessagesIn).toHaveBeenCalledExactlyOnceWith({
      chatId: "2026-10-14-quiet-dishwashers",
    });
  });

  it("settles the drafts a window was sending as it closed by asking the run up for each chat's messages", async () => {
    const draftMessagesIn = vi.fn(() => Promise.resolve(new Map()));
    settling.host = { internal: { chats: { draftMessagesIn } } };
    const { startWorkspace } = await load();
    await startWorkspace();
    settling.onClaimsLeft?.(["d1"]);

    const sends = settling.sends.at(-1);
    expect(sends?.only).toEqual(["d1"]);
    expect(sends?.claimedBefore).toBeUndefined();
    await sends?.settle([]);
    await settling.rule.at(-1)?.messagesIn?.("2026-10-14-quiet-dishwashers");
    expect(draftMessagesIn).toHaveBeenCalledOnce();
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
