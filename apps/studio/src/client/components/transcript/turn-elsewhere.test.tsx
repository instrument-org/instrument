import { cleanup, render, screen } from "@testing-library/react";
import { StoreId } from "@instrument-org/workspace/client";
import { afterEach, expect, it } from "vitest";

import { type TurnElsewhere, turnElsewhereNote } from "./turn-elsewhere";

afterEach(cleanup);

const refused = (reason: string): NonNullable<TurnElsewhere> => ({
  askId: "ask-1",
  at: 0,
  device: "dev_MACB00K1",
  message:
    "msg_01MA87RS4AEGNACKKCEQDE1EM2" as NonNullable<TurnElsewhere>["message"],
  model: {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    provider: "anthropic",
  },
  reason,
  status: "refused",
});

/** The buttons the note over the box offers. */
function buttons(
  turn: NonNullable<TurnElsewhere>,
  { canChooseModel = true, isRunningHere = false } = {},
) {
  const note = turnElsewhereNote({
    asleep: false,
    canChooseModel,
    isRunningHere,
    name: "MacBook Air",
    onChooseModel: () => {},
    onRunHere: () => {},
    onTryAgain: () => {},
    turn,
  });
  render(<>{note?.render({ nudge: 0, openModelPicker: () => {} })}</>);
  return screen.queryAllByRole("button").map((button) => button.textContent);
}

it("offers Choose model only where that computer lists a model to choose", () => {
  expect(buttons(refused("no-model"))).toEqual(["Choose model", "Run here"]);
  cleanup();
  expect(buttons(refused("no-model"), { canChooseModel: false })).toEqual([
    "Run here",
  ]);
});

it("takes Run here away once pressed", () => {
  expect(buttons(refused("expired"), { isRunningHere: true })).toEqual([
    "Try again",
  ]);
});
