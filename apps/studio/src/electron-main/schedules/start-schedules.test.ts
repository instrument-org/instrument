import { type ChatId, type DeviceId } from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("../stores/workspace/preferences", () => ({
  getWorkspaceFeatures: () => ({ scheduled_chats: true }),
}));
vi.mock("../windows/app-window", () => ({ listChatFromPhone: vi.fn() }));

type Told =
  | { chatIds: ChatId[]; type: "underWay" }
  | { chatId: ChatId; type: "stalled" | "waiting" };

/** What the workspace's scheduler says, as the test tells it. */
const told: Told[] = [];
let wake: (() => void) | undefined;
const startedAs: DeviceId[] = [];

const client = {
  internal: {
    schedules: {
      runs: () =>
        Promise.resolve(
          (async function* () {
            for (;;) {
              const next = told.shift();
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
      start: ({ deviceId }: { deviceId: DeviceId }) => {
        startedAs.push(deviceId);
        return Promise.resolve();
      },
    },
  },
};

vi.mock("../lib/workspace-host-client", () => ({
  hostClient: () => client,
  isWorkspaceNotStarted: () => false,
  postToHost: vi.fn(),
  whenHostReady: () => Promise.resolve(client),
}));

const { emitHostEnd } = await import("../lib/workspace-host-runs");
const { isScheduledRunUnderWay } = await import("./runs-under-way");
const { startSchedules } = await import("./start-schedules");

const HERE = "dev_7Q2M4K9X" as DeviceId;
const NEWS = "2026-12-01-morning-news" as ChatId;

function tell(next: Told) {
  told.push(next);
  wake?.();
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("main's side of the scheduled runs", () => {
  it("holds the computer awake while a run is under way, until it ends or its run of the host process does", async () => {
    startSchedules({ deviceId: HERE, revealChat: vi.fn() });
    await settle();
    expect(startedAs).toEqual([HERE]);

    tell({ chatIds: [NEWS], type: "underWay" });
    await settle();
    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([1, true]);

    tell({ chatIds: [], type: "underWay" });
    await settle();
    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([0, false]);

    tell({ chatIds: [NEWS], type: "underWay" });
    await settle();
    expect(held.size).toBe(1);
    emitHostEnd({ pid: 4242, reason: "crashed", run: 1 });

    expect([held.size, isScheduledRunUnderWay(NEWS)]).toEqual([0, false]);
  });
});
