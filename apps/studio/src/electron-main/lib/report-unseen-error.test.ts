import { beforeEach, expect, it, vi } from "vitest";

import { reportUnseenError } from "./report-unseen-error";

const state = vi.hoisted(() => ({
  automatic: true,
  record: vi.fn(),
  send: vi.fn(() => Promise.resolve({ id: "r1" })),
  unknownAccount: false,
}));

vi.mock("@/electron-main/stores/machine/preferences", () => ({
  getMachinePreferences: () => ({ get: () => state.automatic }),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("./capture-server-exception", () => ({
  buildMainExceptionEvent: (error: Error) => ({
    fingerprint: "f1",
    message: error.message,
  }),
  recordExceptionEvent: state.record,
}));
vi.mock("./problem-reports", () => ({
  describeProblem: ({ lead }: { lead: object }) =>
    Promise.resolve({ details: "details", events: [lead] }),
  reportAccounts: () =>
    Promise.resolve({
      accounts: [],
      people: [],
      unknownAccount: state.unknownAccount,
    }),
  reportTitleAsSent: (title: string) => Promise.resolve(title),
  sendReport: state.send,
}));

beforeEach(() => {
  state.automatic = true;
  state.unknownAccount = false;
});

it("sends the error at once when error reports go automatically", async () => {
  await reportUnseenError(new Error("History left out"), "claude-history");

  expect(state.record).toHaveBeenCalledOnce();
  expect(state.send).toHaveBeenCalledExactlyOnceWith({
    automatic: true,
    details: "details",
    events: [{ fingerprint: "f1", message: "History left out" }],
    fingerprint: "error:f1",
    kind: "error",
    surface: "claude-history",
    title: "History left out",
  });
});

it.each([
  { name: "reports are not sent automatically", set: { automatic: false } },
  { name: "the account is unknown", set: { unknownAccount: true } },
])("only keeps the error while $name", async ({ set }) => {
  Object.assign(state, set);

  await reportUnseenError(new Error("History left out"), "claude-history");

  expect(state.record).toHaveBeenCalledOnce();
  expect(state.send).not.toHaveBeenCalled();
});
