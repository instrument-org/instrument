import { beforeEach, expect, it, vi } from "vitest";

import { reportUnseenError } from "./report-unseen-error";

const state = vi.hoisted(() => ({
  add: vi.fn(),
  record: vi.fn(),
  sends: true,
}));

vi.mock("electron", () => ({ app: { getVersion: () => "3.0.0" } }));
vi.mock("./capture-server-exception", () => ({
  buildMainExceptionEvent: () => ({ fingerprint: "f1", lastAt: 5 }),
  recordExceptionEvent: state.record,
}));
vi.mock("./problem-reports", () => ({
  addPendingProblem: state.add,
  describeProblem: ({ lead }: { lead: object }) => ({
    details: "details",
    events: [lead],
  }),
  sendAutomatically: () => Promise.resolve(state.sends),
}));

const SHOWN = { body: "Check that reply.", title: "Claude missed part" };

beforeEach(() => {
  state.sends = false;
});

it("waits in Help when it was not sent", async () => {
  await reportUnseenError(new Error("History left out"), { shown: SHOWN });

  expect(state.record).toHaveBeenCalledOnce();
  expect(state.add).toHaveBeenCalledExactlyOnceWith({
    details: "details",
    events: [{ fingerprint: "f1", lastAt: 5 }],
    fingerprint: "error:f1",
    kind: "error",
    lastAt: 5,
    shown: SHOWN,
    title: "History left out",
    version: "3.0.0",
  });
});

it.each([
  { name: "it was sent", sends: true, shown: SHOWN },
  { name: "it cost the person nothing", sends: false, shown: undefined },
])("says nothing in Help when $name", async ({ sends, shown }) => {
  state.sends = sends;

  await reportUnseenError(new Error("History left out"), { shown });

  expect(state.record).toHaveBeenCalledOnce();
  expect(state.add).not.toHaveBeenCalled();
});
