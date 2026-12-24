import { beforeEach, expect, it, vi } from "vitest";

import { reportUnseenError } from "./report-unseen-error";

const state = vi.hoisted(() => ({
  add: vi.fn(),
  fingerprint: "f1",
  record: vi.fn(),
  send: vi.fn(() => Promise.resolve(false)),
}));

vi.mock("electron", () => ({ app: { getVersion: () => "3.0.0" } }));
vi.mock("./capture-server-exception", () => ({
  buildMainExceptionEvent: () => ({
    fingerprint: state.fingerprint,
    lastAt: 5,
  }),
  recordExceptionEvent: state.record,
}));
vi.mock("./problem-reports", () => ({
  addPendingProblem: state.add,
  describeProblem: ({ lead }: { lead: object }) =>
    Promise.resolve({ details: "details", events: [lead] }),
  sendAutomatically: state.send,
}));

const SHOWN = { body: "Check that reply.", title: "Claude missed part" };

beforeEach(() => {
  state.send.mockResolvedValue(false);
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
  state.send.mockResolvedValue(sends);

  await reportUnseenError(new Error("History left out"), { shown });

  expect(state.record).toHaveBeenCalledOnce();
  expect(state.add).not.toHaveBeenCalled();
});

it("sends one error once, however often it is met", async () => {
  state.fingerprint = "f2";
  state.send.mockResolvedValue(true);

  await reportUnseenError(new Error("Result not saved"), {});
  await reportUnseenError(new Error("Result not saved"), {});

  expect(state.record).toHaveBeenCalledTimes(2);
  expect(state.send).toHaveBeenCalledOnce();
});

it("still shows one that was sent where that helps the person, saying it was", async () => {
  state.fingerprint = "f3";
  state.send.mockResolvedValue(true);

  await reportUnseenError(new Error("History left out"), {
    shown: { ...SHOWN, evenIfSent: true },
  });

  expect(state.add).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ fingerprint: "error:f3", sent: true }),
  );
});
