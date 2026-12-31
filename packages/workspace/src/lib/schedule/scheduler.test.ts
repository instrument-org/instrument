import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { type Schedule } from "../../schemas/schedule";
import { type MemoryLevel } from "../page-lifetime";
import { type RunAtClose } from "./last-run";
import { type StoppedRun } from "./unfinished-run";
import { type RunEnd, type RunVerdict } from "./run-verdict";
import {
  createScheduler,
  HUNG_MS,
  type RunUnderWay,
  type ScheduledChat,
  type ScheduledRunPart,
  type SchedulerDeps,
} from "./scheduler";
import { Temporal } from "temporal-polyfill";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

const THIS_DEVICE = "dev_7Q2M4K9X" as DeviceId;
const NEWS = "2026-12-01-morning-news" as ChatId;
const PRICES = "2026-12-01-pricing-pages" as ChatId;

/** Every hour on the hour in New York, for a day. */
const HOURLY: Schedule = {
  name: "Every hour",
  paused: false,
  rule: {
    recurrenceRules: [{ count: 24, frequency: "hourly", interval: 1 }],
    start: "2026-12-07T00:00:00",
    timeZone: "America/New_York",
  },
  runsOn: THIS_DEVICE,
};

/** A time on Dec 7 in New York (UTC-5), as epoch ms. */
const at = (time: string) => Date.parse(`2026-12-07T${time}-05:00`);

/** A chat another computer runs on the same schedule. */
const ELSEWHERE: ScheduledChat = {
  chatId: NEWS,
  schedule: { ...HOURLY, runsOn: "dev_3B8N6P2R" as DeviceId },
  setAt: at("00:00:00"),
};

/** One it runs once, at 8:00, so no later run time wakes the scheduler. */
const ELSEWHERE_ONCE: ScheduledChat = {
  ...ELSEWHERE,
  schedule: {
    ...ELSEWHERE.schedule,
    rule: { start: "2026-12-07T08:00:00", timeZone: "America/New_York" },
  },
};

const iso = (time: number) => new Date(time).toISOString();

