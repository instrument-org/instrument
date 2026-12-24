import { cleanup, render, screen } from "@testing-library/react";
import { StoreId } from "@instrument-org/workspace/client";
import { afterEach, describe, expect, it } from "vitest";

import { thisComputerInLine } from "@/client/components/computer-picker";
import { osConventions } from "@/client/lib/utils";

import {
  keptHereBy,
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
  {
    asleep = false,
    canChooseModel = true,
    here,
    isRunningHere = false,
    modelName,
    name = "MacBook Air",
    offer,
  }: Partial<Parameters<typeof turnElsewhereNote>[0]> = {},
) {
  const note = turnElsewhereNote({
    asleep,
    canChooseModel,
    fromName: "Studio Mac",
    here,
    isRunningHere,
    modelName,
    name,
    offer,
    onDismiss: () => {},
    onChooseModel: () => {},
    onRunHere: () => {},
    onTryAgain: () => {},
    turn,
  });
  render(
    <>
      {note?.render({
        nudge: 0,
        openModelPicker: () => {},
        pickModel: () => {},
      })}
    </>,
  );
  return screen.queryAllByRole("button").map((button) => button.textContent);
}

it("offers Choose model only where that computer lists a model to choose", () => {
  expect(buttons(refused("no-model"))).toEqual(["Run here", "Choose model"]);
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

describe("a message moved here that this computer refused", () => {
  const THIS_COMPUTER = osConventions().computer;
  const hereName = thisComputerInLine();

  it("offers a model to choose while the chat's is missing here", () => {
    expect(
      buttons(refused("no-model"), {
        here: { hasModel: false },
        modelName: "Claude Sonnet 5.5",
        name: hereName,
      }),
    ).toEqual(["Choose model"]);
    screen.getByText(`${THIS_COMPUTER} doesn’t have Claude Sonnet 5.5`);
  });

  it("offers to run it once this computer has the model", () => {
    expect(
      buttons(refused("no-model"), {
        here: { hasModel: true },
        modelName: "Claude Sonnet 5.5",
        name: hereName,
      }),
    ).toEqual(["Run here"]);
    screen.getByText(`${THIS_COMPUTER} couldn’t run this message`);
  });
});

it("offers another computer awake beside this one while a message waits on one asleep", () => {
  expect(
    buttons(
      { ...refused(""), status: "waiting" },
      { asleep: true, offer: { name: "Office PC", onRun: () => {} } },
    ),
  ).toEqual(["Run here", "Run on Office PC"]);
});

it("offers to run a moved message its first computer finished on the new one too", () => {
  expect(buttons(refused("finished"))).toEqual(["", "Run on MacBook Air too"]);
  screen.getByText("Studio Mac finished before it could stop");
});

it.each([
  ["workspace:/Notes/plan.md", undefined],
  ["attachments/msg/plan.md", undefined],
  ["/Users/mac-user/Instrument/plan.md", undefined],
  ["/Users/mac-user/Desktop/plan.md", "file"],
  [String.raw`C:\Users\windows-user\plan.md`, "file"],
])("keeps a message with %s where it was sent: %s", (filePath, kept) => {
  const id = StoreId.newMessageId();
  const sessionId = StoreId.newSessionId();
  const createdAt = new Date(0);
  const metadata = {
    createdAt,
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  };
  expect(
    keptHereBy(
      [
        {
          id,
          metadata: { createdAt, sessionId },
          parts: [
            {
              data: {
                files: [
                  {
                    filename: "plan.md",
                    // As the records name it, which the check reads.
                    filePath: filePath as never,
                    mimeType: "text/plain",
                    modifiedAt: 0,
                    size: 1,
                  },
                ],
              },
              metadata,
              type: "data-attachments",
            },
          ],
          role: "user",
        },
      ],
      "/Users/mac-user/Instrument",
    ),
  ).toBe(kept);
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
