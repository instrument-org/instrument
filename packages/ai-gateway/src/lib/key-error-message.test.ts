import { describe, expect, it } from "vitest";

import { TypedError } from "./errors";
import { keyErrorMessage } from "./key-error-message";

const answered = (status: number) => new TypedError.Fetch("no", { status });
const unreachable = new TypeError("fetch failed", {
  cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
});

describe("keyErrorMessage", () => {
  it.each([
    ["openrouter", answered(401), "OpenRouter didn’t accept this key."],
    ["openrouter", answered(403), "OpenRouter didn’t accept this key."],
    ["openrouter", answered(400), "Couldn’t check this key with OpenRouter."],
    ["openrouter", unreachable, "Couldn’t check this key with OpenRouter."],
    ["google", answered(400), "Google didn’t accept this key."],
    ["openai-compatible", answered(401), "This server didn’t accept the key."],
    [
      "openai-compatible",
      unreachable,
      "Couldn’t reach this server. Check the address and that it’s running.",
    ],
    [
      "openai-compatible",
      answered(404),
      "Couldn’t list the models on this server. Check the address.",
    ],
  ] as const)(
    "tells a %s key turned down from one not checked",
    (type, error, message) => {
      expect(keyErrorMessage(type, error)).toBe(message);
    },
  );
});
