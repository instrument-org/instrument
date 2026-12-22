import { measureHoldsWith } from "@instrument-org/shared/process-holds";
import { afterEach, expect, it, vi } from "vitest";

const warn = vi.fn();
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ warn }),
}));

const {
  collectedBetween,
  createStallTally,
  describeMeasures,
  describeStall,
  noteAppInFront,
  stallsSinceLaunch,
  trackRPCForStalls,
  watchMainThreadStalls,
} = await import("./main-thread-stalls");

const MB = 1024 * 1024;

afterEach(() => {
  measureHoldsWith(() => 0);
  vi.useRealTimers();
  vi.restoreAllMocks();
  warn.mockClear();
});

/**
 * Fake timers with the thread's clock, CPU time and memory under the test's
 * control: `lag` is how far the clock runs ahead of the timers, `cpuMs` the
 * CPU time the thread has used, `rssMB` the process's resident memory. The
 * app leaves the front as the test starts.
 */
function fakeThread() {
  vi.useFakeTimers();
  const thread = { cpuMs: 0, lag: 0, rssMB: 400 };
  vi.spyOn(performance, "now").mockImplementation(
    () => Date.now() + thread.lag,
  );
  vi.spyOn(process, "threadCpuUsage").mockImplementation(() => ({
    system: 0,
    user: thread.cpuMs * 1_000,
  }));
  vi.spyOn(process.memoryUsage, "rss").mockImplementation(
    () => thread.rssMB * MB,
  );
  noteAppInFront(true);
  noteAppInFront(false);
  return thread;
}

it.each([
  [[], [], "outside RPC"],
  [["utils.prepareDrag"], [], "during utils.prepareDrag"],
  [
    ["utils.prepareDrag"],
    ["billing.status", "utils.prepareDrag"],
    "during utils.prepareDrag (in flight: billing.status)",
  ],
  [
    [],
    ["billing.status", "billing.status"],
    "outside RPC (in flight: billing.status)",
  ],
])("describes ran %j with %j in flight", (ran, inFlight, expected) => {
  expect(describeStall(new Set(ran), inFlight)).toBe(expected);
});

it("names a call that ran during a stall, and one only waiting across it apart", async () => {
  const thread = fakeThread();
  const onStall = vi.fn();
  let beats = 0;
  const onTick = vi.fn(() => beats++);
  watchMainThreadStalls({
    onStall,
    onTick,
    // The worker took a stack while the counter stood at 2, the first stall.
    stackOf: (count) =>
      count === 2
        ? { beats: 2, frames: ["prepareDrag (index.js:9:3)"], waitedMs: 1 }
        : undefined,
  });

  // A request waiting on the network for the whole stretch.
  void trackRPCForStalls({
    next: () => new Promise(() => {}),
    path: ["billing", "status"],
  });
  vi.advanceTimersByTime(200);

  // A handler that runs and settles, then the thread works through a stall.
  await trackRPCForStalls({
    next: () => Promise.resolve(),
    path: ["utils", "prepareDrag"],
  });
  thread.lag = 600;
  thread.cpuMs = 690;
  thread.rssMB = 412;
  vi.advanceTimersByTime(100);

  // A later stall with nothing running, the thread waiting through it.
  thread.lag = 1200;
  vi.advanceTimersByTime(100);

  // Every tick beats for the freeze watchdog, the late ones too.
  expect(onTick).toHaveBeenCalledTimes(4);
  // Judged once the watchdog has had time to count a hold.
  expect(warn).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_500);
  expect(warn.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Main thread stalled for 600ms",
        "during utils.prepareDrag (in flight: billing.status); cpu=99% gc=0ms rss=412MB grew=12MB back=900ms; stack: prepareDrag (index.js:9:3)",
      ],
      [
        "Main thread stalled for 600ms",
        "outside RPC (in flight: billing.status); cpu=0% gc=0ms rss=412MB grew=0MB back=1s; no stack taken",
      ],
    ]
  `);
  expect(onStall).toHaveBeenCalledTimes(2);
});

it("leaves out the time the whole process was held, each hold once", () => {
  const thread = fakeThread();
  let held = 0;
  measureHoldsWith(() => held);
  watchMainThreadStalls({
    onStall: () => {},
    onTick: () => 0,
    stackOf: () => undefined,
  });
  vi.advanceTimersByTime(200);

  // A dark wake ten minutes on: main's tick runs before the watchdog has
  // counted the hold, which it does with up to a second more than main saw.
  thread.lag = 600_000;
  vi.advanceTimersByTime(100);
  held = 600_900;
  // Main then works for three seconds before its next tick.
  thread.lag += 3_000;
  thread.cpuMs = 2_200;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);

  // A sleep alone, counted before main's tick this time.
  held += 300_400;
  thread.lag += 300_000;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);

  // The work, less the 900 ms the watchdog counted past main's lateness.
  expect(warn.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Main thread stalled for 2100ms",
        "outside RPC (in flight: billing.status); cpu=100% gc=0ms rss=400MB grew=0MB back=10m; no stack taken",
      ],
    ]
  `);
});

