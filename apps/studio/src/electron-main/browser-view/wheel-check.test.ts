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
  after: 500,
  before: 500,
  framed: true,
  heard: 5,
  room: 2000,
  taken: false,
  turned: 400,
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
    ["one whose page heard no wheel at all", { heard: 0, turned: 0 }],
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
    ["a box at its end", { after: 2000, before: 2000 }],
    ["a page that takes the wheel for itself", { taken: true }],
    ["a sideways swipe", { turned: 2 }],
    ["a box out of reach", { room: null }],
  ])("logs nothing for %s", async (_what, reading) => {
    expect(await linesAfter(reading)).toBe(0);
  });

  it("logs nothing for the last wheels of a flick", async () => {
    expect(await linesAfter({}, 2)).toBe(0);
  });
});
