import {
  type ChatId,
  type DeviceId,
  type RunUnderWay,
} from "@instrument-org/workspace/electron";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import {
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import { os } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

/** The power-save blockers held now, by id. */
const held = new Set<number>();
let nextBlocker = 1;
vi.mock("electron", () => ({
  powerMonitor: { on: vi.fn() },
  powerSaveBlocker: {
    start: () => {
      const id = nextBlocker++;
      held.add(id);
      return id;
    },
    stop: (id: number) => {
      held.delete(id);
    },
  },
}));
vi.mock("../lib/agent-completion-notifications", () => ({
  notifyRunStalled: vi.fn(),
}));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("../lib/electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));
/** Whether anything is scheduled, each time main noted it. */
const noted = vi.hoisted((): boolean[] => []);
vi.mock("../tray/keeps-running", () => ({
  noteScheduledChats: (has: boolean) => {
    noted.push(has);
  },
}));
vi.mock("../windows/app-window", () => ({ listChatFromPhone: vi.fn() }));

type Told =
  | { runs: RunUnderWay[]; type: "underWay" }
  | { chatId: ChatId; type: "stalled" | "waiting" }
  /** The stream ends, as its run of the host process did. */
  | { type: "end" };

/** What the workspace's scheduler says, as the test tells it. */
const told: Told[] = [];
let wake: (() => void) | undefined;
/** Whether anything is scheduled, as the test has the workspace say. */
const scheduled: boolean[] = [];
let wakeScheduled: (() => void) | undefined;
const startedAs: DeviceId[] = [];
/** The runs each start was told to take up. */
const tookUp: RunUnderWay[][] = [];

/** A run of the host process over a node port, its thread held: it answers nothing. */
const hostPorts = new MessageChannel();
serveOnPort(
  {
    internal: {
      schedules: {
        listChats: os.handler(() => new Promise<never>(() => undefined)),
      },
    },
  },
  hostPorts.port1,
  {},
);
const heldHost = overPort<HostClient>(hostPorts.port2).client;

const client = {
  internal: {
    schedules: {
      listChats: heldHost.internal.schedules.listChats,
      liveHasScheduledChats: () =>
        Promise.resolve(
          (async function* () {
            for (;;) {
              const next = scheduled.shift();
              if (next !== undefined) {
                yield next;
                continue;
              }
              await new Promise<void>((resolve) => {
                wakeScheduled = resolve;
              });
            }
          })(),
        ),
      runs: () =>
        Promise.resolve(
          (async function* () {
            for (;;) {
              const next = told.shift();
              if (next?.type === "end") {
                return;
              }
              if (next) {
                yield next;
                continue;
              }
              await new Promise<void>((resolve) => {
                wake = resolve;
              });
            }
          })(),
        ),
      start: ({
        cutOff,
        deviceId,
      }: {
        cutOff: RunUnderWay[];
        deviceId: DeviceId;
      }) => {
        startedAs.push(deviceId);
        tookUp.push(cutOff);
        return Promise.resolve();
      },
    },
  },
};

/** Whether a run of the host process has started, as `hostClientNow` reads it. */
const hostRun = vi.hoisted(() => ({ started: true }));
class WorkspaceNotStartedError extends Error {}

vi.mock("../lib/workspace-host-client", () => ({
  hostClient: () => client,
  hostClientNow: () => {
    if (!hostRun.started) {
      throw new WorkspaceNotStartedError();
    }
    return client;
  },
  isWorkspaceNotStarted: (error: unknown) =>
    error instanceof WorkspaceNotStartedError,
  whenHostReady: () => Promise.resolve(client),
}));
vi.mock("../lib/tell-host", () => ({ postToHost: vi.fn() }));

const { emitHostEnd } = await import("../lib/workspace-host-runs");
const { isScheduledRunUnderWay } = await import("./runs-under-way");
const { scheduledChatsQuitStops, startSchedules } =
  await import("./start-schedules");

const HERE = "dev_7Q2M4K9X" as DeviceId;
const NEWS = "2026-12-01-morning-news" as ChatId;
/** 8 AM on Dec 7 in New York, a run time of NEWS's. */
const EIGHT_AM = Date.parse("2026-12-07T08:00:00-05:00");

function tell(next: Told) {
  told.push(next);
  wake?.();
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  hostRun.started = true;
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  hostPorts.port1.close();
});

describe("main's side of the scheduled runs", () => {
  it("holds the computer awake while a run is under way, until it ends or its run of the host process does, its lost stream included, and has the next run take that run up", async () => {
    startSchedules({ deviceId: HERE, revealChat: vi.fn() });
    await settle();
    expect(startedAs).toEqual([HERE]);

    tell({ runs: [{ chatId: NEWS }], type: "underWay" });
    await settle();
    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([1, true]);

    tell({ runs: [], type: "underWay" });
    await settle();
    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([0, false]);

    tell({ runs: [{ chatId: NEWS, due: EIGHT_AM }], type: "underWay" });
    await settle();
    expect(held.size).toBe(1);
    // A crash can close the run's ports, losing the stream, before the end of
    // the run is told: the cut-off notice reads the run as under way then.
    tell({ type: "end" });
    await settle();
    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([1, true]);
    emitHostEnd({ pid: 4242, reason: "crashed", run: 1 });

    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([0, false]);

    // The next run's stream opens, and its scheduler starts.
    await vi.advanceTimersByTimeAsync(1000);
    expect(tookUp).toEqual([[], [{ chatId: NEWS, due: EIGHT_AM }]]);
  });

  it("notes whether anything is scheduled each time the workspace says", async () => {
    startSchedules({ deviceId: HERE, revealChat: vi.fn() });
    await settle();
    scheduled.push(true, false);
    wakeScheduled?.();
    await settle();

    expect(noted).toEqual([true, false]);
  });

  it("counts none for the quit once its deadline passes while the host does not answer", async () => {
    startSchedules({ deviceId: HERE, revealChat: vi.fn() });
    const deadline = new AbortController();
    let count: number | undefined;
    void scheduledChatsQuitStops(deadline.signal).then((answer) => {
      count = answer;
    });
    await settle();
    expect(count).toBe(undefined);

    deadline.abort();
    await settle();
    expect(count).toBe(0);
  });
  it("counts none at once while no run of the host process has started, a quit while it starts holding on nothing", async () => {
    startSchedules({ deviceId: HERE, revealChat: vi.fn() });
    hostRun.started = false;
    let count: number | undefined;
    void scheduledChatsQuitStops(new AbortController().signal).then(
      (answer) => {
        count = answer;
      },
    );
    await settle();
    expect(count).toBe(0);
  });
});
