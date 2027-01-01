import { type RunUnderWay } from "@instrument-org/workspace/chats";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type ChatId } from "@instrument-org/workspace/schemas";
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

import { type KnownFacts } from "../lib/agent-facts";
import { type AgentReader } from "../lib/follow-agent";

vi.mock("electron", () => ({
  powerMonitor: { on: vi.fn() },
}));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("../lib/electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));
/** Whether this computer has anything scheduled, each time main noted it. */
const noted = vi.hoisted((): boolean[] => []);
vi.mock("../tray/keeps-running", () => ({
  noteScheduledChats: (has: boolean) => {
    noted.push(has);
  },
}));
/** The runs under way, as the workspace's state on this computer keeps them. */
const kept = vi.hoisted(() => ({ runs: [] as unknown[] }));
vi.mock("../stores/workspace/state", () => ({
  readScheduledRunsUnderWay: () => kept.runs,
  writeScheduledRunsUnderWay: (runs: unknown[]) => {
    kept.runs = runs;
  },
}));
/** Whether anything is scheduled on any computer, each time the introductions were told. */
const toldIntros = vi.hoisted((): boolean[] => []);
vi.mock("../lib/upgrade-intros", () => ({
  noteScheduledForIntros: (has: boolean) => {
    toldIntros.push(has);
  },
}));
vi.mock("../windows/app-window", () => ({ listChatFromPhone: vi.fn() }));

const startedAs: DeviceId[] = [];
/** The runs each start was told to take up. */
const tookUp: RunUnderWay[][] = [];
/** The runs each start was told the app closed on. */
const toldOf: RunUnderWay[][] = [];
/** Whether the next start of the scheduler fails. */
const starts = { fail: undefined as Error | undefined };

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
      start: ({
        closedOn,
        cutOff,
        deviceId,
      }: {
        closedOn: RunUnderWay[];
        cutOff: RunUnderWay[];
        deviceId: DeviceId;
      }) => {
        startedAs.push(deviceId);
        tookUp.push(cutOff);
        toldOf.push(closedOn);
        const { fail } = starts;
        starts.fail = undefined;
        return fail ? Promise.reject(fail) : Promise.resolve();
      },
    },
  },
};

/** Whether a run of the host process has started, as `hostClientNow` reads it. */
const hostRun = vi.hoisted(() => ({ started: true }));
class WorkspaceNotStartedError extends Error {}

vi.mock("../lib/workspace-host-client", () => ({
  hostClientNow: () => {
    if (!hostRun.started) {
      throw new WorkspaceNotStartedError();
    }
    return client;
  },
  isWorkspaceNotStarted: (error: unknown) =>
    error instanceof WorkspaceNotStartedError,
}));
vi.mock("../lib/tell-host", () => ({ postToHost: vi.fn() }));

const { scheduledChatsQuitStops, startSchedules } =
  await import("./start-schedules");

const HERE = "dev_7Q2M4K9X" as DeviceId;
const NEWS = "2026-12-01-morning-news" as ChatId;
/** 8 AM on Dec 7 in New York, a run time of NEWS's. */
const EIGHT_AM = Date.parse("2026-12-07T08:00:00-05:00");

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  hostRun.started = true;
  kept.runs = [];
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  hostPorts.port1.close();
});

