import { describe, expect, it } from "vitest";

import { JUDGE_MODEL, judgeAgainstRubric } from "./judge";

const input = {
  conversation:
    "**User:** How long for a jammy egg?\n\n**Assistant:** 6½ minutes.",
  files: "",
  retryMs: 0,
  rubric: "About 6 to 7 minutes.",
  text: "the reply meets the case's rubric",
};

/** A fetch answering every request with `status` and the judge saying `content`. */
function answering(status: number, content = ""): typeof globalThis.fetch {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status,
      }),
    );
}

describe("judgeAgainstRubric", () => {
  it.each([
    ["pass", true],
    ["fail", false],
  ] as const)("reads a %s verdict with its reason", async (verdict, passed) => {
    const result = await judgeAgainstRubric({
      ...input,
      fetch: answering(200, JSON.stringify({ reason: "Says 6½.", verdict })),
      key: "k",
    });
    expect(result).toEqual({
      evidence: `${JUDGE_MODEL}: Says 6½.`,
      passed,
      text: input.text,
    });
  });

  it.each([
    ["no key", { key: "" }],
    ["a refused request", { fetch: answering(403), key: "k" }],
    ["an answer with no verdict", { fetch: answering(200, "{}"), key: "k" }],
    [
      "a request that throws",
      { fetch: () => Promise.reject(new Error("offline")), key: "k" },
    ],
  ])("leaves %s unscored, never passed", async (_why, options) => {
    const result = await judgeAgainstRubric({ ...input, ...options });
    expect(result).toMatchObject({ passed: false, unscored: true });
    expect(result.evidence).toMatch(/^no verdict: /);
  });
});
