import { cleanup, render, screen } from "@testing-library/react";
import { StoreId } from "@instrument-org/workspace/client";
import { afterEach, expect, it } from "vitest";

import {
  onlyHereName,
  type TurnElsewhere,
  turnElsewhereNote,
} from "./turn-elsewhere";

afterEach(cleanup);

const refused = (reason: string): NonNullable<TurnElsewhere> => ({
  askId: "ask-1",
  at: 0,
  device: "dev_MACB00K1",
  message: StoreId.newMessageId(),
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

it("names the first file, folder or marked file outside the Instrument folder", () => {
  const folder = "/Users/mac-user/Instrument";
  const file = (at: string) => ({
    kind: "file" as const,
    mediaType: "text/plain",
    name: "a",
    path: at,
    size: 1,
  });
  expect(
    onlyHereName({ attached: [file(`${folder}/Notes/a.txt`)] }, folder),
  ).toBeUndefined();
  expect(
    onlyHereName(
      { attached: [{ kind: "folder", path: "/Users/mac-user/Desktop/Trip" }] },
      folder,
    ),
  ).toBe("Trip");
  expect(
    onlyHereName(
      {
        asks: [
          {
            createdAt: 0,
            id: "a1",
            instruction: "",
            path: "/Users/mac-user/Desktop/plan.md",
            target: "whole file",
          },
        ],
      },
      folder,
    ),
  ).toBe("plan.md");
});
