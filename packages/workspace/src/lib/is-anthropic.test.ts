import type { ModelMessage } from "ai";

import { describe, expect, it } from "vitest";

import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { addCacheControlToMessages } from "./add-cache-control";
import { isAnthropic } from "./is-anthropic";

/** Auto as our gateway lists it, resolving to `sourceModelId` right now. */
function auto({
  maker,
  sourceModelId,
}: {
  maker?: string;
  sourceModelId?: string;
}) {
  return {
    ...createMockAIGatewayModel({
      author: "instrument",
      canonicalId: "auto",
      provider: "instrument",
      providerId: "instrument/auto",
    }),
    maker,
    sourceModelId,
  };
}

describe("isAnthropic", () => {
  it.each([
    {
      case: "Auto resolving to Claude",
      expected: true,
      model: auto({ sourceModelId: "anthropic/claude-haiku-5.5" }),
    },
    {
      case: "Auto resolving to another maker's model",
      expected: false,
      model: auto({ sourceModelId: "openai/gpt-6-luna" }),
    },
    {
      case: "Auto resolving elsewhere while its maker still reads anthropic",
      expected: false,
      model: auto({ maker: "anthropic", sourceModelId: "openai/gpt-6-luna" }),
    },
    {
      case: "Auto from a gateway naming only its maker",
      expected: true,
      model: auto({ maker: "anthropic" }),
    },
    {
      case: "Auto from a gateway naming neither",
      expected: false,
      model: auto({}),
    },
    {
      case: "an Anthropic model by author",
      expected: true,
      model: createMockAIGatewayModel({ author: "anthropic" }),
    },
    {
      case: "any other model",
      expected: false,
      model: createMockAIGatewayModel(),
    },
  ])("$case -> $expected", ({ expected, model }) => {
    expect(isAnthropic(model)).toBe(expected);
  });
});

describe("addCacheControlToMessages on Auto resolving to Claude", () => {
  it("marks the system prompt and the last two messages", () => {
    const messages: ModelMessage[] = [
      { content: "system", role: "system" },
      { content: [{ text: "first", type: "text" }], role: "user" },
      { content: [{ text: "reply", type: "text" }], role: "assistant" },
      { content: [{ text: "second", type: "text" }], role: "user" },
    ];

    const marked = addCacheControlToMessages({
      messages,
      model: auto({ sourceModelId: "anthropic/claude-haiku-5.5" }),
    });

    expect(
      marked.map(
        (message) =>
          `${message.role}: ${JSON.stringify(message).includes('"cacheControl"') ? "marked" : "unmarked"}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "system: marked",
        "user: unmarked",
        "assistant: marked",
        "user: marked",
      ]
    `);
  });

  it.each([
    { expected: ["system", "tool", "assistant", "user"], systems: 1 },
    { expected: ["system", "system", "tool", "user"], systems: 2 },
  ])(
    "marks the kept call's result and four messages at most, with $systems system message(s)",
    ({ expected, systems }) => {
      const messages: ModelMessage[] = [
        ...Array.from({ length: systems }, () => ({
          content: "system",
          role: "system" as const,
        })),
        ...["kept", "later"].flatMap((toolCallId): ModelMessage[] => [
          {
            content: [
              { input: {}, toolCallId, toolName: "bash", type: "tool-call" },
            ],
            role: "assistant",
          },
          {
            content: [
              {
                output: { type: "text", value: toolCallId },
                toolCallId,
                toolName: "bash",
                type: "tool-result",
              },
            ],
            role: "tool",
          },
        ]),
        { content: [{ text: "reply", type: "text" }], role: "assistant" },
        { content: [{ text: "second", type: "text" }], role: "user" },
      ];

      const marked = addCacheControlToMessages({
        keptThroughCall: "kept",
        messages,
        model: auto({ sourceModelId: "anthropic/claude-haiku-5.5" }),
      }).filter((message) =>
        JSON.stringify(message).includes('"cacheControl"'),
      );

      expect(marked.map((message) => message.role)).toEqual(expected);
      expect(JSON.stringify(marked)).toContain('"value":"kept"');
    },
  );
});
