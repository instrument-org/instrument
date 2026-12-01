import { beforeEach, describe, expect, it } from "vitest";

import { connectionDropLine } from "../model-text/notes/connection-drop-line";
import {
  dropsBetween,
  noteConnection,
  resetConnectionDrops,
} from "./connection-drops";

// Local times, so the sentence reads the same in any time zone.
const at = (minutes: number, seconds: number) =>
  new Date(2026, 11, 1, 18, minutes, seconds).getTime();

describe("connection drops", () => {
  beforeEach(() => {
    resetConnectionDrops();
  });

  it("ties a drop to a call that ran while it lasted", () => {
    noteConnection(false, at(40, 2));
    noteConnection(true, at(40, 12));
    expect(dropsBetween(at(40, 0), at(40, 5))).toEqual([
      { end: at(40, 12), start: at(40, 2) },
    ]);
    expect(dropsBetween(at(40, 13), at(40, 20))).toEqual([]);
    expect(dropsBetween(at(39, 0), at(40, 1))).toEqual([]);
  });

  it("keeps a drop open until the connection is back", () => {
    noteConnection(false, at(40, 2));
    noteConnection(false, at(40, 5));
    expect(dropsBetween(at(41, 0), at(41, 5))).toEqual([{ start: at(40, 2) }]);
  });

  it("ignores a status that says online while connected", () => {
    noteConnection(true, at(40, 2));
    expect(dropsBetween(at(0, 0), at(59, 0))).toEqual([]);
  });

  it("says when the connection dropped and whether it is back", () => {
    expect(connectionDropLine([])).toBe("");
    expect(
      connectionDropLine([{ end: at(40, 12), start: at(40, 2) }]),
    ).toMatchInlineSnapshot(
      `"This computer had no network connection from 6:40:02 PM to 6:40:12 PM, while this ran; it is back now, so trying again can work."`,
    );
    expect(connectionDropLine([{ start: at(40, 2) }])).toMatchInlineSnapshot(
      `"This computer has had no network connection since 6:40:02 PM, so nothing online can be reached until it comes back."`,
    );
  });
});
