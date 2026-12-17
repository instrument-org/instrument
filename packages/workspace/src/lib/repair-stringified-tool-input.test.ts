import { type JSONSchema7 } from "ai";
import { describe, expect, it } from "vitest";

import { parseStringifiedArguments } from "./repair-stringified-tool-input";

const schema = {
  properties: {
    filePath: { type: "string" },
    parameters: { type: "object" },
    prompt: { type: "string" },
    sourceImages: { items: { type: "string" }, type: "array" },
  },
  type: "object",
} satisfies JSONSchema7;

function repair(input: Record<string, unknown>) {
  const out = parseStringifiedArguments({
    input: JSON.stringify(input),
    schema,
  });
  return out === undefined ? undefined : (JSON.parse(out) as unknown);
}

describe("parseStringifiedArguments", () => {
  it("parses an array and an object sent as JSON text", () => {
    expect(
      repair({
        filePath: "stickers/fox",
        parameters: '{"quality":"high"}',
        prompt: "a fox",
        sourceImages: '["a.png", "b.png"]',
      }),
    ).toEqual({
      filePath: "stickers/fox",
      parameters: { quality: "high" },
      prompt: "a fox",
      sourceImages: ["a.png", "b.png"],
    });
  });

  it("leaves a string field holding JSON text alone", () => {
    expect(repair({ prompt: '["not", "an", "array"]' })).toBeUndefined();
  });

  it("leaves text that is not the kind the schema names", () => {
    expect(
      repair({ parameters: "quality: high", sourceImages: '{"a":1}' }),
    ).toBeUndefined();
  });
});
