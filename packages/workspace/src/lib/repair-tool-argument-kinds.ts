import { type JSONSchema7 } from "ai";

/**
 * Parse the top-level arguments a model sent as JSON text where the tool's
 * schema takes an array or an object, and unwrap a one-item array of text
 * where it takes a string.
 *
 * Measured on Claude through the Claude account: `generate_image` calls came
 * with `sourceImages` as `"[\"a.png\",\"b.png\"]"` and `parameters` as a JSON
 * object in a string. Validation refused each, the model resent the same
 * shape, and on a second refusal it dropped the references or worked around
 * the tool with a script; nine of twelve image calls in one chat failed this
 * way. Amazon Ergo 1.0 did the reverse: `web_search` calls with `query` as
 * `["…"]`, 20 of 64 searches in one run. An array of several strings is left
 * alone, since it may be several searches meant as several calls.
 *
 * Runs only on a call that has already failed validation, and the repaired
 * input is validated again, so a string the tool really takes is never
 * changed on a call that would have run. Only a value whose text parses to the
 * kind the schema names is replaced.
 *
 * Returns the repaired input as JSON, or undefined when nothing changed.
 */
export function repairArgumentKinds({
  input,
  schema,
}: {
  input: string;
  schema: JSONSchema7;
}): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return undefined;
  }
  if (!isPlainObject(parsed) || schema.properties === undefined) {
    return undefined;
  }
  let changed = false;
  const repaired: Record<string, unknown> = { ...parsed };
  for (const [key, value] of Object.entries(parsed)) {
    const kind = valueKind(schema.properties[key]);
    if (
      kind === "string" &&
      Array.isArray(value) &&
      value.length === 1 &&
      typeof value[0] === "string"
    ) {
      repaired[key] = value[0];
      changed = true;
      continue;
    }
    if (kind === "string" || kind === undefined || typeof value !== "string") {
      continue;
    }
    const inner = parseJson(value);
    if (
      (kind === "array" && Array.isArray(inner)) ||
      (kind === "object" && isPlainObject(inner))
    ) {
      repaired[key] = inner;
      changed = true;
    }
  }
  return changed ? JSON.stringify(repaired) : undefined;
}

/** "array", "object" or "string" when the property takes only that kind of value. */
function valueKind(property: unknown) {
  if (!isPlainObject(property)) {
    return undefined;
  }
  return property.type === "array" ||
    property.type === "object" ||
    property.type === "string"
    ? property.type
    : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
