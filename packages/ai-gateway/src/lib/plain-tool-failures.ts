import {
  type LanguageModelV4,
  type LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { type LanguageModelMiddleware, wrapLanguageModel } from "ai";

/**
 * `model` with a failed tool call's result sent as the text the tool wrote.
 *
 * OpenAI's APIs have no flag for a failed call, so `@ai-sdk/openai` sends one
 * as `{"error":"…"}`: a command's output arrives as one line of JSON, its line
 * breaks and quotes escaped. Our tools' failures say so in their own words
 * (`Exit code: 1`), which is what every other provider's model reads and how
 * Codex sends OpenAI its own. Providers with a flag (Anthropic, Google) keep it.
 */
export function withPlainToolFailures(model: LanguageModelV4): LanguageModelV4 {
  return wrapsToolFailures(model)
    ? wrapLanguageModel({ middleware: plainToolFailures, model })
    : model;
}

/** Vercel's gateway runs the same SDK on its side, by the vendor it serves. */
function wrapsToolFailures({ modelId, provider }: LanguageModelV4) {
  return (
    provider.startsWith("openai.") ||
    (provider === "gateway" && modelId.startsWith("openai/"))
  );
}

const plainToolFailures: LanguageModelMiddleware = {
  specificationVersion: "v4",
  transformParams: ({ params }) =>
    Promise.resolve({ ...params, prompt: params.prompt.map(plainFailures) }),
};

function plainFailures(
  message: LanguageModelV4Prompt[number],
): LanguageModelV4Prompt[number] {
  if (message.role !== "tool") {
    return message;
  }
  return {
    ...message,
    content: message.content.map((part) => {
      if (part.type !== "tool-result") {
        return part;
      }
      const { output } = part;
      switch (output.type) {
        case "error-text": {
          return { ...part, output: { ...output, type: "text" as const } };
        }
        case "error-json": {
          return { ...part, output: { ...output, type: "json" as const } };
        }
        case "content":
        case "execution-denied":
        case "json":
        case "text": {
          return part;
        }
      }
    }),
  };
}
