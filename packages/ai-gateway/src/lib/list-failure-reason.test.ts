import { expect, it } from "vitest";

import { TypedError } from "./errors";
import { listFailureReason } from "./list-failure-reason";

const answered = (status: number) =>
  new TypedError.Fetch("no list", { status });
const offline = new TypeError("fetch failed", {
  cause: Object.assign(new Error("refused"), { code: "ECONNREFUSED" }),
});

it.each([
  { error: answered(401), reason: "refused", type: "anthropic" },
  { error: answered(403), reason: "refused", type: "openai" },
  { error: answered(400), reason: "refused", type: "google" },
  { error: answered(400), reason: "unknown", type: "openai" },
  { error: answered(500), reason: "unknown", type: "openai" },
  { error: offline, reason: "unreachable", type: "openai-compatible" },
] as const)(
  "reads $type’s $error.message as $reason",
  ({ error, reason, type }) => {
    expect(listFailureReason(type, error)).toBe(reason);
  },
);
