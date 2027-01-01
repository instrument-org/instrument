import { expect, it } from "vitest";

import { decideLineDetail, decideLineName, parseDecide } from "./parse-decide";

const LINES = "- [x] **Kitchen remodel**: done in March\n- [ ] Tax scans";
const LIST = {
  button: "Archive these",
  lines: [
    { checked: true, markdown: "**Kitchen remodel**: done in March" },
    { checked: false, markdown: "Tax scans" },
  ],
  rest: [],
  title: "Folders to archive",
};

it.each([
  ["settings", `title: Folders to archive\nbutton: Archive these\n${LINES}`],
  [
    "front matter with a list of actions",
    `---\ntitle: "Folders to archive"\nactions:\n- Archive these\n---\n\n${LINES}`,
  ],
])("reads a list under %s", (_, source) => {
  expect(parseDecide(source)).toEqual(LIST);
});

it("keeps a line it can't tick, and has a button when none is named", () => {
  expect(parseDecide(`${LINES}\nThe rest are recent.`)).toMatchObject({
    button: "Send",
    lines: LIST.lines,
    rest: ["The rest are recent."],
  });
});

it("offers an item written with no box, unticked and in its place", () => {
  expect(
    parseDecide("- [x] Kitchen\n- Attic\n  - since May\n- [x] Porch"),
  ).toMatchObject({
    lines: [
      { checked: true, markdown: "Kitchen" },
      { checked: false, markdown: "Attic" },
      { checked: true, markdown: "Porch" },
    ],
    rest: ["  - since May"],
  });
});

it.each([
  ["**Slack**: spends $140", "Spends $140"],
  ["**Slack:** $2,000 to $250", "$2,000 to $250"],
  ["**Phone** \u2014 iPhone only", "iPhone only"],
  ["**Fee** -$40 a month", "-$40 a month"],
  ["Slack", ""],
])("reads what %s says after its name", (markdown, detail) => {
  expect(decideLineDetail({ checked: true, markdown })).toBe(detail);
});

it("names a line by its bold lead, colon inside or out", () => {
  const name = (markdown: string) =>
    decideLineName({ checked: true, markdown });
  expect(name("**Slack**: $2,000 to $250")).toBe("Slack");
  expect(name("**Slack:** $2,000 to $250")).toBe("Slack");
  expect(name("Slack")).toBe("Slack");
});
