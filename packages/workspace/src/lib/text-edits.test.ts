import { expect, it } from "vitest";

import { textEdits } from "./text-edits";

const BEFORE = `Check three mills. Use each mill's own page.

- If a price moved more than 5%, put that first.
- Say which is cheapest.`;

it.each([
  [
    "a sentence reworded, beside one left alone",
    BEFORE.replace("5%", "10%"),
    [
      {
        after: "If a price moved more than 10%, put that first.",
        before: "If a price moved more than 5%, put that first.",
      },
    ],
  ],
  ["one added", `${BEFORE}\nAlso check rye.`, [{ after: "Also check rye." }]],
  [
    "one taken out",
    BEFORE.replace(" Use each mill's own page.", ""),
    [{ before: "Use each mill's own page." }],
  ],
  [
    "one moved, a list numbered and lines spaced differently, which is no change",
    `- Say which is cheapest.\n\n\nCheck three mills.\nUse each   mill's own page.\n---\n1. If a price moved more than 5%, put that first.\n`,
    [],
  ],
])("finds %s", (_, after, edits) => {
  expect(textEdits(BEFORE, after)).toEqual(edits);
});
