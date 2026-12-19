import { SlowFramesSchema } from "@/shared/slow-frames";
import { afterEach, expect, it, vi } from "vitest";

import {
  type LongFrame,
  STRETCH_MS,
  summarizeSlowFrames,
  watchSlowFrames,
} from "./slow-frames";

const { report } = vi.hoisted(() => ({
  report: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: { noteSlowFrames: { call: report } },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  report.mockClear();
});

function frame(over: Partial<LongFrame> = {}): LongFrame {
  return {
    blockingDuration: 20,
    duration: 70,
    firstUIEventTimestamp: 0,
    scripts: [],
    startTime: 1_000,
    styleAndLayoutStart: 0,
    ...over,
  };
}

function script(over: Partial<LongFrame["scripts"][number]> = {}) {
  return {
    duration: 40,
    forcedStyleAndLayoutDuration: 0,
    invoker: "MessagePort.onmessage",
    invokerType: "event-listener",
    sourceFunctionName: "performWork",
    sourceURL: "studio://app/assets/react-a1b2.js?v=3",
    ...over,
  };
}

it("adds up a stretch and leaves what was on screen out of its names", () => {
  const stretch = summarizeSlowFrames(
    [
      frame({ scripts: [script(), script({ duration: 10 })] }),
      frame({
        duration: 120,
        scripts: [
          script({
            duration: 90,
            forcedStyleAndLayoutDuration: 30,
            invoker: "IMG[src=https://example.com/private.png].onload",
            sourceFunctionName: "",
          }),
        ],
        styleAndLayoutStart: 1_100,
      }),
    ],
    true,
  );
  expect(SlowFramesSchema.parse(stretch)).toMatchInlineSnapshot(`
    {
      "blockingMs": 40,
      "frames": 2,
      "layoutMs": 20,
      "maxMs": 120,
      "namesScripts": true,
      "otherMs": 30,
      "over100": 1,
      "scriptMs": 140,
      "top": [
        {
          "forcedLayoutMs": 30,
          "ms": 90,
          "name": "event-listener react-a1b2.js",
          "runs": 1,
        },
        {
          "forcedLayoutMs": 0,
          "ms": 50,
          "name": "MessagePort.onmessage performWork react-a1b2.js",
          "runs": 2,
        },
      ],
      "totalMs": 190,
    }
  `);
});

it("reports once a stretch, and not for a stretch with no slow frame", async () => {
  vi.useFakeTimers();
  let deliver: (frames: LongFrame[]) => void = () => undefined;
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      callback: (list: { getEntries: () => LongFrame[] }) => void;
      constructor(callback: (list: { getEntries: () => LongFrame[] }) => void) {
        this.callback = callback;
      }
      observe({ type }: { type: string }) {
        if (type === "long-animation-frame") {
          deliver = (frames) => {
            this.callback({ getEntries: () => frames });
          };
        }
      }
    },
  );
  // The packaged app's own scheme, whose scripts Chromium does not name.
  vi.stubGlobal("location", { protocol: "studio:" });
  watchSlowFrames();
  deliver([frame()]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS / 2);
  // The second was drawn after the computer slept.
  deliver([frame(), frame({ duration: 3_600_000 })]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS * 3);
  expect(report.mock.calls).toEqual([
    [expect.objectContaining({ frames: 2, maxMs: 70, namesScripts: false })],
  ]);
  deliver([frame()]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS);
  expect(report).toHaveBeenCalledTimes(2);
});
