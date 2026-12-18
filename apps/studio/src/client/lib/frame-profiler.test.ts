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
  expect(timeInSpans(trace, [{ duration: 100, startTime: 90 }])).toEqual(
    new Map([
      ["Transcript", 3 * SAMPLE_MS],
      ["useCommandMenuRows", SAMPLE_MS],
      // No component or hook under it: the frame on top.
      ["JSON.parse", SAMPLE_MS],
    ]),
  );
});
