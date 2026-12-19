import { describe, expect, it } from "vitest";

import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { effortKeepsCache, suggestionsFrom } from "./next-message";

describe("suggestionsFrom", () => {
  it.each([
    ["> Yes, save it", ["Yes, save it"]],
    ["> Summarize both\n> Compare them", ["Summarize both", "Compare them"]],
    [
      "They asked for two.\n>Guárdalo como PDF\nporque lo pidió",
      ["Guárdalo como PDF"],
    ],
    ['> "ok, try again"', ["ok, try again"]],
    ["> One\n> Two\n> Three\n> Four", ["One", "Two", "Three"]],
    ["> Save it\n> save it", ["Save it"]],
    ["<think>\n> Maybe this\n</think>\n> Save it", ["Save it"]],
    [`> Do ${"this and that ".repeat(12)}\n> ????`, []],
    ["NONE", []],
    ["> NONE", []],
    ["The chat ended on a thanks, so there is nothing to suggest.", []],
    ["", []],
  ])("reads %j as %j", (answer, expected) => {
    expect(suggestionsFrom(answer)).toEqual(expected);
  });
});

describe("effortKeepsCache", () => {
  it.each([
    {
      case: "Claude on Anthropic's API, which drops cached messages when effort changes",
      expected: false,
      model: createMockAIGatewayModel({
        author: "anthropic",
        canonicalId: "claude-haiku-5.5",
        provider: "anthropic",
      }),
    },
    {
      case: "Claude through a Claude account, asked through Claude Code",
      expected: true,
      model: createMockAIGatewayModel({
        author: "anthropic",
        canonicalId: "claude-sonnet-5.5",
        provider: "claude-account",
      }),
    },
    {
      case: "a ChatGPT account, cached on the prompt alone",
      expected: true,
      model: createMockAIGatewayModel({
        author: "openai",
        canonicalId: "gpt-6.2-sol",
        provider: "chatgpt-account",
      }),
    },
  ])("$case", ({ expected, model }) => {
    expect(effortKeepsCache(model)).toBe(expected);
  });
});
