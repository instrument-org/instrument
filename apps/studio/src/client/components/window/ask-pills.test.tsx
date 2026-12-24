import { renderWithProviders } from "@/tests/render";
import { describe, expect, it } from "vitest";

import { SentAsksNote } from "./ask-pills";

const PLAN = { name: "launch-plan.md", path: "/work/launch-plan.md" };
const PRICES = { name: "pricing.csv", path: "/work/pricing.csv" };

/** What each chip under a sent message reads. */
function labelsOf(
  asks: Parameters<typeof SentAsksNote>[0]["data"]["asks"],
): (null | string)[] {
  const { container } = renderWithProviders(<SentAsksNote data={{ asks }} />);
  return [
    ...container.querySelectorAll('[data-slot="ask-chip"] [tabindex]'),
  ].map((label) => label.textContent);
}

describe("a comment's chip", () => {
  it.each([
    [
      "the words typed, then the lines without the kind of block",
      { instruction: "Give them a month", target: "Paragraph · lines 5-7" },
      "Give them a month · lines 5-7",
    ],
    [
      "a place that ends in no lines, whole",
      { instruction: "Round these", target: "3 rows · Price" },
      "Round these · 3 rows · Price",
    ],
    [
      "the marked text in quotes where nothing was typed",
      { excerpt: "Growth goes up", instruction: "", target: "line 12" },
      "“Growth goes up” · line 12",
    ],
    [
      "only the place for marked cells",
      {
        excerpt: "| Row | Price |\n| --- | --- |\n| 2 | $79 |",
        instruction: "",
        target: "row 2 · Price · line 3",
      },
      "row 2 · Price · line 3",
    ],
    [
      "only the place with neither",
      { instruction: "", target: "Paragraph · line 9" },
      "Paragraph · line 9",
    ],
  ])("says %s", (_case, ask, label) => {
    expect(labelsOf([{ ...ask, file: PLAN }])).toEqual([label]);
  });

  it("names the file in place of the lines where the comments are on two", () => {
    expect(
      labelsOf([
        { file: PLAN, instruction: "Give them a month", target: "line 5" },
        { file: PRICES, instruction: "", target: "row 2 · line 3" },
      ]),
    ).toEqual([
      "Give them a month · launch-plan.md",
      "pricing.csv · row 2 · line 3",
    ]);
  });
});