describe("main's side of the scheduled runs", () => {
  /** How the workspace says it stands: the runs under way, and whether any chat is scheduled. */
  const facts = (
    underWay: RunUnderWay[],
    any: "not read" | boolean = true,
    here = any,
    waiting: KnownFacts["schedules"]["waiting"] = [],
  ): KnownFacts => ({
    atWork: { chats: [], pages: [] },
    schedules: { any, here, underWay, waiting },
  });
  const CRASHED = {
    cutOff: true,
    pid: 4242,
    reason: "crashed",
    run: 1,
  } as const;
  const start = () => startSchedules({ deviceId: HERE });
  // A test double: only the scheduler's start is asked of it here.
  const opened = (reader: AgentReader) => {
    reader.opened?.(client as unknown as HostClient);
  };

  it("has the host's next run take up a run its last one ended with", async () => {
    startedAs.length = 0;
    tookUp.length = 0;
    const reader = start();
    opened(reader);
    await settle();
    expect(startedAs).toEqual([HERE]);

    const underWay = facts([{ chatId: NEWS, due: EIGHT_AM }]);
    reader.ended?.(underWay, CRASHED);

    // The run died under its start, so the one after takes the run up.
    starts.fail = new WorkspaceNotStartedError();
    opened(reader);
    await settle();
    opened(reader);
    await settle();
    opened(reader);
    await settle();
    const cutOff = [{ chatId: NEWS, due: EIGHT_AM }];
    expect(tookUp).toEqual([[], cutOff, cutOff, []]);
  });

  it("tells the next launch of the runs the app closed on, once, and has it take up none", async () => {
    const run = { chatId: NEWS, due: EIGHT_AM };
    kept.runs = [run];
    toldOf.length = 0;
    tookUp.length = 0;
    const launched = start();
    launched.facts?.(facts([]));
    // A launch that ends before its scheduler starts leaves them for the next.
    expect(kept.runs).toEqual([run]);
    opened(launched);
    await settle();
    expect({ kept: kept.runs, toldOf, tookUp }).toEqual({
      kept: [],
      toldOf: [[run]],
      tookUp: [[]],
    });
  });

  it("keeps the runs under way until each is over, one a host process ended with included", async () => {
    const run = { chatId: NEWS, due: EIGHT_AM };
    const reader = start();
    reader.facts?.(facts([run]));
    expect(kept.runs).toEqual([run]);
    reader.ended?.(facts([run]), CRASHED);
    reader.facts?.(facts([]));
    expect(kept.runs).toEqual([run]);
    opened(reader);
    await settle();
    expect(kept.runs).toEqual([]);
  });

  it("starts the scheduler again a minute after a run still up failed to, with the runs it was to take up", async () => {
    tookUp.length = 0;
    const reader = start();
    reader.ended?.(facts([{ chatId: NEWS, due: EIGHT_AM }]), CRASHED);
    starts.fail = new Error("too many open files");
    opened(reader);
    await settle();
    const cutOff = [{ chatId: NEWS, due: EIGHT_AM }];
    expect(tookUp).toEqual([cutOff]);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(tookUp).toEqual([cutOff, cutOff]);

    // The start that went through is the last, and let go of them.
    await vi.advanceTimersByTimeAsync(60_000);
    opened(reader);
    await settle();
    expect(tookUp).toEqual([cutOff, cutOff, []]);
  });

  it("notes whether anything is scheduled once it is known, and as it changes", () => {
    noted.length = 0;
    const reader = start();
    for (const any of ["not read", true, true, false] as const) {
      reader.facts?.(facts([], any));
    }
    expect(noted).toEqual([true, false]);
  });

  it("runs in the background for no chat another computer runs, whose introduction still counts as seen", () => {
    noted.length = 0;
    toldIntros.length = 0;
    const reader = start();
    reader.facts?.(facts([], true, "not read"));
    reader.facts?.(facts([], true, false));
    // Moved here, then back.
    reader.facts?.(facts([], true, true));
    reader.facts?.(facts([], true, false));
    expect({ noted, toldIntros }).toEqual({
      noted: [false, true, false],
      toldIntros: [true],
    });
  });

  it("counts a one-off's only run as scheduled until it ends, over a restart of the host too", async () => {
    noted.length = 0;
    const reader = start();
    const running = facts([{ chatId: NEWS, due: EIGHT_AM }], false);
    reader.facts?.(facts([], true));
    reader.facts?.(running);
    reader.ended?.(running, CRASHED);
    // The next run of the host, before its scheduler has taken the run up.
    reader.facts?.(facts([], false));
    opened(reader);
    await settle();
    reader.facts?.(running);
    expect(noted).toEqual([true]);

    reader.facts?.(facts([], false));
    expect(noted).toEqual([true, false]);
  });

  it("counts a one-off as scheduled while its run waits to start, over a restart of the host too", () => {
    noted.length = 0;
    const reader = start();
    reader.facts?.(facts([], true));
    const waiting = facts([], false, false, [NEWS]);
    reader.facts?.(waiting);
    reader.ended?.(waiting, CRASHED);
    // The next run of the host, before its scheduler has started.
    reader.facts?.(facts([], false, false, "not read"));
    reader.facts?.(waiting);
    reader.facts?.(facts([{ chatId: NEWS, due: EIGHT_AM }], false));
    expect(noted).toEqual([true]);

    reader.facts?.(facts([], false));
    expect(noted).toEqual([true, false]);
  });

  it("stops counting a one-off's run the host's next run did not take up", async () => {
    noted.length = 0;
    const reader = start();
    const running = facts([{ chatId: NEWS, due: EIGHT_AM }], false);
    reader.facts?.(running);
    reader.ended?.(running, CRASHED);
    // All the next run says: the chat went before it could take the run up.
    reader.facts?.(facts([], false));
    opened(reader);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(noted).toEqual([true, false]);
  });

  it("doesn't run in the background for a run of Update memories alone, whose run is still kept for the next launch", () => {
    noted.length = 0;
    toldIntros.length = 0;
    const run = {
      chatId: "update-memories-weekly" as ChatId,
      due: EIGHT_AM,
    };
    const reader = start();
    const running = facts([run], false);
    reader.facts?.(running);
    reader.ended?.(running, CRASHED);
    reader.facts?.(running);
    expect({ kept: kept.runs, noted, toldIntros }).toEqual({
      kept: [run],
      noted: [false],
      toldIntros: [false],
    });

    reader.facts?.(facts([run, { chatId: NEWS, due: EIGHT_AM }], false));
    expect(noted).toEqual([false, true]);
  });

  it("counts none for the quit once its deadline passes while the host does not answer", async () => {
    startSchedules({ deviceId: HERE });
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
    startSchedules({ deviceId: HERE });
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
