import { layoutShiftsLine, LayoutShiftsSchema } from "@/shared/layout-shifts";
import { afterEach, expect, it, vi } from "vitest";

import {
  FIRST_REPORT_MS,
  type LayoutShift,
  STRETCH_MS,
  watchLayoutShifts,
} from "./layout-shifts";

const { report } = vi.hoisted(() => ({
  report: vi.fn((_moved: unknown) => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: { noteLayoutShifts: { call: report } },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  report.mockClear();
});

function shift(
  px: number,
  over: Partial<LayoutShift> = {},
  node: Node | null = null,
): LayoutShift {
  return {
    hadRecentInput: false,
    sources: [
      {
        currentRect: { left: 0, top: 100 + px },
        node,
        previousRect: { left: 0, top: 100 },
      },
    ],
    startTime: 900,
    ...over,
  };
}

/** Starts the watch over a stand-in observer, and gives what delivers entries to it. */
function watch() {
  vi.useFakeTimers();
  let deliver: (shifts: LayoutShift[]) => void = () => undefined;
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(callback: (list: { getEntries: () => unknown }) => void) {
        deliver = (shifts) => {
          callback({ getEntries: () => shifts });
        };
      }
      observe() {
        return;
      }
    },
  );
  watchLayoutShifts();
  return (shifts: LayoutShift[]) => {
    deliver(shifts);
  };
}

it("reports the launch early, naming what moved without its words", async () => {
  vi.useFakeTimers();
  const deliver = watch();
  const row = document.createElement("div");
  row.dataset.slot = "side-panel";
  row.textContent = "Notes about a private thing";
  deliver([shift(84, {}, row), shift(20, { startTime: 1_200 }, row)]);
  // Off screen by the time the report goes, as a loading screen is.
  row.dataset.slot = "gone";
  await vi.advanceTimersByTimeAsync(FIRST_REPORT_MS);
  expect(report).toHaveBeenCalledTimes(1);
  expect(
    layoutShiftsLine(LayoutShiftsSchema.parse(report.mock.calls[0]?.[0])),
  ).toMatchInlineSnapshot(
    `"Layout shifts: n=2 atLaunch=2 max=84px; most: div data-slot=side-panel 84px/2 at 900ms"`,
  );
});

it("says nothing of what the person moved or could not see move", async () => {
  const deliver = watch();
  deliver([shift(84, { hadRecentInput: true }), shift(2)]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS * 2);
  expect(report).not.toHaveBeenCalled();
});

it("reports once a stretch after the launch", async () => {
  const deliver = watch();
  await vi.advanceTimersByTimeAsync(FIRST_REPORT_MS);
  deliver([shift(30, { startTime: 20_000 })]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS / 2);
  deliver([shift(40, { startTime: 160_000 })]);
  expect(report).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(STRETCH_MS / 2);
  expect(report.mock.calls).toEqual([
    [expect.objectContaining({ atLaunch: 0, maxPx: 40, shifts: 2 })],
  ]);
});
