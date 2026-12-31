import { expect, it } from "vitest";

import { planUsageWarningText } from "./plan-usage";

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