it("tallies each stall it logs since launch, and no time the process was held", () => {
  const thread = fakeThread();
  let held = 0;
  measureHoldsWith(() => held);
  const before = stallsSinceLaunch();
  watchMainThreadStalls({
    onStall: () => {},
    onTick: () => 0,
    stackOf: () => undefined,
  });
  vi.advanceTimersByTime(200);

  // A 600 ms stall, then one of 2 s.
  thread.lag = 600;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);
  thread.lag += 2_000;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);
  // A late tick that was all sleep, and one too short to be a stall.
  held = 60_000;
  thread.lag += 60_000;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);
  thread.lag += 50;
  vi.advanceTimersByTime(100);
  vi.advanceTimersByTime(1_500);

  // Earlier tests' stalls are in the tally too, the longest of them as well.
  const after = stallsSinceLaunch();
  expect({
    count: after.count - before.count,
    totalMs: after.totalMs - before.totalMs,
  }).toEqual({ count: 2, totalMs: 2_600 });
});

it("keeps the longest stall of a tally", () => {
  const tally = createStallTally();
  tally.add(600.4);
  tally.add(2_000);
  tally.add(300);
  expect(tally.read()).toEqual({ count: 3, longestMs: 2_000, totalMs: 2_900 });
});

it("adds up the garbage collection inside a stall, major collections apart", () => {
  expect(
    collectedBetween(
      [
        // Before the stall, and one that began before it.
        { end: 90, major: true, start: 50 },
        { end: 130, major: false, start: 95 },
        { end: 400, major: true, start: 200 },
        // One still running when the stall ended, and one after it.
        { end: 1_050, major: false, start: 980 },
        { end: 1_200, major: true, start: 1_100 },
      ],
      100,
      1_000,
    ),
  ).toEqual({ majorMs: 200, ms: 250 });
});

it.each([
  [
    "a loop in the background",
    { front: { isFront: false, since: 0 }, now: 3 * 3_600_000 + 5 * 60_000 },
    "cpu=98% gc=0ms rss=412MB grew=12MB back=3h5m",
  ],
  [
    "a wait on coming forward that brought memory back",
    {
      cpuMs: 30,
      front: { isFront: true, since: 9_400, wasBackMs: 2 * 3_600_000 },
      grew: 212 * MB,
      now: 10_000,
    },
    "cpu=3% gc=0ms rss=412MB grew=212MB front=600ms wasBack=2h0m",
  ],
  [
    "a major collection, the app at the front since launch",
    {
      collected: { majorMs: 640.4, ms: 702.6 },
      front: { isFront: true, since: 0 },
      now: 95_000,
    },
    "cpu=98% gc=703ms gcMajor=640ms rss=412MB grew=12MB front=1m",
  ],
  [
    "a window that took the keyboard after the stall's own tick",
    { front: { isFront: true, since: 10_200, wasBackMs: 45_000 }, now: 10_000 },
    "cpu=98% gc=0ms rss=412MB grew=12MB front=0ms wasBack=45s",
  ],
])("measures %s", (_name, stall, expected) => {
  expect(
    describeMeasures({
      collected: { majorMs: 0, ms: 0 },
      cpuMs: 980,
      grew: 12 * MB,
      ranMs: 1_000,
      rss: 412 * MB,
      ...stall,
    }),
  ).toBe(expected);
});
