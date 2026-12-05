import { afterEach, expect, it, vi } from "vitest";

const info = vi.fn();
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info }),
}));

const { describeDelay, SAMPLE_MS, summarizeDelay, watchMainThreadDelay } =
  await import("./main-thread-delay");

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  info.mockClear();
});

it("summarizes a stretch by its percentiles and the share of late samples", () => {
  const late = [
    ...Array.from({ length: 90 }, () => 1),
    10,
    10,
    10,
    10,
    10,
    20,
    20,
    20,
    60,
    200,
  ];
  expect(describeDelay("quiet", summarizeDelay(late))).toMatchInlineSnapshot(
    `"quiet n=100 p50=1ms p95=20ms p99=200ms max=200ms over8=10.0% over16=5.0% over50=2.0%"`,
  );
});

it("summarizes no samples as zeros", () => {
  expect(describeDelay("agent", summarizeDelay([]))).toMatchInlineSnapshot(
    `"agent n=0 p50=0ms p95=0ms p99=0ms max=0ms over8=0.0% over16=0.0% over50=0.0%"`,
  );
});

/** Fake timers with a clock the test can run ahead of them by `lag`. */
function fakeThread() {
  vi.useFakeTimers();
  const thread = { lag: 0 };
  vi.spyOn(performance, "now").mockImplementation(
    () => Date.now() + thread.lag,
  );
  return thread;
}

it("logs a minute's samples apart for an agent working and none", () => {
  const thread = fakeThread();
  const delay = watchMainThreadDelay();
  delay.setInFront(true);
  vi.advanceTimersByTime(30_000);
  delay.noteAgentWork();
  thread.lag += 40;
  vi.advanceTimersByTime(SAMPLE_MS);
  for (let passed = 0; passed < 29_000; passed += 500) {
    delay.noteAgentWork();
    vi.advanceTimersByTime(500);
  }
  vi.advanceTimersByTime(1_000);
  expect(info.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Main thread delay: quiet n=3811 p50=0ms p95=0ms p99=0ms max=0ms over8=0.0% over16=0.0% over50=0.0%; agent n=3688 p50=0ms p95=0ms p99=0ms max=40ms over8=0.0% over16=0.0% over50=0.0%",
      ],
    ]
  `);
});

it("takes no samples while the app is in the background", () => {
  fakeThread();
  const delay = watchMainThreadDelay();
  delay.setInFront(true);
  delay.setInFront(false);
  vi.advanceTimersByTime(120_000);
  expect(info).not.toHaveBeenCalled();
});

it("leaves out a sample taken as the computer woke", () => {
  const thread = fakeThread();
  const delay = watchMainThreadDelay();
  delay.setInFront(true);
  vi.advanceTimersByTime(1_000);
  thread.lag += 60_000;
  vi.advanceTimersByTime(59_000);
  expect(info.mock.calls).toMatchInlineSnapshot(`
    [
      [
        "Main thread delay: quiet n=7498 p50=0ms p95=0ms p99=0ms max=0ms over8=0.0% over16=0.0% over50=0.0%",
      ],
    ]
  `);
});
