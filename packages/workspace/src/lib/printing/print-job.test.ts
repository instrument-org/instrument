import { beforeEach, describe, expect, it, vi } from "vitest";

import { jobDone } from "./print-job";

// The printer as CUPS reports it, which a test sets: the job has left the
// queue, and finished in `ended`.
const cups = vi.hoisted(() => ({ ended: "completed" }));
vi.mock(import("./printers"), async (importOriginal) => ({
  ...(await importOriginal()),
  finishedJobStates: () =>
    Promise.resolve(new Map([["Office_Laser-12", cups.ended]])),
  printJobs: () => Promise.resolve([]),
}));

beforeEach(() => {
  cups.ended = "completed";
});

describe("jobDone", () => {
  it.each([
    ["completed", "printed"],
    ["aborted", "failed"],
    ["canceled", "canceled"],
  ])("reads a job CUPS ended as %s as %s", async (ended, result) => {
    cups.ended = ended;
    expect(
      await jobDone("ask-1", "Office_Laser-12", "Office_Laser", () =>
        Promise.resolve(),
      ),
    ).toMatchObject({ result });
  });
});
