import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/schemas";
import ms from "ms";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { endAgentWork, takeAgentFacts } from "../lib/agent-facts";

/** The guests main keeps, as its manager answers for them and acts on them. */
const guests = vi.hoisted(() => ({
  asleep: new Set<string>(),
  busy: new Set<string>(),
  changed: new Set<() => void>(),
  closed: [] as string[],
  edited: new Set<string>(),
  gone: new Map<string, () => void>(),
  slept: [] as string[],
  up: new Set<string>(),
}));
const captured = vi.hoisted(() => vi.fn());
vi.mock("./manager", () => ({
  getBrowserViewManager: () => ({
    browser: {
      discardTarget: (id: string) => {
        guests.closed.push(id);
        guests.up.delete(id);
        guests.gone.get(id)?.();
        return Promise.resolve();
      },
      isGuestAsleep: (id: string) => guests.asleep.has(id),
      isGuestBusy: (id: string) => guests.busy.has(id),
      isGuestEdited: (id: string) => guests.edited.has(id),
      isGuestPopup: () => false,
      sleepGuest: (id: string) => {
        guests.slept.push(id);
        guests.asleep.add(id);
      },
    },
    guestsUp: () => [...guests.up],
    onGuestsChanged: (changed: () => void) => {
      guests.changed.add(changed);
    },
    onTargetDestroyed: (id: string, listener: () => void) => {
      guests.gone.set(id, listener);
      return () => guests.gone.delete(id);
    },
  }),
}));
vi.mock("./log", () => ({
  log: { info: () => undefined, warn: () => undefined },
}));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: captured,
}));

const { noteAgentWork } = await import("./agent-work");
const { holdPageDrawn, onPageSightChange, pageSight, startPageClocks } =
  await import("./page-clocks");

let clocks: ReturnType<typeof startPageClocks>;

beforeEach(() => {
  vi.useFakeTimers();
  guests.asleep.clear();
  guests.busy.clear();
  guests.changed.clear();
  guests.closed = [];
  guests.edited.clear();
  guests.gone.clear();
  guests.slept = [];
  guests.up.clear();
  clocks = startPageClocks();
});

afterEach(() => {
  clocks.stop();
  endAgentWork();
  vi.useRealTimers();
});

/** A page's guest comes up, as the manager tells of it. */
function comesUp(
  id: BrowserTargetId = browserTargetOf(StoreId.newTabId()),
): BrowserTargetId {
  guests.up.add(id);
  for (const changed of guests.changed) {
    changed();
  }
  return id;
}

/** The host says which pages the agents at work are driving. */
function agentsAtWorkIn(pages: BrowserTargetId[]) {
  takeAgentFacts({
    atWork: { chats: [], pages },
    connections: {
      accounts: [],
      disabled: [],
      keys: [],
      people: [],
      signedOut: [],
    },
    schedules: { any: false, here: false, underWay: [], waiting: [] },
  });
}

const pass = (duration: number) => vi.advanceTimersByTimeAsync(duration);

// No run of the host stands behind any of these: main has every fact itself.

it("keeps a page awake and open while a window draws it, whatever stands over it", async () => {
  const page = comesUp();
  // A load error or a question covers it: no slot shows its guest, and the
  // window still says it draws the page.
  const letGo = holdPageDrawn(page);

  await pass(ms("7 hours"));
  expect([guests.slept, guests.closed]).toEqual([[], []]);

  letGo();
  await pass(ms("5 seconds"));
  expect(guests.slept).toEqual([page]);
});

it("keeps a page drawn in two windows until both let go of it", async () => {
  const page = comesUp();
  const [first, second] = [holdPageDrawn(page), holdPageDrawn(page)];
  first();
  await pass(ms("1 minute"));
  expect(guests.slept).toEqual([]);

  second();
  await pass(ms("5 seconds"));
  expect(guests.slept).toEqual([page]);
});

it("sleeps a page being typed in, and never closes it", async () => {
  const page = comesUp();
  guests.edited.add(page);

  await pass(ms("1 day"));

  expect([guests.slept, guests.closed]).toEqual([[page], []]);
});

it("neither sleeps nor closes a page with sound, a call or a download under way", async () => {
  const page = comesUp();
  guests.busy.add(page);
  await pass(ms("1 day"));
  expect([guests.slept, guests.closed]).toEqual([[], []]);

  guests.busy.clear();
  await pass(ms("10 seconds"));
  expect(guests.closed).toEqual([page]);
});

it("neither sleeps nor closes a page as an agent works in it, and closes one its agent has left", async () => {
  const page = comesUp();
  agentsAtWorkIn([page]);
  for (let minute = 0; minute < 300; minute += 1) {
    noteAgentWork(page);
    await pass(ms("1 minute"));
  }
  expect([guests.slept, guests.closed]).toEqual([[], []]);

  // Between two commands of a turn still at work, however long it thinks.
  await pass(ms("1 hour"));
  expect([guests.slept, guests.closed]).toEqual([[page], []]);

  agentsAtWorkIn([]);
  await pass(ms("10 seconds"));
  expect(guests.closed).toEqual([page]);
});

it("keeps a page an agent worked in as long after the host crashed as it would have", async () => {
  const worked = comesUp();
  await pass(ms("4 hours") - ms("1 minute"));
  noteAgentWork(worked);
  agentsAtWorkIn([worked]);
  // The run that was driving it ends, and with it the turn.
  endAgentWork();

  await pass(ms("9 minutes"));
  expect(guests.closed).toEqual([]);

  await pass(ms("2 minutes"));
  expect(guests.closed).toEqual([worked]);
});

it("follows a page that comes back after its clock closed it", async () => {
  const page = comesUp();
  await pass(ms("4 hours"));
  expect(guests.closed).toEqual([page]);
  guests.asleep.clear();
  guests.slept = [];

  comesUp(page);
  await pass(ms("5 seconds"));
  expect(guests.slept).toEqual([page]);
});

it("tells of a page's leaving the screen, and since when it has been left alone", async () => {
  const page = comesUp();
  const told: unknown[] = [];
  const stop = onPageSightChange(() => told.push(pageSight(page)));

  holdPageDrawn(page)();
  const leftAloneAt = Date.now();
  await pass(ms("1 hour"));

  expect(told).toEqual([{ drawn: true }, { drawn: false, leftAloneAt }]);
  expect(pageSight(page)).toEqual({ drawn: false, leftAloneAt });
  stop();
});

it("lets an agent's command go on where the clocks fail", () => {
  const page = comesUp();
  const failing = vi.spyOn(guests.asleep, "has").mockImplementation(() => {
    throw new Error("The guest is gone");
  });

  expect(() => {
    noteAgentWork(page);
  }).not.toThrow();

  expect(captured).toHaveBeenCalled();
  failing.mockRestore();
});
