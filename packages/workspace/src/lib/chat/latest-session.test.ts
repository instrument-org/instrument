import { describe, expect, it } from "vitest";

import { lastAssistantTextIn } from "./reply-excerpt";

describe("lastAssistantTextIn", () => {
  const message = (text: string) =>
    ({
      id: "msg",
      metadata: { createdAt: new Date() },
      parts: [{ text, type: "text" }],
      role: "assistant",
    }) as unknown as Parameters<typeof lastAssistantTextIn>[0][number];

  it("gives the words whole", () => {
    expect(lastAssistantTextIn([message("Done, in work/x.md.")])).toBe(
      "Done, in work/x.md.",
    );
  });
});
