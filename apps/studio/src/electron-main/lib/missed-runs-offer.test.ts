import { beforeEach, expect, it, vi } from "vitest";

const { closed } = vi.hoisted(() => ({ closed: { at: 0 } }));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/state", () => ({
  readMissedRunsClosedAt: () => closed.at,
  writeMissedRunsClosedAt: (at: number) => {
    closed.at = at;
  },
}));

/** The app as a launch starts it, with what the last one stored. */
async function launch() {
  vi.resetModules();
  return await import("./missed-runs-offer");
}

const first = Symbol("first");
const second = Symbol("second");

beforeEach(() => {
  closed.at = 0;
});

it("is one window's at a time, and the next one's once that window goes", async () => {
  const offer = await launch();
  expect(offer.missedRunsOfferFor(first)).toEqual({ after: 0 });
  expect(offer.missedRunsOfferFor(second)).toBeNull();
  offer.releaseMissedRunsOffer(first);
  expect(offer.missedRunsOfferFor(second)).toEqual({ after: 0 });
});

it("closed, offers nothing more this launch, and the next launch only what was missed since", async () => {
  const offer = await launch();
  offer.missedRunsOfferFor(first);
  offer.answerMissedRuns("close");
  expect(offer.missedRunsOfferFor(first)).toBeNull();
  const next = await launch();
  expect(next.missedRunsOfferFor(first)).toEqual({
    after: performance.timeOrigin,
  });
});

it("run, offers again at the next launch a chat whose run never started", async () => {
  const offer = await launch();
  offer.missedRunsOfferFor(first);
  offer.answerMissedRuns("run");
  expect(offer.missedRunsOfferFor(first)).toBeNull();
  const next = await launch();
  expect(next.missedRunsOfferFor(first)).toEqual({ after: 0 });
});
