import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestDecision = vi.hoisted(() => vi.fn());

vi.mock("@instrument-org/ai-gateway/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/ai-gateway/electron")
  >()),
  requestDecision,
}));

const { DecisionRequestError } =
  await import("@instrument-org/ai-gateway/electron");
const { askDecisionModel, decisionModelAvailable } =
  await import("./decision-model");

// Only the type matters to which providers can reach the model.
const configs = [
  { type: "openrouter" },
] as unknown as AIGatewayProviderConfig.Type[];
const body = { questions: {}, state: {} };
const activity = { purpose: "emoji-suggestion" as const };
/** What the platform last said of decisions; nothing unless a test says. */
let decisionsAvailable: boolean | undefined;
const hosted = { isHostedFeatureAvailable: () => decisionsAvailable };
const answer = { answers: {}, model: "typesafe/jev-1.13" };

describe("askDecisionModel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(async () => {
    // Ends any minute left alone by a test, so the next starts reachable.
    vi.advanceTimersByTime(60_000);
    requestDecision.mockResolvedValueOnce(answer);
    await askDecisionModel({ body, configs, hosted, activity });
    requestDecision.mockReset();
    vi.useRealTimers();
  });

  it("sends nothing with no provider that reaches the model", async () => {
    expect(decisionModelAvailable([], hosted)).toBe(false);
    await expect(
      askDecisionModel({ body, configs: [], hosted, activity }),
    ).resolves.toBe(undefined);
    expect(requestDecision).not.toHaveBeenCalled();
  });

  it("leaves the model alone for a minute after the provider refuses", async () => {
    requestDecision.mockRejectedValueOnce(
      new DecisionRequestError("no provider for instrument/decision", 503),
    );
    await expect(
      askDecisionModel({ body, configs, hosted, activity }),
    ).rejects.toThrow();
    expect(decisionModelAvailable(configs, hosted)).toBe(false);
    await expect(
      askDecisionModel({ body, configs, hosted, activity }),
    ).resolves.toBe(undefined);
    expect(requestDecision).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    expect(decisionModelAvailable(configs, hosted)).toBe(true);
  });

  // A signed-in account with no plan, running on its own ChatGPT or Claude:
  // every ask is refused, which is no fault and no reason to ask again soon.
  it.each([
    { code: "subscription-required", status: 402 },
    { code: "usage-limit-exceeded", status: 429 },
  ] as const)(
    "answers nothing for ten minutes after the plan refuses ($status)",
    async ({ code, status }) => {
      requestDecision.mockRejectedValueOnce(
        new DecisionRequestError("refused", status, { code }),
      );
      await expect(
        askDecisionModel({ body, configs, hosted, activity }),
      ).resolves.toBe(undefined);
      vi.advanceTimersByTime(9 * 60_000);
      expect(decisionModelAvailable(configs, hosted)).toBe(false);
      vi.advanceTimersByTime(60_000);
      expect(decisionModelAvailable(configs, hosted)).toBe(true);
      expect(requestDecision).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps asking after a request the provider calls malformed", async () => {
    requestDecision.mockRejectedValueOnce(
      new DecisionRequestError("too many options", 400),
    );
    await expect(
      askDecisionModel({ body, configs, hosted, activity }),
    ).rejects.toThrow();
    expect(decisionModelAvailable(configs, hosted)).toBe(true);
  });
});

describe("the platform's word on decisions", () => {
  const signedIn = [
    { type: "instrument" },
  ] as unknown as AIGatewayProviderConfig.Type[];
  const both = [...configs, ...signedIn];

  afterEach(() => {
    decisionsAvailable = undefined;
    requestDecision.mockReset();
  });

  it("asks nothing through the Instrument sign-in while its plan refuses decisions", async () => {
    decisionsAvailable = false;

    expect(decisionModelAvailable(signedIn, hosted)).toBe(false);
    await expect(
      askDecisionModel({ body, configs: signedIn, hosted, activity }),
    ).resolves.toBe(undefined);
    expect(requestDecision).not.toHaveBeenCalled();
  });

  it("still asks through an OpenRouter key while the sign-in's plan refuses", async () => {
    decisionsAvailable = false;
    requestDecision.mockResolvedValueOnce(answer);

    expect(decisionModelAvailable(both, hosted)).toBe(true);
    await askDecisionModel({ body, configs: both, hosted, activity });
    expect(requestDecision).toHaveBeenCalledTimes(1);
    expect(requestDecision.mock.calls[0]?.[0]).toMatchObject({
      config: { type: "openrouter" },
    });
  });

  it.each([true, undefined])(
    "asks through the sign-in when the platform says %s",
    (value) => {
      decisionsAvailable = value;
      expect(decisionModelAvailable(signedIn, hosted)).toBe(true);
    },
  );
});
