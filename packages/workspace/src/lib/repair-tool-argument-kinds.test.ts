import { type JSONSchema7 } from "ai";
import { describe, expect, it } from "vitest";

import { repairArgumentKinds } from "./repair-tool-argument-kinds";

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
  const out = repairArgumentKinds({
    input: JSON.stringify(input),
    schema,
  });
  return out === undefined ? undefined : (JSON.parse(out) as unknown);
}

describe("repairArgumentKinds", () => {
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

  it("unwraps a one-item array of text where a string is taken", () => {
    expect(repair({ prompt: ["a fox"] })).toEqual({ prompt: "a fox" });
  });

  it("leaves an array of several strings where a string is taken", () => {
    expect(repair({ prompt: ["a fox", "a hen"] })).toBeUndefined();
  });

  it("leaves text that is not the kind the schema names", () => {
    expect(
      repair({ parameters: "quality: high", sourceImages: '{"a":1}' }),
    ).toBeUndefined();
  });
});
