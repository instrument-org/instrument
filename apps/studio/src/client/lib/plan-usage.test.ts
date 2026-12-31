import { expect, it } from "vitest";

import { planUsageLeft, planUsageWarningText } from "./plan-usage";

it("moves the reset under the title, behind the account, where there are several", () => {
  const now = new Date(2026, 11, 17, 12);
  const warning = {
    key: "claude-account/five_hour",
    percent: 86,
    period: "this session",
    resetsAt: new Date(2026, 11, 17, 15, 40),
  };
  expect([
    planUsageWarningText(warning, now),
    planUsageWarningText(warning, now, "sam@finchmail.example"),
  ]).toMatchInlineSnapshot(`
    [
      {
        "title": "You’ve used 86% of your Claude plan for this session. It resets at 3:40 PM.",
      },
      {
        "line": "sam@finchmail.example · Resets at 3:40 PM",
        "title": "You’ve used 86% of your Claude plan for this session.",
      },
    ]
  `);
});

it.each([
  {
    left: 38,
    name: "the fullest limit's",
    windows: [
      { label: "5-hour", used: 18 },
      { label: "Weekly", used: 62 },
    ],
  },
  {
    left: 0,
    name: "its own family's week",
    windows: [
      { label: "Weekly", used: 62 },
      { label: "Sonnet weekly", used: 99.6 },
    ],
  },
  {
    left: 38,
    name: "none of another family's week",
    windows: [
      { label: "Weekly", used: 62 },
      { label: "Opus weekly", used: 100 },
    ],
  },
  {
    left: 38,
    name: "a limit that started over since as empty",
    windows: [
      { label: "5-hour", resetsAt: "2026-12-17T11:00:00Z", used: 100 },
      { label: "Weekly", resetsAt: "2026-12-20T11:00:00Z", used: 62 },
    ],
  },
  { left: undefined, name: "nothing where no limit was read", windows: [] },
])("counts what is left for Sonnet: $name", ({ left, windows }) => {
  expect(
    planUsageLeft(
      { windows: windows.map((each) => ({ resetsAt: undefined, ...each })) },
      { modelName: "Claude Sonnet 5.6", now: new Date("2026-12-17T12:00:00Z") },
    ),
  ).toBe(left);
});
