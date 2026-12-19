import { describe, expect, it } from "vitest";

import { replayStep } from "./step-fixtures";

describe("a step on extra usage", () => {
  it("says so in the finish's plan usage", async () => {
    const { parts } = await replayStep({
      builtInTools: [],
      messages: [
        {
          // A plan past its five-hour limit, going on from extra usage.
          rate_limit_info: {
            isUsingOverage: true,
            overageStatus: "allowed",
            rateLimitType: "five_hour",
            resetsAt: 1_800_000_000,
            status: "rejected",
          },
          type: "rate_limit_event",
        },
        {
          is_error: false,
          modelUsage: {},
          result: "Hello",
          subtype: "success",
          type: "result",
        },
      ],
      tools: [],
    });
    const finish = parts.find((part) => part.type === "finish");
    expect(finish?.providerMetadata).toMatchObject({
      "claude-account": {
        rateLimit: { isUsingOverage: true, resetsAt: 1_800_000_000 },
      },
    });
  });
});
