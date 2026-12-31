import { parseDecide } from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import { decideAnswerSummary, decideAnswerText } from "./decide-answer-text";

it("says what is ticked, what is not, and the notes, by name unless two share one", () => {
  const { button, lines } = parseDecide(
    [
      "button: Change limits",
      "- [x] **Slack**: $2,000 to $250",
      "- [x] **Travel**: $10,000 to $3,000",
      "- [ ] **Priya**: card ending 1204",
      "- [ ] **Priya**: card ending 8891",
    ].join("\n"),
  );
  expect(
    decideAnswerText(
      button,
      [
        { checked: true, item: "Slack: $2,000 to $250" },
        { checked: true, item: "Travel", note: "make this one $4,000" },
        { checked: false, item: "Priya: card ending 1204" },
        { checked: false, item: "Priya: card ending 8891" },
      ],
      lines,
    ),
  ).toMatchInlineSnapshot(`
    "Change limits:
    - Slack
    - Travel (make this one $4,000)

    Leave these alone:
    - Priya: card ending 1204
    - Priya: card ending 8891"
  `);
});

it("turns the whole list down in words of its own, and keeps the notes", () => {
  const { button, lines } = parseDecide(
    "button: Archive these\n- [x] **Attic**: empty\n- [x] **Porch**: painted",
  );
  const answers = [
    { checked: false, item: "Attic: empty", note: "not yet" },
    { checked: false, item: "Porch: painted" },
  ];
  const text = decideAnswerText(button, answers, lines);
  expect(text).toBe("None of these:\n- Attic (not yet)\n- Porch");
  expect(decideAnswerSummary(text, { lines: answers })).toEqual({
    act: "None of these",
    facts: "1 note",
  });
});
