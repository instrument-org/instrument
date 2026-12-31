import { describe, expect, it } from "vitest";

import { systemBackend } from "./backend";

describe("a helper run", () => {
  // Node in place of the helper, outlasting the test unless stopped.
  it("is stopped at the timeout, with a sentence for the agent", async () => {
    const backend = systemBackend(process.execPath, 50);
    const result = await backend.helper?.([
      "-e",
      "setTimeout(() => {}, 10_000)",
    ]);
    expect(result).toMatchObject({ exitCode: 1, timedOut: true });
    expect(result?.stderr).toMatch(
      /^Stopped after \d+ minutes without an answer/,
    );
  });
});
