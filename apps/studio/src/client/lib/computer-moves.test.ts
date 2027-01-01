import { type Turn, type WrittenOn } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { computerMoves } from "./computer-moves";

const PHONE: WrittenOn = { device: "p", here: false, name: "iPhone" };
const STUDIO: WrittenOn = { device: "a", here: false, name: "Studio Mac" };
const HERE: WrittenOn = { device: "b", here: true, name: "MacBook" };

const turn = (id: string, sentOn: WrittenOn, answeredOn?: WrittenOn) =>
  ({
    ...(answeredOn && { answeredOn }),
    id,
    opener: { message: { id, role: "user", writtenOn: sentOn } },
  }) as unknown as Turn;

const moved = (turns: Turn[], isForHere?: boolean) =>
  [...computerMoves(turns, isForHere)].map(([id, { back, from, to }]) => [
    id,
    `${from.name} > ${to.name}${back ? " (back)" : ""}`,
  ]);

describe("where a chat moved to another computer", () => {
  it("is each message another computer answered than the one before", () => {
    expect(
      moved([
        turn("1", HERE, HERE),
        turn("2", STUDIO, STUDIO),
        turn("3", STUDIO),
        turn("4", HERE, HERE),
        turn("5", HERE, HERE),
      ]),
    ).toEqual([
      ["2", "MacBook > Studio Mac"],
      ["4", "Studio Mac > MacBook (back)"],
    ]);
  });

  it("goes by the computer that answered, whatever a message was sent from", () => {
    expect(
      moved([
        turn("1", HERE, HERE),
        turn("2", PHONE, HERE),
        turn("3", HERE, HERE),
        turn("4", PHONE, HERE),
        turn("5", HERE, STUDIO),
      ]),
    ).toEqual([["5", "MacBook > Studio Mac"]]);
  });

  it("is there from the press only for a message this computer is to answer", () => {
    // What a send draws before its records name this computer.
    const pressed: WrittenOn = { device: "", here: true, name: "" };
    const turns = [
      turn("1", STUDIO, STUDIO),
      turn("2", HERE),
      turn("3", pressed),
    ];
    expect(moved(turns, true)).toEqual([["2", "Studio Mac > MacBook"]]);
    expect(moved(turns, false)).toEqual([]);
  });
});
