import { beforeEach, describe, expect, it } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { firstSentence } from "./fetch-models/map-openrouter-shaped-model";
import {
  applyServedModelDetails,
  modelDetailsFor,
  servedContextLength,
  servedPriceStep,
  withServedImageInput,
} from "./model-details";

function model(
  provider: string,
  extra: Record<string, unknown> = {},
): AIGatewayModel.Type {
  const params = { provider, providerConfigId: "pc_1" };
  return AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: "claude-sonnet-5",
    features: ["inputText", "outputText"],
    name: "Claude Sonnet 5",
    params,
    providerId: "claude-sonnet-5",
    providerName: "Provider",
    tags: [],
    uri: `anthropic/claude-sonnet-5?provider=${provider}&providerConfigId=pc_1`,
    ...extra,
  });
}

const SONNET = {
  contextLength: 1_000_000,
  description: "Everyday Claude agent model",
  inputs: ["image", "pdf"],
  pricing: { input: 2, output: 10 },
  releasedAt: "2026-06-29",
};

beforeEach(() => {
  applyServedModelDetails({
    details: { anthropic: { "claude-sonnet-5": SONNET } },
  });
});

describe("modelDetailsFor", () => {
  it("fills a key's model from what our API serves, a dated snapshot included", () => {
    expect(
      modelDetailsFor(
        model("anthropic", { providerId: "claude-sonnet-5-20260629" }),
      ),
    ).toEqual({ ...SONNET, dateKind: "released" });
  });

  it("gives an account its provider's entry, with no price", () => {
    const details = modelDetailsFor(model("claude-account"));

    expect(details.description).toBe(SONNET.description);
    expect(details).not.toHaveProperty("pricing");
  });

  it("reads OpenRouter's own list, dated by when OpenRouter added it", () => {
    expect(
      modelDetailsFor(
        model("openrouter", {
          contextLength: 200_000,
          description: "OpenRouter's sentence.",
          features: ["inputText", "inputFile", "outputText"],
          pricing: { input: 1, output: 4 },
          providerId: "anthropic/claude-sonnet-5",
          releasedAt: "2026-07-01",
        }),
      ),
    ).toEqual({
      contextLength: 200_000,
      dateKind: "added",
      description: "OpenRouter's sentence.",
      inputs: ["pdf"],
      openRouterUrl: "https://openrouter.ai/anthropic/claude-sonnet-5",
      pricing: { input: 1, output: 4 },
      releasedAt: "2026-07-01",
    });
  });

  it("shows our own model's link and no price", () => {
    const details = modelDetailsFor(
      model("instrument", {
        aboutUrl: "https://www.anthropic.com/claude/haiku",
        pricing: { input: 1, output: 5 },
      }),
    );

    expect(details.aboutUrl).toBe("https://www.anthropic.com/claude/haiku");
    expect(details).not.toHaveProperty("pricing");
  });

  it("keeps the last details when a document has none", () => {
    applyServedModelDetails({ connections: {} });

    expect(modelDetailsFor(model("anthropic")).description).toBe(
      SONNET.description,
    );
  });
});

describe("withServedImageInput", () => {
  const assumed = {
    assumesImageInput: true,
    features: ["inputText", "outputText", "inputImage"],
  };

  it("settles a guess by the inputs our API serves", () => {
    applyServedModelDetails({
      details: {
        deepseek: { reader: { inputs: [] }, seer: { inputs: ["image"] } },
      },
    });
    const settle = (providerId: string) =>
      withServedImageInput(model("deepseek", { ...assumed, providerId }));

    expect(settle("reader").features).toEqual(["inputText", "outputText"]);
    expect(settle("seer").features).toContain("inputImage");
    expect(settle("seer")).not.toHaveProperty("assumesImageInput");
    // Nothing is served for it, so the guess is still one, and not claimed.
    expect(settle("unheard-of")).toMatchObject(assumed);
    expect(modelDetailsFor(settle("unheard-of")).inputs).toEqual([]);
  });

  it("leaves what a list itself says", () => {
    const listed = model("anthropic", { features: ["inputText"] });
    expect(withServedImageInput(listed)).toEqual(listed);
  });
});

describe("servedContextLength", () => {
  it("reads the window our API serves for an account's model", () => {
    expect(
      servedContextLength(model("grok-account", { providerId: "x" })),
    ).toBe(undefined);
    expect(servedContextLength(model("claude-account"))).toBe(
      SONNET.contextLength,
    );
  });
});

describe("servedPriceStep", () => {
  it("gives a key's model its served step, a subscription none", () => {
    applyServedModelDetails({
      details: {
        anthropic: {
          "claude-haiku-5-5": {
            inputs: [],
            pricing: {
              higherPriceFromPromptTokens: 100_000,
              input: 0.1,
              output: 0.5,
            },
          },
        },
      },
    });
    const haiku = { providerId: "claude-haiku-5-5" };

    expect(servedPriceStep(model("anthropic", haiku))).toBe(100_000);
    expect(servedPriceStep(model("claude-account", haiku))).toBe(undefined);
  });
});

describe("firstSentence", () => {
  it.each([
    {
      expected: "GPT-6.1 Luna is fast, e.g. for code.",
      text: "GPT-6.1 Luna is fast, e.g. for code. It also\n  reads images.",
    },
    { expected: "No stop at all", text: "No stop at all" },
    { expected: undefined, text: "  " },
  ])("reads $expected", ({ expected, text }) => {
    expect(firstSentence(text)).toBe(expected);
  });
});