function harness({
  chats = [{ chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") }],
  lastRunDue,
  launchedAt = 0,
  syncWaitMs = 0,
}: {
  chats?: ScheduledChat[];
  lastRunDue?: number;
  /** When the app was opened: long before, as where only the host process started again, unless a test says. */
  launchedAt?: number;
  syncWaitMs?: number | undefined;
} = {}) {
  const started: { chatId: ChatId; part: ScheduledRunPart }[] = [];
  /** Whether each check of a settled run was told the run was cut off. */
  const checks: boolean[] = [];
  const state = {
    darkWake: false,
    asking: new Set<ChatId>(),
    /** How each chat's latest run stopped short, where it did. */
    stopped: new Map<ChatId, StoppedRun>(),
    skipped: new Map<ChatId, number>(),
    /** What each chat's records say of `lastRunDue` once it is not the one given. */
    lastRunDue: new Map<ChatId, number>(),
    /** When each chat last ran, a run started here included. */
    lastRunOver: new Map<ChatId, number>(),
    lastRunPart: undefined as ScheduledRunPart | undefined,
    memory: "normal" as MemoryLevel,
    otherInstall: undefined as "left" | "running" | undefined,
    refusal: undefined as RunEnd["refusal"],
    told: "done" as "done" | "later",
    runAtClose: "cutOff" as RunAtClose | undefined,
    trashing: new Set<ChatId>(),
    verdict: "done" as RunVerdict | undefined,
    working: new Set<ChatId>(),
    workingElsewhere: new Set<ChatId>(),
  };
  const awake = { held: 0, runs: [] as RunUnderWay[] };
  const deps: SchedulerDeps = {
    deviceId: THIS_DEVICE,
    holdAwake: (run) => {
      awake.held += 1;
      awake.runs.push(run);
      return () => {
        awake.held -= 1;
      };
    },
    interrupt: vi.fn(),
    isDarkWake: () => Promise.resolve(state.darkWake),
    isTrashed: (chatId) => state.trashing.has(chatId),
    isWorking: (chatId) => Promise.resolve(state.working.has(chatId)),
    isWorkingElsewhere: (chatId) =>
      Promise.resolve(state.workingElsewhere.has(chatId)),
    lastRunDue: (chatId) =>
      Promise.resolve(state.lastRunDue.get(chatId) ?? lastRunDue),
    isAsking: (chatId) => Promise.resolve(state.asking.has(chatId)),
    keepSkipped: (through) => {
      for (const [chatId, time] of through) {
        state.skipped.set(chatId, time);
      }
      return Promise.resolve();
    },
    lastRun: (chatId) =>
      Promise.resolve({
        over: state.lastRunOver.get(chatId) ?? lastRunDue,
        // As `lastScheduledRun` has it, a chat at work has no run that stopped.
        stopped: state.working.has(chatId)
          ? undefined
          : state.stopped.get(chatId),
      }),
    lastRunPart: () => Promise.resolve(state.lastRunPart),
    launchedAt,
    listSchedules: () => Promise.resolve(chats),
    log: () => undefined,
    memoryLevel: () => Promise.resolve(state.memory),
    notifyCutOffByClosing: vi.fn(),
    notifyNotStarted: vi.fn(),
    notifyStalled: vi.fn(),
    otherInstall: () => Promise.resolve(state.otherInstall),
    runAtClose: () => Promise.resolve(state.runAtClose),
    showChat: vi.fn(),
    readSchedule: (chatId) =>
      Promise.resolve(chats.find((chat) => chat.chatId === chatId)),
    startRun: (chatId, part) => {
      started.push({ chatId, part });
      state.lastRunOver.set(chatId, Date.now());
      state.stopped.delete(chatId);
      return Promise.resolve();
    },
    skipped: () => Promise.resolve(new Map(state.skipped)),
    syncWaitMs,
    takeOver: vi.fn(),
    tellMissedElsewhere: vi.fn(() => Promise.resolve(state.told)),
    unfinishedRunsChanged: vi.fn(),
    waitingRunsChanged: vi.fn(),
    runEnd: (_chatId, cutOff) => {
      checks.push(cutOff);
      const { refusal, verdict } = state;
      return Promise.resolve(verdict && { refusal, verdict });
    },
  };
  const created = createScheduler(deps);
  const scheduler: typeof created = {
    ...created,
    // The queue starts what it can on its own, which nothing waits for.
    start: async (...runs) => {
      await created.start(...runs);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
  const runs = () =>
    started.map(({ chatId, part }) => ({
      chatId,
      ...part,
      ...(part.due === undefined ? {} : { due: iso(part.due) }),
      ...(part.skipped ? { skipped: part.skipped.map(iso) } : {}),
    }));
  return { awake, checks, deps, runs, scheduler, state };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the scheduler", () => {
  it("starts a run at its run time, and holds the computer awake until the chat settles", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { awake, runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs()).toEqual([
      {
        by: "schedule",
        chatId: NEWS,
        due: "2026-12-07T13:00:00.000Z",
        name: "Every hour",
        timeZone: "America/New_York",
      },
    ]);
    expect(awake.held).toBe(1);
    await scheduler.settled(NEWS);
    expect(awake.held).toBe(0);
  });

  it("gives each run, a Run Now's included, what the schedule says a run does", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler } = harness({
      chats: [
        {
          chatId: NEWS,
          schedule: { ...HOURLY, instructions: "Read the front page." },
          setAt: at("00:00:00"),
        },
      ],
      lastRunDue: at("07:00:00"),
    });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(30_000);
    await scheduler.settled(NEWS);
    await scheduler.runNow(NEWS);
    expect(runs().map((run) => run.instructions)).toEqual([
      "Read the front page.",
      "Read the front page.",
    ]);
  });

  it("names a run by its date's own title, and others by the schedule's name", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler } = harness({
      chats: [
        {
          chatId: NEWS,
          schedule: {
            ...HOURLY,
            rule: {
              ...HOURLY.rule,
              recurrenceOverrides: {
                "2026-12-07T09:00": { title: "Panthers vs. Tampa Bay" },
              },
            },
          },
          setAt: at("00:00:00"),
        },
      ],
      lastRunDue: at("07:00:00"),
    });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(30_000);
    await scheduler.settled(NEWS);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(runs().map((run) => run.name)).toEqual([
      "Every hour",
      "Panthers vs. Tampa Bay",
    ]);
  });

  it("catches up only the latest run time missed, naming the ones before it", async () => {
    vi.setSystemTime(at("10:20:00"));
    const { runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    expect(runs()).toEqual([
      expect.objectContaining({
        due: "2026-12-07T15:00:00.000Z",
        skipped: ["2026-12-07T13:00:00.000Z", "2026-12-07T14:00:00.000Z"],
      }),
    ]);
  });

  it("doesn't catch up a run time more than 7 days old", async () => {
    vi.setSystemTime(Date.parse("2026-12-15T12:00:00-05:00"));
    const { runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    expect(runs()).toEqual([]);
  });

  it("starts only the latest of the run times that come while the chat works, naming the ones before it", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    state.working.add(NEWS);
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("90 minutes"));
    expect(runs()).toEqual([]);
    state.working.delete(NEWS);
    await vi.advanceTimersByTimeAsync(ms("5 minutes"));
    expect(runs()).toEqual([
      expect.objectContaining({
        due: "2026-12-07T14:00:00.000Z",
        skipped: ["2026-12-07T13:00:00.000Z"],
      }),
    ]);
  });

  it("skips a run time that comes while the run before it is under way, and names it in the next run", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    state.working.add(NEWS);
    for (let passed = 0; passed < 65; passed += 5) {
      await vi.advanceTimersByTimeAsync(ms("5 minutes"));
      scheduler.wrote(NEWS);
    }
    state.working.delete(NEWS);
    await scheduler.settled(NEWS);
    await vi.advanceTimersByTimeAsync(ms("5 minutes"));
    expect(runs()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(ms("1 hour"));
    expect(runs().at(-1)).toMatchObject({
      due: "2026-12-07T15:00:00.000Z",
      skipped: ["2026-12-07T14:00:00.000Z"],
    });
  });

  it.each([
    ["came while this computer worked", "working", false],
    ["was queued as this computer began working", "working", true],
    ["came while another computer worked", "workingElsewhere", false],
    ["was queued as another computer began working", "workingElsewhere", true],
  ] as const)(
    "starts a one-time run that %s in its chat once that turn is over",
    async (_, where, isQueued) => {
      vi.setSystemTime(at("07:59:30"));
      const once = {
        ...HOURLY,
        rule: { start: "2026-12-07T08:00:00", timeZone: "America/New_York" },
      };
      const { runs, scheduler, state } = harness({
        chats: [{ chatId: NEWS, schedule: once, setAt: at("00:00:00") }],
      });
      state.memory = isQueued ? "low" : "normal";
      await scheduler.start();
      if (isQueued) {
        await vi.advanceTimersByTimeAsync(60_000);
      }
      state[where].add(NEWS);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(7 * 60_000);
      expect(runs()).toEqual([]);
      state[where].delete(NEWS);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(runs()).toEqual([
        expect.objectContaining({ due: "2026-12-07T13:00:00.000Z" }),
      ]);
    },
  );

  it("starts nothing in a dark wake or while memory is low, then starts one chat a minute", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { runs, scheduler, state } = harness({
      chats: [
        { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        { chatId: PRICES, schedule: HOURLY, setAt: at("00:00:00") },
      ],
      lastRunDue: at("07:00:00"),
    });
    state.darkWake = true;
    await scheduler.start();
    expect(runs()).toEqual([]);
    state.darkWake = false;
    state.memory = "low";
    await scheduler.woke();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runs()).toEqual([]);
    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs().map((run) => run.chatId)).toEqual([NEWS]);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(runs().map((run) => run.chatId)).toEqual([NEWS]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runs().map((run) => run.chatId)).toEqual([NEWS, PRICES]);
  });

  it("starts runs one a minute once memory has been low for 10 minutes, and none while it is critical", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, runs, scheduler, state } = harness({
      chats: [
        { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        { chatId: PRICES, schedule: HOURLY, setAt: at("00:00:00") },
      ],
      lastRunDue: at("07:00:00"),
    });
    const log = vi.spyOn(deps, "log");
    state.memory = "critical";
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(runs()).toEqual([]);

    state.memory = "low";
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(runs().map((run) => run.chatId)).toEqual([NEWS]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs().map((run) => run.chatId)).toEqual([NEWS, PRICES]);
    expect(log.mock.calls.flat()).toEqual([
      "Holding scheduled runs: memory is critical",
      "Starting scheduled runs again after 26 minutes: memory is low",
    ]);
  });

  it("leaves a queued run whose chat another computer began working in for that chat's next run time, naming each it skips once", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("06:00:00") });
    state.memory = "critical";
    await scheduler.start();
    // The 9:00 comes while the 8:00 is still queued.
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    state.workingElsewhere.add(NEWS);
    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(runs()).toEqual([]);
    state.workingElsewhere.delete(NEWS);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs()).toEqual([
      expect.objectContaining({
        due: "2026-12-07T14:00:00.000Z",
        skipped: ["2026-12-07T12:00:00.000Z", "2026-12-07T13:00:00.000Z"],
      }),
    ]);
  });

  it("starts the next chat's run while the one before it still waits to start", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, scheduler } = harness({
      chats: [
        { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        { chatId: PRICES, schedule: HOURLY, setAt: at("00:00:00") },
      ],
      lastRunDue: at("07:00:00"),
    });
    const asked: ChatId[] = [];
    deps.startRun = (chatId) => {
      asked.push(chatId);
      return new Promise(() => undefined);
    };
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toEqual([NEWS, PRICES]);
  });

  it("runs nothing of a chat on its way to the Trash, and catches up its latest run time once put back", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    state.trashing.add(NEWS);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await scheduler.runNow(NEWS)).toBe(false);
    scheduler.chatRemoved(NEWS);
    state.trashing.delete(NEWS);
    await vi.advanceTimersByTimeAsync(ms("2 hours"));
    expect(runs()).toEqual([]);
    await scheduler.scheduleChanged(NEWS);
    await vi.advanceTimersByTimeAsync(0);
    expect(runs()).toEqual([
      {
        by: "schedule",
        chatId: NEWS,
        due: "2026-12-07T15:00:00.000Z",
        name: "Every hour",
        skipped: ["2026-12-07T13:00:00.000Z", "2026-12-07T14:00:00.000Z"],
        timeZone: "America/New_York",
      },
    ]);
  });

  it("skips run times that pass while paused, and doesn't catch them up after", async () => {
    vi.setSystemTime(at("07:30:00"));
    const paused = { ...HOURLY, paused: true };
    const chats = [{ chatId: NEWS, schedule: paused, setAt: at("00:00:00") }];
    const { runs, scheduler } = harness({ chats, lastRunDue: at("07:00:00") });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    chats[0] = { chatId: NEWS, schedule: HOURLY, setAt: Date.now() };
    await scheduler.scheduleChanged(NEWS);
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(runs()).toEqual([
      expect.objectContaining({ due: "2026-12-07T14:00:00.000Z" }),
    ]);
  });

  it("nudges a run that stalls at most 4 times, then tells the person", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
    });
    state.verdict = "stalled";
    await scheduler.start();
    for (let settles = 0; settles < 5; settles += 1) {
      await scheduler.settled(NEWS);
    }
    expect(runs().map((run) => run.nudge)).toEqual([undefined, 1, 2, 3, 4]);
    expect(deps.notifyStalled).toHaveBeenCalledWith(NEWS);
    expect(scheduler.isRunning(NEWS)).toBe(false);
  });

  it("tells the person at once of a run whose model request was refused, and why", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { awake, deps, runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
    });
    state.verdict = "stalled";
    state.refusal = "usage";
    await scheduler.start();
    await scheduler.settled(NEWS);
    expect(runs()).toHaveLength(1);
    expect(deps.notifyStalled).toHaveBeenCalledExactlyOnceWith(NEWS, "usage");
    expect(awake.held).toBe(0);
  });

  it.each([
    { cannotStart: "run", turns: 1 },
    { cannotStart: "nudge", turns: 2 },
  ])(
    "tells the person once of a run whose $cannotStart can't start",
    async ({ turns }) => {
      vi.setSystemTime(at("08:00:10"));
      const { awake, deps, runs, scheduler, state } = harness({
        lastRunDue: at("07:00:00"),
      });
      state.verdict = "stalled";
      const { startRun } = deps;
      deps.startRun = async (chatId, part) => {
        await startRun(chatId, part);
        if (runs().length === turns) {
          throw new Error("The chat has no model chosen");
        }
      };
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(0);
      // The chat settles on each turn, the failed one included.
      await scheduler.settled(NEWS);
      await scheduler.settled(NEWS);
      expect(runs()).toHaveLength(turns);
      expect(deps.notifyNotStarted).toHaveBeenCalledExactlyOnceWith(NEWS);
      expect(awake.held).toBe(0);
    },
  );

  it("says nothing of a run the person stopped while it waited to start", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, scheduler } = harness({ lastRunDue: at("07:00:00") });
    let fail = (_: Error): void => undefined;
    deps.startRun = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(0);
    await scheduler.settled(NEWS, "person");
    fail(new Error("The model could not be reached"));
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notifyNotStarted).not.toHaveBeenCalled();
  });

  it("nudges on a run a host process that ended cut off, counting the nudges it had", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { awake, runs, scheduler, state } = harness({
      lastRunDue: at("08:00:00"),
    });
    state.verdict = "stalled";
    state.lastRunPart = {
      by: "schedule",
      due: at("08:00:00"),
      name: "Every hour",
      nudge: 1,
      timeZone: "America/New_York",
    };
    await scheduler.start([{ chatId: NEWS, due: at("08:00:00") }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(runs()).toEqual([
      {
        by: "schedule",
        chatId: NEWS,
        due: "2026-12-07T13:00:00.000Z",
        name: "Every hour",
        nudge: 2,
        timeZone: "America/New_York",
      },
    ]);
    expect(awake.held).toBe(1);
  });

  it("ends a run a host process that ended cut off a second time, and tells the person", async () => {
    vi.setSystemTime(at("08:00:10"));
    const first = harness({ lastRunDue: at("08:00:00") });
    first.state.verdict = "stalled";
    first.state.lastRunPart = {
      by: "schedule",
      due: at("08:00:00"),
      name: "Every hour",
      timeZone: "America/New_York",
    };
    await first.scheduler.start([{ chatId: NEWS, due: at("08:00:00") }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.runs().map(({ nudge }) => nudge)).toEqual([1]);
    expect(first.deps.notifyStalled).not.toHaveBeenCalled();

    // What the first said was under way as it ended, for the one after it.
    const second = harness({ lastRunDue: at("08:00:00") });
    second.state.verdict = "stalled";
    second.state.lastRunPart = { ...first.state.lastRunPart, nudge: 1 };
    await second.scheduler.start(first.awake.runs);
    await vi.advanceTimersByTimeAsync(0);
    expect(second.runs()).toEqual([]);
    expect(second.awake.held).toBe(0);
    expect(second.deps.notifyStalled).toHaveBeenCalledExactlyOnceWith(NEWS);
  });

  it("lets go of a run a host process that ended cut off once it had finished", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { awake, runs, scheduler, state } = harness({
      lastRunDue: at("08:00:00"),
    });
    state.lastRunPart = {
      by: "schedule",
      due: at("08:00:00"),
      name: "Every hour",
      timeZone: "America/New_York",
    };
    await scheduler.start([{ chatId: NEWS, due: at("08:00:00") }]);
    await vi.advanceTimersByTimeAsync(0);
    expect([runs(), awake.held, scheduler.isRunning(NEWS)]).toEqual([
      [],
      0,
      false,
    ]);
  });

  it("catches up a run a host process that ended cut off before its turn began", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
    });
    state.verdict = "stalled";
    state.lastRunPart = {
      by: "schedule",
      due: at("07:00:00"),
      name: "Every hour",
      timeZone: "America/New_York",
    };
    await scheduler.start([{ chatId: NEWS, due: at("08:00:00") }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(runs()).toEqual([
      {
        by: "schedule",
        chatId: NEWS,
        due: "2026-12-07T13:00:00.000Z",
        name: "Every hour",
        timeZone: "America/New_York",
      },
    ]);
  });

  it("tells the check of a run a host process that ended cut off that it was, and its nudge's that it was not", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { checks, scheduler, state } = harness({
      lastRunDue: at("08:00:00"),
    });
    state.verdict = "stalled";
    state.lastRunPart = {
      by: "schedule",
      due: at("08:00:00"),
      name: "Every hour",
      timeZone: "America/New_York",
    };
    await scheduler.start([{ chatId: NEWS, due: at("08:00:00") }]);
    await vi.advanceTimersByTimeAsync(0);
    await scheduler.settled(NEWS);
    expect(checks).toEqual([true, false]);
  });

  describe("a run under way as the app closed", () => {
    const run = { chatId: NEWS, due: at("08:00:00") };
    const launched = (chats?: ScheduledChat[]) => {
      vi.setSystemTime(at("08:10:00"));
      return harness({
        ...(chats && { chats }),
        lastRunDue: run.due,
        launchedAt: at("08:10:00"),
      });
    };

    it.each([
      { left: "cutOff", tells: 1, verdict: "done" },
      { left: "answered", tells: 0, verdict: "stalled" },
      // Its reply is whole: the tasks it waited for ended with the app, or not.
      { left: "ended", tells: 1, verdict: "stalled" },
      { left: "ended", tells: 0, verdict: "done" },
      // Its message was never written, so its run time is one that was missed.
      { left: undefined, tells: 0, verdict: "stalled" },
    ] as const)(
      "left $left with a check of $verdict is told of $tells times, and starts nothing",
      async ({ left, tells, verdict }) => {
        const { deps, runs, scheduler, state } = launched();
        state.runAtClose = left;
        state.verdict = verdict;
        await scheduler.start([], [run]);
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        expect(deps.notifyCutOffByClosing).toHaveBeenCalledTimes(tells);
        expect(scheduler.isRunning(NEWS)).toBe(false);
        expect(runs()).toEqual([]);
      },
    );

    it("isn't told of once another computer runs its schedule", async () => {
      const { deps, scheduler } = launched([
        {
          chatId: NEWS,
          schedule: { ...HOURLY, runsOn: "dev_ELSEWHERE" as DeviceId },
          setAt: at("00:00:00"),
        },
      ]);
      await scheduler.start([], [run]);
      await vi.advanceTimersByTimeAsync(0);
      expect(deps.notifyCutOffByClosing).not.toHaveBeenCalled();
    });
  });

  it("lists the chat in the sidebar only when its run ended waiting on the person", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    await scheduler.settled(NEWS);
    expect(deps.showChat).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    state.verdict = "waiting";
    await scheduler.settled(NEWS);
    expect(deps.showChat).toHaveBeenCalledWith(NEWS);
  });

  it("interrupts a run that has written nothing for too long", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(HUNG_MS - 60_000);
    scheduler.wrote(NEWS);
    await vi.advanceTimersByTimeAsync(HUNG_MS - 60_000);
    expect(deps.interrupt).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(deps.interrupt).toHaveBeenCalledWith(NEWS);
    expect(deps.notifyStalled).toHaveBeenCalledExactlyOnceWith(NEWS);
  });

  it("ends a Run Now that writes nothing, with no run time left to set the timer", async () => {
    vi.setSystemTime(at("08:00:00"));
    const once: Schedule = {
      ...HOURLY,
      rule: { start: "2026-12-07T06:00:00", timeZone: "America/New_York" },
    };
    const { awake, deps, scheduler } = harness({
      chats: [{ chatId: NEWS, schedule: once, setAt: at("05:00:00") }],
      lastRunDue: at("06:00:00"),
    });
    await scheduler.start();
    expect(await scheduler.runNow(NEWS)).toBe(true);
    await vi.advanceTimersByTimeAsync(HUNG_MS + 2 * 60_000);
    // An interrupt by the app publishes no settling, so the run ends here.
    expect(deps.interrupt).toHaveBeenCalledWith(NEWS);
    expect(scheduler.isRunning(NEWS)).toBe(false);
    expect(awake.held).toBe(0);
  });

  it("starts one run when Run Now comes twice at once", async () => {
    vi.setSystemTime(at("08:30:00"));
    const { awake, runs, scheduler } = harness({ lastRunDue: at("08:00:00") });
    await scheduler.start();
    const started = await Promise.all([
      scheduler.runNow(NEWS),
      scheduler.runNow(NEWS),
    ]);
    expect(started.toSorted()).toEqual([false, true]);
    expect(runs()).toHaveLength(1);
    await scheduler.settled(NEWS);
    expect(awake.held).toBe(0);
  });

  it.each([
    ["waits its turn in the queue", "memory"],
    ["is owed behind another computer's turn", "workingElsewhere"],
  ] as const)(
    "starts the run that %s when the person presses Run Now, and no second one for its time",
    async (_, held) => {
      vi.setSystemTime(at("07:59:30"));
      const { runs, scheduler, state } = harness({
        lastRunDue: at("07:00:00"),
      });
      const isMemory = held === "memory";
      if (isMemory) {
        state.memory = "low";
      } else {
        state.workingElsewhere.add(NEWS);
      }
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(runs()).toEqual([]);

      expect(await scheduler.runNow(NEWS)).toBe(true);
      await scheduler.settled(NEWS);
      state.memory = "normal";
      state.workingElsewhere.clear();
      await vi.advanceTimersByTimeAsync(ms("30 minutes"));
      expect(runs()).toEqual([
        {
          by: "person",
          chatId: NEWS,
          due: "2026-12-07T13:00:00.000Z",
          name: "Every hour",
          timeZone: "America/New_York",
        },
      ]);
    },
  );

  it("starts one run when Run Now comes as the queue is about to start the chat's own", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
    });
    state.memory = "low";
    await scheduler.start();
    const isElsewhere = deps.isWorkingElsewhere;
    let answer: () => void = () => undefined;
    deps.isWorkingElsewhere = () =>
      new Promise((resolve) => {
        answer = () => {
          resolve(false);
        };
      });
    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(runs()).toEqual([]);
    const settleQueue = answer;
    deps.isWorkingElsewhere = isElsewhere;
    expect(await scheduler.runNow(NEWS)).toBe(true);
    settleQueue();
    await scheduler.settled(NEWS);
    await vi.advanceTimersByTimeAsync(ms("30 minutes"));
    expect(runs().map(({ by, due }) => ({ by, due }))).toEqual([
      { by: "person", due: "2026-12-07T13:00:00.000Z" },
    ]);
  });

  it("tells of no run another computer missed for a minute after a launch and after a sleep", async () => {
    vi.setSystemTime(at("08:30:00"));
    const { scheduler } = harness({
      chats: [ELSEWHERE],
      syncWaitMs: ms("1 minute"),
    });
    await scheduler.start();
    expect(await scheduler.unfinishedRuns()).toEqual([]);
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(await scheduler.unfinishedRuns()).toHaveLength(1);
    // The wall clock goes on through a sleep, and no timer fires in it.
    vi.setSystemTime(at("18:30:00"));
    await scheduler.woke();
    expect(await scheduler.unfinishedRuns()).toEqual([]);
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(await scheduler.unfinishedRuns()).toHaveLength(1);
  });

  it("runs once when asked where another computer runs the schedule, and none of its run times", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler } = harness({
      chats: [ELSEWHERE],
      lastRunDue: at("07:00:00"),
    });
    await scheduler.start();
    expect(await scheduler.runNow(NEWS)).toBe(true);
    await scheduler.settled(NEWS);
    await vi.advanceTimersByTimeAsync(ms("2 hours"));
    // For no run time, so the computer that runs it still runs each of its own.
    expect(runs()).toEqual([
      {
        by: "person",
        chatId: NEWS,
        name: "Every hour",
        timeZone: "America/New_York",
      },
    ]);
  });

  it.each([
    { due: undefined, nudged: [1] },
    { due: at("08:00:00"), nudged: [] },
  ])(
    "nudges on a run of another computer's schedule that a host process that ended cut off, only where the person started it here (due: $due)",
    async ({ due, nudged }) => {
      vi.setSystemTime(at("08:10:00"));
      const { runs, scheduler, state } = harness({ chats: [ELSEWHERE] });
      state.verdict = "stalled";
      state.lastRunPart = {
        by: due === undefined ? "person" : "schedule",
        ...(due !== undefined && { due }),
        name: "Every hour",
        timeZone: "America/New_York",
      };
      await scheduler.start([
        { chatId: NEWS, ...(due !== undefined && { due }) },
      ]);
      await vi.advanceTimersByTimeAsync(0);
      expect(runs().map((run) => run.nudge)).toEqual(nudged);
    },
  );

  it("runs only the run times after the move once another computer's schedule moves here", async () => {
    vi.setSystemTime(at("10:20:00"));
    const chats = [ELSEWHERE];
    // The other computer ran 7:00 and missed 8:00 to 10:00.
    const { runs, scheduler } = harness({ chats, lastRunDue: at("07:00:00") });
    await scheduler.start();
    chats[0] = { chatId: NEWS, schedule: HOURLY, setAt: Date.now() };
    await scheduler.scheduleChanged(NEWS);
    await vi.advanceTimersByTimeAsync(ms("45 minutes"));
    expect(runs().map(({ due }) => due)).toEqual(["2026-12-07T16:00:00.000Z"]);
  });

  it("takes over a schedule on another install of this computer once that one is left, and tells of none it missed", async () => {
    vi.setSystemTime(at("10:20:00"));
    const { deps, scheduler, state } = harness({ chats: [ELSEWHERE] });
    state.otherInstall = "running";
    await scheduler.start();
    expect(deps.takeOver).not.toHaveBeenCalled();
    expect(await scheduler.unfinishedRuns()).toEqual([]);
    state.otherInstall = "left";
    // The next look, with no run time due before it.
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(deps.takeOver).toHaveBeenCalledExactlyOnceWith(
      NEWS,
      ELSEWHERE.schedule.runsOn,
    );
  });

  it("tells the person of a run they started here of another computer's schedule that the app closed on", async () => {
    vi.setSystemTime(at("08:10:00"));
    const { deps, scheduler } = harness({ chats: [ELSEWHERE] });
    await scheduler.start([], [{ chatId: NEWS }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.notifyCutOffByClosing).toHaveBeenCalledExactlyOnceWith(NEWS);
  });

  it("drops a queued start once its schedule moved to another computer", async () => {
    vi.setSystemTime(at("08:00:10"));
    const chats = [{ chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") }];
    const { runs, scheduler, state } = harness({
      chats,
      lastRunDue: at("07:00:00"),
    });
    state.memory = "low";
    await scheduler.start();
    const elsewhere = { ...HOURLY, runsOn: "dev_3B8N6P2R" as DeviceId };
    chats[0] = { chatId: NEWS, schedule: elsewhere, setAt: Date.now() };
    await scheduler.scheduleChanged(NEWS);
    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs()).toEqual([]);
  });

  describe.each(["queued", "owed"] as const)(
    "a run %s as its schedule is changed",
    (held) => {
      const EDITED = {
        ...HOURLY,
        instructions: "Read the business page.",
        name: "Business news",
      };
      /** The 8:00 run waiting at 8:02, and the 7:00 before it skipped; `release` lets it start. */
      const waiting = async () => {
        vi.setSystemTime(at("08:00:10"));
        const chats = [
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ];
        const made = harness({ chats, lastRunDue: at("06:00:00") });
        if (held === "queued") {
          made.state.memory = "critical";
        } else {
          made.state.working.add(NEWS);
        }
        await made.scheduler.start();
        await vi.advanceTimersByTimeAsync(ms("2 minutes"));
        return {
          ...made,
          change: async (schedule: Schedule) => {
            chats[0] = { chatId: NEWS, schedule, setAt: Date.now() };
            await made.scheduler.scheduleChanged(NEWS);
          },
          release: async () => {
            made.state.memory = "normal";
            made.state.working.delete(NEWS);
            await vi.advanceTimersByTimeAsync(ms("3 minutes"));
            await made.scheduler.settled(NEWS);
            await vi.advanceTimersByTimeAsync(ms("30 minutes"));
          },
        };
      };
      const RUN = {
        by: "schedule",
        chatId: NEWS,
        due: "2026-12-07T13:00:00.000Z",
        instructions: "Read the business page.",
        name: "Business news",
        skipped: ["2026-12-07T12:00:00.000Z"],
        timeZone: "America/New_York",
      };

      it("starts once, by the schedule as last edited", async () => {
        const { change, release, runs, scheduler } = await waiting();
        await change({ ...HOURLY, name: "Morning news" });
        await vi.advanceTimersByTimeAsync(ms("1 minute"));
        // One date skipped, and one added that passed before the edit.
        await change({
          ...EDITED,
          rule: {
            ...HOURLY.rule,
            recurrenceOverrides: {
              "2026-12-07T08:01:00": {},
              "2026-12-07T15:00:00": { excluded: true },
            },
          },
        });
        expect(scheduler.waitingRuns()).toEqual([NEWS]);
        expect(await scheduler.hasRunOwed()).toBe(true);
        await release();
        expect(runs()).toEqual([RUN]);
      });

      it("is the one Run Now starts, by the schedule as edited", async () => {
        const { change, release, runs, scheduler, state } = await waiting();
        await change(EDITED);
        state.working.delete(NEWS);
        expect(await scheduler.runNow(NEWS)).toBe(true);
        await release();
        expect(runs()).toEqual([{ ...RUN, by: "person" }]);
      });

      it("is dropped once its time is no longer one of the rule's", async () => {
        const { change, release, runs } = await waiting();
        await change({
          ...EDITED,
          rule: {
            ...HOURLY.rule,
            recurrenceOverrides: { "2026-12-07T08:00:00": { excluded: true } },
          },
        });
        await release();
        expect(runs()).toEqual([]);
      });

      it.each([
        ["paused and resumed", true],
        ["paused and resumed before either was read", false],
      ])("is dropped once its schedule was %s", async (_, isPauseRead) => {
        const { change, release, runs } = await waiting();
        if (isPauseRead) {
          await change({ ...EDITED, paused: true });
        }
        await change(isPauseRead ? EDITED : { ...HOURLY });
        await release();
        expect(runs()).toEqual([]);
      });

      it("is dropped where another computer ran it since the edit", async () => {
        const { change, release, runs, state } = await waiting();
        await change(EDITED);
        state.lastRunDue.set(NEWS, at("08:00:00"));
        await release();
        expect(runs()).toEqual([]);
      });
    },
  );

  it("starts a queued run edited as its chat began working once that turn is over", async () => {
    vi.setSystemTime(at("08:00:10"));
    const chats = [{ chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") }];
    const { runs, scheduler, state } = harness({
      chats,
      lastRunDue: at("07:00:00"),
    });
    state.memory = "critical";
    await scheduler.start();
    const edited = { ...HOURLY, name: "Business news" };
    chats[0] = { chatId: NEWS, schedule: edited, setAt: Date.now() };
    await scheduler.scheduleChanged(NEWS);
    state.working.add(NEWS);
    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs()).toEqual([]);
    state.working.delete(NEWS);
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs()).toEqual([
      expect.objectContaining({
        due: "2026-12-07T13:00:00.000Z",
        name: "Business news",
      }),
    ]);
  });

  it.each(["look", "queue"] as const)(
    "starts a run once by a schedule edited while the %s reads its chat",
    async (reader) => {
      vi.setSystemTime(at("08:00:10"));
      const chats = [{ chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") }];
      const { deps, runs, scheduler, state } = harness({
        chats,
        lastRunDue: at("07:00:00"),
      });
      state.memory = "critical";
      if (reader === "queue") {
        await scheduler.start();
      }
      const isElsewhere = deps.isWorkingElsewhere;
      let answer: () => void = () => undefined;
      deps.isWorkingElsewhere = () =>
        new Promise((resolve) => {
          answer = () => {
            resolve(false);
          };
        });
      const starting = reader === "look" ? scheduler.start() : undefined;
      if (reader === "queue") {
        state.memory = "normal";
      }
      await vi.advanceTimersByTimeAsync(ms("30 seconds"));
      expect(runs()).toEqual([]);
      deps.isWorkingElsewhere = isElsewhere;
      const edited = { ...HOURLY, name: "Business news" };
      chats[0] = { chatId: NEWS, schedule: edited, setAt: Date.now() };
      const changed = scheduler.scheduleChanged(NEWS);
      await vi.advanceTimersByTimeAsync(0);
      answer();
      await starting;
      await changed;
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      await scheduler.settled(NEWS);
      await vi.advanceTimersByTimeAsync(ms("30 minutes"));
      expect(runs().map(({ due, name }) => ({ due, name }))).toEqual([
        { due: "2026-12-07T13:00:00.000Z", name: "Business news" },
      ]);
    },
  );

  it("owes a run from its run time until it is over, whatever it waits for", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    const owed = () => scheduler.hasRunOwed();
    state.workingElsewhere.add(NEWS);
    await scheduler.start();
    expect(await owed()).toBe(false);

    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(await owed()).toBe(true);

    state.memory = "critical";
    state.workingElsewhere.delete(NEWS);
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs()).toEqual([]);
    expect(await owed()).toBe(true);

    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(runs()).toHaveLength(1);
    expect(await owed()).toBe(true);
    await scheduler.settled(NEWS);
    expect(await owed()).toBe(false);
  });

  it("lists a one-off as waiting from its time until it starts, queued or owed, and tells of each change", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { deps, scheduler, state } = harness({
      chats: [
        {
          chatId: NEWS,
          schedule: {
            ...HOURLY,
            rule: {
              start: "2026-12-07T08:00:00",
              timeZone: "America/New_York",
            },
          },
          setAt: at("00:00:00"),
        },
      ],
    });
    /** What was waiting each time it was told of a change, repeats left out. */
    const told: ChatId[][] = [];
    deps.waitingRunsChanged = () => {
      const waiting = scheduler.waitingRuns();
      if (waiting.join() !== told.at(-1)?.join()) {
        told.push(waiting);
      }
    };
    state.workingElsewhere.add(NEWS);
    await scheduler.start();
    expect(told).toEqual([[]]);
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(told).toEqual([[], [NEWS]]);

    state.memory = "critical";
    state.workingElsewhere.clear();
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(scheduler.waitingRuns()).toEqual([NEWS]);

    state.memory = "normal";
    await vi.advanceTimersByTimeAsync(ms("1 minute"));
    expect(scheduler.isRunning(NEWS)).toBe(true);
    expect(scheduler.waitingRuns()).toEqual([]);
  });

  it("lists a missed one-off the person asked for as waiting until it starts, and no longer once skipped", async () => {
    vi.setSystemTime(at("08:20:00"));
    const { scheduler, state } = harness({
      launchedAt: at("08:10:00"),
      chats: [NEWS, PRICES].map((chatId) => ({
        chatId,
        schedule: {
          ...HOURLY,
          rule: { start: "2026-12-07T08:00:00", timeZone: "America/New_York" },
        },
        setAt: at("00:00:00"),
      })),
    });
    state.memory = "critical";
    await scheduler.start();
    expect(scheduler.waitingRuns()).toEqual([]);
    await scheduler.runMissed([NEWS, PRICES]);
    expect(scheduler.waitingRuns()).toEqual([NEWS, PRICES]);
    await scheduler.skipUnfinished([NEWS]);
    expect(scheduler.waitingRuns()).toEqual([PRICES]);
  });

  describe.each(["sleep", "restart"] as const)(
    "a run time missed over a %s with the app open",
    (missedOver) => {
      const SYNC_WAIT_MS = 30_000;
      /** This computer back at 8:20, with the 8:00 run owed. */
      const back = async (chats: ScheduledChat[]) => {
        const made = harness({
          chats,
          lastRunDue: at("07:00:00"),
          syncWaitMs: SYNC_WAIT_MS,
        });
        if (missedOver === "sleep") {
          vi.setSystemTime(at("07:30:00"));
          await made.scheduler.start();
          await vi.advanceTimersByTimeAsync(ms("2 minutes"));
          vi.setSystemTime(at("08:20:00"));
          // The queue's own timer can come before the wake does.
          await vi.advanceTimersByTimeAsync(0);
          await made.scheduler.woke();
        } else {
          vi.setSystemTime(at("08:20:00"));
          await made.scheduler.start();
        }
        return made;
      };

      it("isn't run once a pause made on another computer meanwhile arrives", async () => {
        const chats = [
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ];
        const { runs, scheduler } = await back(chats);
        await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS - 1000);
        chats[0] = {
          chatId: NEWS,
          schedule: { ...HOURLY, paused: true },
          setAt: at("07:45:00"),
        };
        await scheduler.scheduleChanged(NEWS);
        await vi.advanceTimersByTimeAsync(ms("5 minutes"));
        expect(runs()).toEqual([]);
      });

      it("isn't run once a skip made on another computer meanwhile arrives", async () => {
        const { runs, scheduler, state } = await back([
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ]);
        await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS - 1000);
        state.skipped.set(NEWS, at("08:05:00"));
        await vi.advanceTimersByTimeAsync(ms("5 minutes"));
        expect(runs()).toEqual([]);
        expect(await scheduler.hasRunOwed()).toBe(false);
        await vi.advanceTimersByTimeAsync(ms("40 minutes"));
        expect(runs()).toEqual([
          expect.objectContaining({ due: "2026-12-07T14:00:00.000Z" }),
        ]);
      });

      it("isn't run once a run started on another computer since then arrives", async () => {
        const { runs, scheduler, state } = await back([
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ]);
        await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS - 1000);
        state.lastRunDue.set(NEWS, at("08:10:00"));
        expect(await scheduler.hasRunOwed()).toBe(true);
        await vi.advanceTimersByTimeAsync(ms("5 minutes"));
        expect(runs()).toEqual([]);
        expect(await scheduler.hasRunOwed()).toBe(false);
        await vi.advanceTimersByTimeAsync(ms("40 minutes"));
        expect(runs()).toEqual([
          expect.objectContaining({ due: "2026-12-07T14:00:00.000Z" }),
        ]);
      });

      it("is run once the wait is over with nothing changed", async () => {
        const { runs } = await back([
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ]);
        await vi.advanceTimersByTimeAsync(SYNC_WAIT_MS);
        expect(runs()).toEqual([
          expect.objectContaining({ due: "2026-12-07T13:00:00.000Z" }),
        ]);
      });
    },
  );

  describe("runs missed while the app was closed", () => {
    const missed = async (scheduler: ReturnType<typeof createScheduler>) =>
      (await scheduler.unfinishedRuns()).map(({ first, last, ...chat }) => ({
        ...chat,
        first: iso(first),
        last: iso(last),
      }));

    it.each([
      { lastRunDue: at("07:00:00"), said: "one", start: at("08:20:00") },
      { lastRunDue: at("05:00:00"), said: "several", start: at("08:20:00") },
    ])(
      "starts nothing for $said, then runs the next one on time",
      async ({ lastRunDue, start }) => {
        vi.setSystemTime(start);
        const { runs, scheduler } = harness({
          lastRunDue,
          launchedAt: start,
          syncWaitMs: undefined,
        });
        await scheduler.start();
        await vi.advanceTimersByTimeAsync(ms("39 minutes"));
        expect(runs()).toEqual([]);
        expect(await missed(scheduler)).toEqual([
          {
            chatId: NEWS,
            first: iso(lastRunDue + ms("1 hour")),
            last: "2026-12-07T13:00:00.000Z",
            reason: "appClosed",
          },
        ]);
        await vi.advanceTimersByTimeAsync(ms("1 minute"));
        expect(runs()).toEqual([
          expect.objectContaining({
            by: "schedule",
            due: "2026-12-07T14:00:00.000Z",
          }),
        ]);
        expect(await missed(scheduler)).toEqual([]);
      },
    );

    it("catches up only what passed since the app opened when the host process starts again", async () => {
      // Opened at 8:20 with the 8:00 run missed; the host was gone at 9:00.
      vi.setSystemTime(at("09:10:00"));
      const { runs, scheduler } = harness({
        lastRunDue: at("07:00:00"),
        launchedAt: at("08:20:00"),
      });
      await scheduler.start();
      expect(runs()).toEqual([
        {
          by: "schedule",
          chatId: NEWS,
          due: "2026-12-07T14:00:00.000Z",
          name: "Every hour",
          timeZone: "America/New_York",
        },
      ]);
    });

    it.each([
      { rule: { start: "2026-12-07T08:00:00" }, when: "a one-off's only run" },
      {
        rule: {
          recurrenceRules: [{ frequency: "monthly" as const }],
          start: "2026-12-07T08:00:00",
        },
        when: "a monthly run",
      },
    ])("tells of $when missed three weeks ago", async ({ rule }) => {
      const now = at("08:20:00") + ms("21 days");
      vi.setSystemTime(now);
      const { runs, scheduler } = harness({
        chats: [
          {
            chatId: NEWS,
            schedule: {
              ...HOURLY,
              rule: { ...rule, timeZone: "America/New_York" },
            },
            setAt: at("00:00:00"),
          },
        ],
        launchedAt: now,
      });
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(ms("5 minutes"));
      expect(runs()).toEqual([]);
      expect(await missed(scheduler)).toEqual([
        expect.objectContaining({ last: "2026-12-07T13:00:00.000Z" }),
      ]);
    });

    it("names none for a paused chat", async () => {
      vi.setSystemTime(at("08:20:00"));
      const { scheduler } = harness({
        chats: [
          {
            chatId: NEWS,
            schedule: { ...HOURLY, paused: true },
            setAt: at("00:00:00"),
          },
        ],
        lastRunDue: at("07:00:00"),
        launchedAt: at("08:20:00"),
      });
      await scheduler.start();
      expect(await missed(scheduler)).toEqual([]);
    });

    it("names none for a chat the person ran since, and runs it no second time", async () => {
      vi.setSystemTime(at("08:20:00"));
      const { runs, scheduler } = harness({
        lastRunDue: at("07:00:00"),
        launchedAt: at("08:20:00"),
      });
      await scheduler.start();
      expect(await missed(scheduler)).toHaveLength(1);
      await scheduler.runNow(NEWS);
      expect(await missed(scheduler)).toEqual([
        expect.objectContaining({ progress: "running" }),
      ]);
      await scheduler.settled(NEWS);
      expect(await missed(scheduler)).toEqual([]);
      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      expect(runs()).toHaveLength(1);
    });

    it("runs each chat once, a minute apart and as the person's, however often it is asked for", async () => {
      vi.setSystemTime(at("08:20:00"));
      const { runs, scheduler } = harness({
        chats: [NEWS, PRICES].map((chatId) => ({
          chatId,
          schedule: HOURLY,
          setAt: at("00:00:00"),
        })),
        lastRunDue: at("05:00:00"),
        launchedAt: at("08:20:00"),
        syncWaitMs: ms("1 minute"),
      });
      await scheduler.start();
      await scheduler.runMissed([NEWS, PRICES]);
      await vi.advanceTimersByTimeAsync(0);
      // At once, with the wait after a launch still on.
      expect(runs()).toEqual([
        {
          by: "person",
          chatId: NEWS,
          name: "Every hour",
          timeZone: "America/New_York",
        },
      ]);
      expect(await missed(scheduler)).toEqual([
        expect.objectContaining({ chatId: NEWS, progress: "running" }),
        expect.objectContaining({ chatId: PRICES, progress: "starting" }),
      ]);
      await scheduler.runMissed([PRICES]);
      await scheduler.settled(NEWS);
      await vi.advanceTimersByTimeAsync(ms("5 minutes"));
      expect(runs().map(({ by, chatId }) => [chatId, by])).toEqual([
        [NEWS, "person"],
        [PRICES, "person"],
      ]);
    });

    it.each([
      {
        archived: { from: at("05:30:00"), to: at("08:10:00") },
        times: [],
        when: "it was all along",
      },
      {
        archived: { from: at("07:30:00"), to: at("08:10:00") },
        times: [{ first: iso(at("06:00:00")), last: iso(at("07:00:00")) }],
        when: "runs were missed before",
      },
      {
        archived: { from: at("08:25:00"), to: at("08:26:00") },
        times: [{ first: iso(at("06:00:00")), last: iso(at("08:00:00")) }],
        when: "it was archived and unarchived since the launch",
      },
    ])(
      "counts none from while the chat was archived, where $when",
      async ({ archived, times }) => {
        vi.setSystemTime(at("08:30:00"));
        const chats = [
          {
            archivedSpans: [archived],
            chatId: NEWS,
            schedule: HOURLY,
            setAt: at("00:00:00"),
          },
        ];
        const { scheduler } = harness({
          chats,
          lastRunDue: at("05:00:00"),
          launchedAt: at("08:20:00"),
        });
        await scheduler.start();
        expect(await missed(scheduler)).toMatchObject(times);
      },
    );

    it("still asks of a missed run while the schedule's own next one waits to start", async () => {
      vi.setSystemTime(at("07:59:00"));
      const { runs, scheduler, state } = harness({
        lastRunDue: at("06:00:00"),
        launchedAt: at("07:59:00"),
      });
      state.memory = "critical";
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      const [row] = await scheduler.unfinishedRuns();
      expect(row).toMatchObject({ chatId: NEWS, reason: "appClosed" });
      expect(row).not.toHaveProperty("progress");
      // What it says of the run queued is so: skipping the missed one leaves it.
      await scheduler.skipUnfinished([NEWS]);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(runs()).toHaveLength(1);
    });

    it("goes ahead of the runs no one asked for", async () => {
      vi.setSystemTime(at("08:59:00"));
      const { runs, scheduler, state } = harness({
        chats: [
          { chatId: PRICES, schedule: HOURLY, setAt: at("08:30:00") },
          { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        ],
        launchedAt: at("08:59:00"),
      });
      state.memory = "critical";
      state.lastRunOver.set(NEWS, at("07:00:00"));
      await scheduler.start();
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      await scheduler.runMissed([NEWS]);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(runs().map(({ by, chatId }) => [chatId, by])).toEqual([
        [NEWS, "person"],
      ]);
    });

    describe("a run time that comes while a run asked for waits its turn", () => {
      /** The 8:00 run of NEWS, come while the run asked for in place of its 7:00 one is held. */
      async function heldAtEight() {
        vi.setSystemTime(at("07:59:00"));
        const made = harness({
          lastRunDue: at("06:00:00"),
          launchedAt: at("07:59:00"),
        });
        await made.scheduler.start();
        made.state.memory = "critical";
        await made.scheduler.runMissed([NEWS]);
        await vi.advanceTimersByTimeAsync(ms("2 minutes"));
        return made;
      }

      it("runs once the one asked for is skipped", async () => {
        const { runs, scheduler, state } = await heldAtEight();
        await scheduler.skipUnfinished([NEWS]);
        state.memory = "normal";
        await vi.advanceTimersByTimeAsync(ms("2 minutes"));
        expect(runs()).toEqual([
          expect.objectContaining({
            by: "schedule",
            due: "2026-12-07T13:00:00.000Z",
          }),
        ]);
      });

      it("is skipped once the one asked for starts, however soon that ends", async () => {
        const { runs, scheduler, state } = await heldAtEight();
        state.memory = "normal";
        while (runs().length === 0) {
          await vi.advanceTimersByTimeAsync(ms("1 second"));
        }
        await scheduler.settled(NEWS);
        await vi.advanceTimersByTimeAsync(ms("30 minutes"));
        expect(runs().map(({ by }) => by)).toEqual(["person"]);
        await vi.advanceTimersByTimeAsync(ms("30 minutes"));
        expect(runs()[1]).toMatchObject({
          by: "schedule",
          due: "2026-12-07T14:00:00.000Z",
          skipped: ["2026-12-07T13:00:00.000Z"],
        });
      });
    });

    it("drops a run asked for whose chat ran while it waited its turn", async () => {
      vi.setSystemTime(at("08:20:00"));
      const { runs, scheduler, state } = harness({
        lastRunDue: at("07:00:00"),
        launchedAt: at("08:20:00"),
      });
      await scheduler.start();
      state.memory = "low";
      await scheduler.runMissed([NEWS]);
      await scheduler.runNow(NEWS);
      await scheduler.settled(NEWS);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      expect(runs()).toHaveLength(1);
    });
  });

  it.each(["working", "workingElsewhere"] as const)(
    "waits to start a run the person asked for while its chat is %s, and starts the others meanwhile",
    async (where) => {
      vi.setSystemTime(at("08:20:00"));
      const { runs, scheduler, state } = harness({
        chats: [NEWS, PRICES].map((chatId) => ({
          chatId,
          schedule: HOURLY,
          setAt: at("00:00:00"),
        })),
        lastRunDue: at("07:00:00"),
        launchedAt: at("08:20:00"),
      });
      await scheduler.start();
      state.memory = "critical";
      await scheduler.runMissed([NEWS, PRICES]);
      state[where].add(NEWS);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("3 minutes"));
      expect(runs().map(({ chatId }) => chatId)).toEqual([PRICES]);

      state[where].delete(NEWS);
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(runs().map(({ chatId }) => chatId)).toEqual([PRICES, NEWS]);
    },
  );

  describe("a run that stopped short", () => {
    const STOPPED = at("08:02:00");
    /** The 8:00 run, cut off at 8:02 as the app closed, and the app open again at 8:20. */
    async function cutOff(stopped: Partial<StoppedRun> = {}) {
      vi.setSystemTime(at("08:20:00"));
      const made = harness({
        lastRunDue: STOPPED,
        launchedAt: at("08:20:00"),
      });
      made.state.stopped.set(NEWS, {
        at: STOPPED,
        partway: true,
        reason: "cutOff",
        ...stopped,
      });
      made.state.lastRunPart = {
        by: "schedule",
        due: at("08:00:00"),
        name: "Every hour",
        timeZone: "America/New_York",
      };
      await made.scheduler.start();
      return made;
    }
    const waiting = {
      chatId: NEWS,
      first: STOPPED,
      last: STOPPED,
      partway: true,
      reason: "cutOff",
    };

    it("starts nothing by itself, and carries on once the person asks", async () => {
      const { runs, scheduler } = await cutOff();
      await vi.advanceTimersByTimeAsync(ms("30 minutes"));
      expect(runs()).toEqual([]);
      expect(await scheduler.unfinishedRuns()).toEqual([waiting]);

      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(0);
      expect(runs()).toEqual([
        expect.objectContaining({
          by: "person",
          due: "2026-12-07T13:00:00.000Z",
          nudge: 1,
        }),
      ]);
    });

    it.each([
      { nudges: [1], turn: "a turn of its own" },
      { nudges: [], turn: "a reply to the person" },
    ])("starts $nudges after $turn", async ({ nudges, turn }) => {
      const { runs, scheduler, state } = await cutOff();
      state.memory = "critical";
      await scheduler.runMissed([NEWS]);
      state.working.add(NEWS);
      scheduler.wrote(NEWS);
      if (turn === "a reply to the person") {
        state.stopped.delete(NEWS);
      }
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      // The list read meanwhile finds a chat at work, with no run that stopped.
      expect(await scheduler.unfinishedRuns()).toEqual([]);
      state.working.delete(NEWS);
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      expect(runs().map(({ nudge }) => nudge)).toEqual(nudges);
    });

    it("starts over where it did nothing before it was refused", async () => {
      const { runs, scheduler } = await cutOff({
        partway: undefined,
        reason: "refused",
        refusal: "usage",
      });
      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(0);
      expect(runs()).toEqual([
        {
          by: "person",
          chatId: NEWS,
          name: "Every hour",
          timeZone: "America/New_York",
        },
      ]);
    });

    it("stays while its run is under way and asks the person, then goes", async () => {
      const { scheduler, state } = await cutOff();
      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(0);
      expect(await scheduler.unfinishedRuns()).toEqual([
        { ...waiting, progress: "running" },
      ]);
      state.verdict = "waiting";
      state.asking.add(NEWS);
      await scheduler.settled(NEWS);
      expect(await scheduler.unfinishedRuns()).toEqual([
        { ...waiting, progress: "asking" },
      ]);
      state.asking.delete(NEWS);
      await scheduler.settled(NEWS);
      expect(await scheduler.unfinishedRuns()).toEqual([]);
    });

    it("comes back with why, where the run asked for stops short too", async () => {
      const { scheduler, state } = await cutOff();
      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(0);
      state.verdict = "stalled";
      state.refusal = "usage";
      state.stopped.set(NEWS, {
        at: at("08:21:00"),
        reason: "refused",
        refusal: "usage",
      });
      await scheduler.settled(NEWS);
      expect(await scheduler.unfinishedRuns()).toEqual([
        expect.objectContaining({ reason: "refused", refusal: "usage" }),
      ]);
    });

    it("goes once skipped, taking back its start, and tells of a later one", async () => {
      const { runs, scheduler, state } = await cutOff();
      state.memory = "critical";
      await scheduler.runMissed([NEWS]);
      await scheduler.skipUnfinished([NEWS]);
      expect(await scheduler.unfinishedRuns()).toEqual([]);

      state.stopped.set(NEWS, { at: at("08:30:00"), reason: "failed" });
      scheduler.wrote(NEWS);
      expect(await scheduler.unfinishedRuns()).toHaveLength(1);
      state.memory = "normal";
      await vi.advanceTimersByTimeAsync(ms("5 minutes"));
      expect(runs()).toEqual([]);
    });
  });

  it.each([
    { schedule: ELSEWHERE.schedule, what: "a run another computer missed" },
    {
      schedule: {
        ...HOURLY,
        rule: { start: "2026-12-07T08:00:00", timeZone: "America/New_York" },
      },
      what: "a run that stopped",
    },
  ])(
    "lists nothing of a chat another computer is at work in, then $what once that is over",
    async ({ schedule }) => {
      vi.setSystemTime(at("09:20:00"));
      const { deps, runs, scheduler, state } = harness({
        chats: [{ chatId: NEWS, schedule, setAt: at("00:00:00") }],
        lastRunDue: at("08:00:00"),
      });
      state.stopped.set(NEWS, { at: at("09:19:00"), reason: "cutOff" });
      state.lastRunOver.set(NEWS, at("08:30:00"));
      state.workingElsewhere.add(NEWS);
      await scheduler.start();
      expect(await scheduler.unfinishedRuns()).toEqual([]);
      await scheduler.runMissed([NEWS]);
      await vi.advanceTimersByTimeAsync(ms("10 minutes"));
      expect(await scheduler.unfinishedRuns()).toEqual([]);

      // Its computer goes quiet, and nothing is written to say so.
      vi.mocked(deps.unfinishedRunsChanged).mockClear();
      state.workingElsewhere.delete(NEWS);
      await vi.advanceTimersByTimeAsync(ms("1 minute"));
      expect(deps.unfinishedRunsChanged).toHaveBeenCalled();
      expect(await scheduler.unfinishedRuns()).toHaveLength(1);
      expect(runs()).toEqual([]);
    },
  );

  it("tells of a one-off another computer missed once its 15 minutes are up", async () => {
    vi.setSystemTime(at("07:59:00"));
    const { deps, scheduler, state } = harness({
      chats: [
        {
          ...ELSEWHERE,
          schedule: {
            ...ELSEWHERE.schedule,
            rule: {
              start: "2026-12-07T08:00:00",
              timeZone: "America/New_York",
            },
          },
        },
      ],
      syncWaitMs: ms("1 minute"),
    });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("15 minutes"));
    expect(await scheduler.unfinishedRuns()).toEqual([]);
    vi.mocked(deps.unfinishedRunsChanged).mockClear();
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(deps.unfinishedRunsChanged).toHaveBeenCalled();
    expect(await scheduler.unfinishedRuns()).toEqual([
      {
        chatId: NEWS,
        first: at("08:00:00"),
        last: at("08:00:00"),
        missed: 1,
        reason: "otherComputer",
      },
    ]);

    // No schedule has a run left, so nothing looks again, which is no sleep.
    await vi.advanceTimersByTimeAsync(ms("10 minutes"));
    expect(await scheduler.unfinishedRuns()).toHaveLength(1);
    await scheduler.skipUnfinished([NEWS]);
    expect(state.skipped.has(NEWS)).toBe(true);
  });

  it("tells of a run another computer missed, asking each minute until it is told and no more after", async () => {
    vi.setSystemTime(at("07:50:00"));
    const { deps, scheduler, state } = harness({ chats: [ELSEWHERE_ONCE] });
    const asked = vi.mocked(deps.tellMissedElsewhere);
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("20 minutes"));
    expect(asked).not.toHaveBeenCalled();

    state.told = "later";
    await vi.advanceTimersByTimeAsync(ms("10 minutes"));
    expect(asked.mock.calls.length).toBeGreaterThan(2);
    expect(asked).toHaveBeenLastCalledWith(
      NEWS,
      { first: at("08:00:00"), last: at("08:00:00") },
      ELSEWHERE.schedule.runsOn,
    );

    state.told = "done";
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    asked.mockClear();
    await vi.advanceTimersByTimeAsync(ms("10 minutes"));
    expect(asked).not.toHaveBeenCalled();
  });

  it("tells of no run another computer missed over a day ago", async () => {
    vi.setSystemTime(at("08:30:00") + ms("2 days"));
    const { deps, scheduler } = harness({ chats: [ELSEWHERE_ONCE] });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("5 minutes"));
    expect(await scheduler.unfinishedRuns()).toHaveLength(1);
    expect(deps.tellMissedElsewhere).not.toHaveBeenCalled();
  });

  it("waits for changes to arrive after a sleep that came while a start waited its turn", async () => {
    vi.setSystemTime(at("07:58:00"));
    const { runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
      syncWaitMs: 30_000,
    });
    state.memory = "low";
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("3 minutes"));
    state.memory = "normal";
    vi.setSystemTime(at("08:40:00"));
    // Past the queue's next look, which comes before the scheduler's own.
    await vi.advanceTimersByTimeAsync(45_000);
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs()).toHaveLength(1);
  });

  it("ends a run the person stopped without nudging it", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    state.verdict = "stalled";
    await scheduler.start();
    await scheduler.settled(NEWS, "person");
    expect(runs()).toHaveLength(1);
    expect(scheduler.isRunning(NEWS)).toBe(false);
  });

  it("keeps timing a schedule whose setting couldn't be read", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { deps, runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    deps.readSchedule = () => Promise.reject(new Error("unreadable"));
    await scheduler.scheduleChanged(NEWS);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(runs()).toEqual([
      expect.objectContaining({ due: "2026-12-07T13:00:00.000Z" }),
    ]);
  });

  it("starts no run for a time owed behind another computer's turn that was a run started after it", async () => {
    vi.setSystemTime(at("07:59:30"));
    const { runs, scheduler, state } = harness({ lastRunDue: at("07:00:00") });
    state.workingElsewhere.add(NEWS);
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(ms("5 minutes"));
    state.lastRunDue.set(NEWS, at("08:02:00"));
    state.workingElsewhere.delete(NEWS);
    await vi.advanceTimersByTimeAsync(ms("30 minutes"));
    expect(runs()).toEqual([]);
  });

  it("catches up a chat once its last run can be read, and the others meanwhile", async () => {
    vi.setSystemTime(at("08:00:10"));
    const { deps, runs, scheduler } = harness({
      chats: [
        { chatId: NEWS, schedule: HOURLY, setAt: at("00:00:00") },
        { chatId: PRICES, schedule: HOURLY, setAt: at("00:00:00") },
      ],
      lastRunDue: at("07:00:00"),
    });
    const read = deps.lastRunDue;
    deps.lastRunDue = (chatId) =>
      chatId === NEWS ? Promise.reject(new Error("unreadable")) : read(chatId);
    await scheduler.start();
    expect(runs().map((run) => run.chatId)).toEqual([PRICES]);
    deps.lastRunDue = read;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs().map((run) => [run.chatId, run.due])).toEqual([
      [PRICES, "2026-12-07T13:00:00.000Z"],
      [NEWS, "2026-12-07T13:00:00.000Z"],
    ]);
  });

  it("keeps a run under way through a sleep, and still ends one that writes nothing after", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, scheduler } = harness({ lastRunDue: at("07:00:00") });
    await scheduler.start();
    expect(scheduler.isRunning(NEWS)).toBe(true);
    vi.setSystemTime(at("08:40:00"));
    await scheduler.woke();
    expect(deps.interrupt).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(HUNG_MS + ms("1 minute"));
    expect(deps.interrupt).toHaveBeenCalledWith(NEWS);
  });

  it("starts the next run within a minute after the clock is set back", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { runs, scheduler } = harness({
      chats: [NEWS, PRICES].map((chatId) => ({
        chatId,
        schedule: HOURLY,
        setAt: at("00:00:00"),
      })),
      lastRunDue: at("07:00:00"),
    });
    await scheduler.start();
    expect(runs()).toHaveLength(1);
    vi.setSystemTime(at("02:00:00"));
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs().map(({ chatId }) => chatId)).toEqual([NEWS, PRICES]);
  });

  it("runs a one-time schedule whose time comes partway through a look", async () => {
    vi.setSystemTime(at("08:59:59.999"));
    const { deps, runs, scheduler } = harness({
      chats: [
        {
          chatId: NEWS,
          schedule: {
            ...HOURLY,
            rule: {
              start: "2026-12-07T09:00:00",
              timeZone: "America/New_York",
            },
          },
          setAt: at("00:00:00"),
        },
      ],
    });
    // The first look reads the clock before the chat, and its reading takes 2 ms.
    vi.spyOn(deps, "isWorking").mockImplementationOnce(() => {
      vi.setSystemTime(at("09:00:00.001"));
      return Promise.resolve(false);
    });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runs()).toEqual([
      expect.objectContaining({ due: "2026-12-07T14:00:00.000Z" }),
    ]);
  });

  it("tries a run time again when whether its chat works can't be read, and runs the others meanwhile", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, runs, scheduler } = harness({
      chats: [NEWS, PRICES].map((chatId) => ({
        chatId,
        schedule: HOURLY,
        setAt: at("00:00:00"),
      })),
      lastRunDue: at("07:00:00"),
    });
    let unreadable = true;
    deps.isWorking = (chatId) =>
      unreadable && chatId === NEWS
        ? Promise.reject(new Error("EIO"))
        : Promise.resolve(false);
    await scheduler.start();
    expect(runs().map(({ chatId }) => chatId)).toEqual([PRICES]);
    unreadable = false;
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs().map(({ chatId }) => chatId)).toEqual([PRICES, NEWS]);
  });

  it("doesn't nudge a run whose chat went while its check was read", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    let answer: (verdict: RunVerdict) => void = () => undefined;
    deps.runEnd = () =>
      new Promise((resolve) => {
        answer = (verdict) => {
          resolve({ verdict });
        };
      });
    await scheduler.start();
    const settling = scheduler.settled(NEWS);
    scheduler.chatRemoved(NEWS);
    answer("stalled");
    await settling;
    expect(runs()).toHaveLength(1);
  });

  it("tries a last run time again until its chat can be read", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, runs, scheduler } = harness({
      chats: [
        {
          chatId: NEWS,
          schedule: {
            ...HOURLY,
            rule: {
              start: "2026-12-07T08:00:00",
              timeZone: "America/New_York",
            },
          },
          setAt: at("00:00:00"),
        },
      ],
    });
    const read = deps.isWorking;
    deps.isWorking = () => Promise.reject(new Error("EIO"));
    await scheduler.start();
    expect(runs()).toEqual([]);
    deps.isWorking = read;
    await vi.advanceTimersByTimeAsync(ms("2 minutes"));
    expect(runs()).toHaveLength(1);
  });

  it("doesn't nudge a chat the person got working while its run was checked", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, runs, scheduler, state } = harness({
      lastRunDue: at("07:00:00"),
    });
    await scheduler.start();
    deps.runEnd = () => {
      state.working.add(NEWS);
      return Promise.resolve({ verdict: "stalled" });
    };
    await scheduler.settled(NEWS);
    expect(runs()).toHaveLength(1);
    expect(scheduler.isRunning(NEWS)).toBe(true);
  });

  it("leaves a run to its latest check when its chat settles again during one", async () => {
    vi.setSystemTime(at("08:00:00"));
    const { deps, runs, scheduler } = harness({ lastRunDue: at("07:00:00") });
    const answers: ((verdict: RunVerdict) => void)[] = [];
    deps.runEnd = () =>
      new Promise((resolve) => {
        answers.push((verdict) => {
          resolve({ verdict });
        });
      });
    await scheduler.start();
    const settling = [scheduler.settled(NEWS), scheduler.settled(NEWS)];
    answers[0]?.("stalled");
    await settling[0];
    expect(runs()).toHaveLength(1);
    answers[1]?.("done");
    await settling[1];
    expect(scheduler.isRunning(NEWS)).toBe(false);
  });
});
