import type { WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type BrowserEntry } from "./entry";
import { log } from "./log";
import { checkWheel } from "./wheel-check";

vi.mock("./log", () => ({ log: { warn: vi.fn() } }));

beforeEach(() => {
  vi.mocked(log.warn).mockClear();
});

const STUCK = {
  across: 0,
  after: 500,
  before: 500,
  down: 400,
  framed: true,
  heard: 5,
  missedBox: false,
  room: 2000,
  taken: false,
  visibility: "visible",
};

/** Sends a shown page `wheels` wheels at once, the page answering `reading`, and answers what was logged. */
async function linesAfter(reading: object, wheels = 6) {
  // Only what the check reads of either.
  const entry = { asleep: false, shown: true, targetId: "tab" };
  const guest = {
    executeJavaScript: () => Promise.resolve({ ...STUCK, ...reading }),
    getZoomFactor: () => 1,
  };
  for (let sent = 0; sent < wheels; sent += 1) {
    checkWheel(entry as BrowserEntry, guest as unknown as WebContents, null);
  }
  await new Promise(setImmediate);
  return vi.mocked(log.warn).mock.calls.length;
}

describe("checkWheel", () => {
  it.each([
    ["a box that stayed put", {}],
    [
      "one scrolled back from its end",
      { after: 2000, before: 2000, down: -400 },
    ],
    ["one whose page heard no wheel at all", { down: 0, heard: 0 }],
    [
      "a page drawing no frame, wherever its scroll is",
      { framed: false, room: null },
    ],
    ["a page that believes it is hidden", { after: 620, visibility: "hidden" }],
  ])("logs %s", async (_what, reading) => {
    expect(await linesAfter(reading)).toBe(1);
  });

  it.each([
    ["a box that moved", { after: 620 }],
    [
      "a box scrolled further at its end, short of it by a fraction",
      { after: 1999.5, before: 1999.5 },
    ],
    ["a box scrolled back at its start", { after: 0, before: 0, down: -400 }],
    ["wheels that landed on another box", { missedBox: true }],
    ["a page that takes the wheel for itself", { taken: true }],
    ["a swipe more sideways than not", { across: 900, down: 40 }],
    ["a box out of reach", { room: null }],
  ])("logs nothing for %s", async (_what, reading) => {
    expect(await linesAfter(reading)).toBe(0);
  });

  it("logs nothing for the last wheels of a flick", async () => {
    expect(await linesAfter({}, 2)).toBe(0);
  });
});
