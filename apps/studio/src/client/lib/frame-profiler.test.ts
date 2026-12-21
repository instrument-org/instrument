import { expect, it } from "vitest";

import { type ProfileTrace, SAMPLE_MS, timeInSpans } from "./frame-profiler";

// Stacks from the root down: React's scheduler, then a component or not,
// then the work on top that names no screen.
const trace: ProfileTrace = {
  frames: [
    { name: "performWorkUntilDeadline" },
    { name: "Transcript" },
    { name: "beginWork" },
    { name: "useCommandMenuRows" },
    { name: "" },
    { name: "JSON.parse" },
    { name: "useAtomValue" },
  ],
  stacks: [
    { frameId: 0 },
    { frameId: 1, parentId: 0 },
    { frameId: 2, parentId: 1 },
    { frameId: 3, parentId: 0 },
    { frameId: 4, parentId: 3 },
    { frameId: 5, parentId: 0 },
    // A library's hook called from the component.
    { frameId: 6, parentId: 1 },
  ],
  samples: [
    { stackId: 2, timestamp: 100 },
    { stackId: 2, timestamp: 110 },
    { stackId: 4, timestamp: 120 },
    { stackId: 5, timestamp: 130 },
    { stackId: 6, timestamp: 135 },
    { timestamp: 140 },
    // After the slow frame.
    { stackId: 2, timestamp: 400 },
  ],
};

it("counts a slow frame's samples under the nearest of the app's components or hooks below them", () => {
  expect(
    timeInSpans(trace, [{ duration: 100, startTime: 90 }], SAMPLE_MS),
  ).toEqual(
    new Map([
      // 100 to 120, and 135 to 140 through a library's hook.
      ["Transcript", 25],
      ["useCommandMenuRows", 10],
      // No component or hook under it: the frame on top and its caller.
      ["JSON.parse < performWorkUntilDeadline", 5],
    ]),
  );
});

it("counts a burst of samples as the time it took, and only inside the frame", () => {
  const burst: ProfileTrace = {
    frames: [{ name: "Transcript" }],
    stacks: [{ frameId: 0 }],
    samples: [100, 100.2, 100.4, 100.6, 100.8, 101, 111, 185, 195].map(
      (timestamp) => ({ stackId: 0, timestamp }),
    ),
  };
  // 100 to 111, 111 to the cap at 131, and 185 to the frame's end at 190.
  expect(
    timeInSpans(burst, [{ duration: 100, startTime: 90 }], SAMPLE_MS),
  ).toEqual(new Map([["Transcript", 11 + 2 * SAMPLE_MS + 5]]));
});
