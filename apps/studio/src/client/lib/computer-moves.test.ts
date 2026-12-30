import {
  type StoreId,
  type Turn,
  type WrittenOn,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { computerMoves } from "./computer-moves";

const STUDIO: WrittenOn = { device: "a", here: false, name: "Studio Mac" };
const HERE: WrittenOn = { device: "b", here: true, name: "MacBook" };

const turn = (id: string, answeredOn?: WrittenOn) =>
  ({
    ...(answeredOn && { answeredOn }),
    id,
    opener: { message: { id } },
  }) as unknown as Turn;

describe("the lines where a chat's replies change computers", () => {
  it("is over each message another computer answered than the one before", () => {
    const turns = [
      turn("1", STUDIO),
      turn("2"),
      turn("3", HERE),
      turn("4", HERE),
      turn("5", STUDIO),
    ];
    expect([...computerMoves(turns, new Map())]).toEqual([
      ["3", HERE],
      ["5", STUDIO],
    ]);
  });

  it("is left out where the message's separator says so already", () => {
    const moved = { back: false, from: STUDIO, to: HERE };
    expect(
      computerMoves(
        [turn("1", STUDIO), turn("2", HERE)],
        new Map([["2" as StoreId.Message, { computer: moved }]]),
      ).size,
    ).toBe(0);
  });
});
