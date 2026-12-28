import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/electron";
import ms from "ms";
import { noop } from "radashi";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { endAgentWork, takeAgentFacts } from "../lib/agent-facts";

/** The guests main keeps, as its manager answers for them. */
const guests = vi.hoisted(() => ({
  asleep: new Set<string>(),
  changed: new Set<() => void>(),
  edited: new Set<string>(),
  gone: new Map<string, () => void>(),
  up: [] as string[],
}));
const captured = vi.hoisted(() => vi.fn());
vi.mock("./manager", () => ({
  getBrowserViewManager: () => ({
    browser: {
      isGuestAsleep: (id: string) => guests.asleep.has(id),
      isGuestBusy: () => false,
      isGuestEdited: (id: string) => guests.edited.has(id),
      isGuestPopup: () => false,
    },
    guestsUp: () => guests.up,
    onGuestsChanged: (changed: () => void) => {
      guests.changed.add(changed);
    },
    onTargetDestroyed: (id: string, listener: () => void) => {
      guests.gone.set(id, listener);
      return noop;
    },
  }),
}));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: captured,
}));

const { noteAgentWork } = await import("./agent-work");
const { holdPageDrawn, startPageClocks } = await import("./page-clocks");

let slept: BrowserTargetId[] = [];
let closed: BrowserTargetId[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  slept = [];
  closed = [];
  guests.asleep.clear();
  guests.changed.clear();
  guests.edited.clear();
  guests.up = [];
});

afterEach(() => {
  vi.useRealTimers();
});

function start() {
  return startPageClocks({
    discard: (id) => closed.push(id),
    log: { info: noop, warn: noop },
    sleep: (id) => {
      slept.push(id);
      guests.asleep.add(id);
    },
  });
}

/** A page's guest comes up, as the manager tells of it. */
function comesUp(): BrowserTargetId {
  const id = browserTargetOf(StoreId.newTabId());
  guests.up.push(id);
  for (const changed of guests.changed) {
    changed();
  }
  return id;
}

const pass = (duration: number) => vi.advanceTimersByTimeAsync(duration);

it("keeps a page awake while a window draws it, whatever stands over it", async () => {
  const clocks = start();
  const page = comesUp();
  // A load error or a question covers it: no slot shows its guest, and the
  // window still says it draws the page.
  const letGo = holdPageDrawn(page);

  await pass(ms("7 hours"));
  expect([slept, closed]).toEqual([[], []]);

  letGo();
  await pass(ms("5 seconds"));
  expect(slept).toEqual([page]);
  clocks.stop();
});

it("runs the clock of a page no window says it draws, as one under a carried tab", async () => {
  const clocks = start();
  const page = comesUp();

  await pass(ms("5 seconds"));

  expect(slept).toEqual([page]);
  clocks.stop();
});

it("keeps a page drawn in two windows until both let go of it", async () => {
  const clocks = start();
  const page = comesUp();
  const [first, second] = [holdPageDrawn(page), holdPageDrawn(page)];
  first();
  await pass(ms("1 minute"));
  expect(slept).toEqual([]);

  second();
  await pass(ms("5 seconds"));
  expect(slept).toEqual([page]);
  clocks.stop();
});

it("sleeps a page being typed in, and never closes it", async () => {
  const clocks = start();
  const page = comesUp();
  guests.edited.add(page);

  await pass(ms("1 day"));

  expect(slept).toEqual([page]);
  expect(closed).toEqual([]);
  clocks.stop();
});

it("keeps a page an agent worked in as long after the host crashed as it would have", async () => {
  const clocks = start();
  const worked = comesUp();
  await pass(ms("4 hours") - ms("1 minute"));
  noteAgentWork(worked);
  takeAgentFacts({
    atWork: { chats: [], pages: [worked] },
    connections: {
      accounts: [],
      disabled: [],
      keys: [],
      people: [],
      signedOut: [],
    },
    schedules: { any: false, underWay: [] },
  });
  // The run that was driving it ends, and with it the turn.
  endAgentWork();

  await pass(ms("9 minutes"));
  expect(closed).toEqual([]);

  await pass(ms("2 minutes"));
  expect(closed).toEqual([worked]);
  clocks.stop();
});

it("lets an agent's command go on where the clocks fail", () => {
  const clocks = start();
  const page = comesUp();
  const failing = vi.spyOn(guests.asleep, "has").mockImplementation(() => {
    throw new Error("The guest is gone");
  });

  expect(() => {
    noteAgentWork(page);
  }).not.toThrow();

  expect(captured).toHaveBeenCalled();
  failing.mockRestore();
  clocks.stop();
});
