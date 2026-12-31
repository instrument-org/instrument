import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type RecordedStep, replayStep } from "./step-fixtures";

// How Claude Code reports a spent weekly limit, from its stream-json output
// against a mock API (anthropics/claude-code#103820), in the orders it has
// been seen to arrive: the rejected report first, as it should; no rejected
// report at all (#103820, and #115892 for the five-hour window); the report
// only after the result (#103253); and a result with no assistant message.
const fixtures = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures", "usage-limit-failures.json"),
    "utf8",
  ),
) as Record<string, RecordedStep>;

// The failure came at 19:18 UTC; "resets 11am (UTC)" is the next morning.
const FAILED_AT = new Date("2026-10-19T19:18:37Z");
const RESETS_AT = 1_792_494_000;

beforeEach(() => {
  vi.useFakeTimers({ now: FAILED_AT, toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a spent Claude plan", () => {
  it.each(Object.keys(fixtures))(
    "stops as a usage limit with its reset: %s",
    async (name) => {
      const step = fixtures[name];
      if (!step) {
        throw new Error(`no fixture ${name}`);
      }
      const failure = await replayStep(step).catch((error: unknown) => error);
      expect(failure).toMatchObject({ isRetryable: false, statusCode: 429 });
      expect(
        JSON.parse((failure as { responseBody: string }).responseBody),
      ).toMatchObject({
        error: {
          limit: "seven_day",
          resets_at: RESETS_AT,
          type: "claude_account_usage_limit_exceeded",
        },
      });
    },
  );
});

// A refusal for usage credits, in the shape the Agent SDK's
// `SDKRateLimitInfo` declares (`errorCode`, `overageDisabledReason`) and in
// Claude Code's own words for it.
const creditFixtures = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, "fixtures", "credits-failures.json"),
    "utf8",
  ),
) as Record<string, RecordedStep>;

describe("a Claude account out of usage credits", () => {
  it.each([
    {
      limit: "seven_day",
      name: "plan-and-credits-spent",
      resetsAt: RESETS_AT,
    },
    { limit: undefined, name: "model-needs-credits", resetsAt: undefined },
  ])("stops for credits: $name", async ({ limit, name, resetsAt }) => {
    const step = creditFixtures[name];
    if (!step) {
      throw new Error(`no fixture ${name}`);
    }
    const failure = await replayStep(step).catch((error: unknown) => error);
    expect(failure).toMatchObject({ isRetryable: false, statusCode: 402 });
    expect(
      JSON.parse((failure as { responseBody: string }).responseBody),
    ).toEqual({
      error: {
        ...(limit !== undefined && { limit }),
        message: expect.any(String),
        ...(resetsAt !== undefined && { resets_at: resetsAt }),
        type: "claude_account_credits_required",
      },
    });
  });
});
