import { createAnthropic } from "@ai-sdk/anthropic";
import { createGateway } from "@ai-sdk/gateway";
import { createOpenAI } from "@ai-sdk/openai";
import {
  type LanguageModelV4,
  type LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";

import { withPlainToolFailures } from "./plain-tool-failures";

const FAILURE = 'Exit code: 1\n\nCommand output:\n\ncat: "a b": No such file';

const PROMPT: LanguageModelV4Prompt = [
  { content: [{ text: "Read it.", type: "text" }], role: "user" },
  {
    content: [
      {
        input: { command: 'cat "a b"' },
        toolCallId: "call_1",
        toolName: "bash",
        type: "tool-call",
      },
    ],
    role: "assistant",
  },
  {
    content: [
      {
        output: { type: "error-text", value: FAILURE },
        toolCallId: "call_1",
        toolName: "bash",
        type: "tool-result",
      },
    ],
    role: "tool",
  },
];

/** The tool message of the body a model would have sent. */
async function sentResult(
  build: (settings: {
    apiKey: string;
    fetch: typeof globalThis.fetch;
  }) => LanguageModelV4,
) {
  let body: Record<string, unknown[]> = {};
  const model = build({
    apiKey: "test",
    fetch: (_url, init) => {
      // Every SDK here writes its body as a JSON string.
      body = JSON.parse(init?.body as string) as typeof body;
      return Promise.reject(new Error("captured"));
    },
  });
  await expect(
    withPlainToolFailures(model).doGenerate({ prompt: PROMPT }),
  ).rejects.toThrow();
  return (body.input ?? body.messages ?? body.prompt)?.at(-1);
}

describe("withPlainToolFailures", () => {
  it("sends OpenAI's Responses API the text the tool wrote", async () => {
    expect(
      await sentResult((settings) => createOpenAI(settings).responses("gpt-6")),
    ).toMatchObject({ output: FAILURE });
  });

  it("sends OpenAI's Chat Completions API the text the tool wrote", async () => {
    expect(
      await sentResult((settings) => createOpenAI(settings).chat("gpt-6")),
    ).toMatchObject({ content: FAILURE });
  });

  it.each([
    ["openai/gpt-6", "text"],
    ["anthropic/claude-haiku-5.5", "error-text"],
  ])("hands Vercel's gateway %s's failure as %s", async (modelId, type) => {
    expect(
      await sentResult((settings) => createGateway(settings)(modelId)),
    ).toMatchObject({ content: [{ output: { type, value: FAILURE } }] });
  });

  it("keeps Anthropic's failure flag", async () => {
    expect(
      await sentResult((settings) => createAnthropic(settings)("claude-x")),
    ).toMatchObject({ content: [{ content: FAILURE, is_error: true }] });
  });
});
