import {
  type MessageCardState,
  StoreId,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { doneWords, pressStateOf } from "./message-card-sends";

const press = StoreId.newMessageId();
const partId = StoreId.newPartId();

/** One card for each state, all pressed at once. */
const cards = (
  ...states: Partial<MessageCardState["presses"][number]>[]
): MessageCardState[] =>
  states.map(({ as, at, state = "sending" }, fence) => ({
    card: { fence, partId },
    press,
    presses: [{ ...(as && { as }), ...(at && { at }), press, state }],
    resumes: false,
    state,
    words: { body: "Hi" },
  }));

const sent = (minute: number) => ({
  as: "Sent",
  at: `2026-12-30T10:0${String(minute)}:00.000Z`,
  state: "done" as const,
});

describe("where a press on message cards stands", () => {
  it("is on its way until all its cards are done, counting them", () => {
    expect(pressStateOf(cards(sent(1), {}, {}), press, true)).toEqual({
      done: 1,
      state: "sending",
    });
    expect(pressStateOf(cards(sent(2), sent(1)), press, true)).toEqual({
      as: "Sent",
      at: "2026-12-30T10:02:00.000Z",
      done: 2,
      state: "done",
    });
  });

  it("is on its way before the records have it, and over once the chat is at rest", () => {
    expect(pressStateOf([], press, true).state).toBe("sending");
    expect(pressStateOf([], press, false).state).toBe("over");
    expect(pressStateOf(cards({}), press, false).state).toBe("over");
  });

  it("goes on when the chat tries again, unless a later press took its place", () => {
    const [card] = cards({ state: "stopped" });
    if (!card) {
      throw new Error("no card");
    }
    const resumed = { ...card, resumes: true };
    expect(pressStateOf([resumed], press, true).state).toBe("sending");
    const later = {
      ...resumed,
      presses: [
        ...resumed.presses,
        { press: StoreId.newMessageId(), state: "stopped" as const },
      ],
    };
    expect(pressStateOf([later], press, true).state).toBe("stopped");
  });
});

it("leaves the time off words that name their own", () => {
  const at = new Date();
  expect(doneWords("Scheduled for Monday, 9 AM", at)).toBe(
    "Scheduled for Monday, 9 AM",
  );
  expect(doneWords("Drafted", undefined)).toBe("Drafted");
  expect(doneWords("Sent", at)).toMatch(/^Sent \d/);
});
