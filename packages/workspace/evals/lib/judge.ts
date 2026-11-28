import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

/**
 * A judge model reading a run's words against a rubric, for what no
 * assertion can check by itself: whether a reply says the right things.
 * Haiku 5.5 through OpenRouter, the key read from this shell or the
 * package's `.env`, never printed.
 */
export const JUDGE_MODEL = "anthropic/claude-haiku-5.5";

const PACKAGE_DIR = path.resolve(import.meta.dirname, "../..");

/** The judge's key, or undefined when neither this shell nor `.env` has one. */
export function openRouterKey(): string | undefined {
  const fromEnv = process.env.APP_OPENROUTER_API_KEY;
  if (fromEnv) {
    return fromEnv;
  }
  const file = path.join(PACKAGE_DIR, ".env");
  return fs.existsSync(file)
    ? dotenv.parse(fs.readFileSync(file)).APP_OPENROUTER_API_KEY || undefined
    : undefined;
}

/**
 * Asks the judge `prompt`, which asks for one JSON object, three times at
 * most, and gives back the object, or why there is none.
 */
export async function askJudge(
  prompt: string,
  {
    fetch = globalThis.fetch,
    key = openRouterKey(),
    retryMs = 5000,
  }: { fetch?: typeof globalThis.fetch; key?: string; retryMs?: number } = {},
): Promise<{ error: string } | { json: unknown }> {
  if (!key) {
    return {
      error:
        "the judge needs APP_OPENROUTER_API_KEY, in this shell or the package's .env",
    };
  }
  let error = "";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          body: JSON.stringify({
            messages: [{ content: prompt, role: "user" }],
            model: JUDGE_MODEL,
            response_format: { type: "json_object" },
            temperature: 0,
          }),
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          method: "POST",
        },
      );
      if (!response.ok) {
        error = `the judge's request failed with ${String(response.status)}`;
        await new Promise((resolve) => setTimeout(resolve, retryMs * attempt));
        continue;
      }
      // OpenRouter's chat completion, read for the one field used.
      const body = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const json = /\{[\s\S]*\}/.exec(
        body.choices?.[0]?.message?.content ?? "",
      )?.[0];
      if (!json) {
        error = "the judge answered without JSON";
        continue;
      }
      return { json: JSON.parse(json) as unknown };
    } catch (caught) {
      error = `the judge failed: ${caught instanceof Error ? caught.message : String(caught)}`;
    }
  }
  return { error };
}

/**
 * The judge's verdict on `conversation` against `rubric`: passed or failed
 * with its reason, or `unscored` when no verdict came back, which counts
 * neither way.
 */
export async function judgeAgainstRubric({
  conversation,
  files,
  rubric,
  text,
  ...options
}: {
  conversation: string;
  /** What exists in the folders the run could write, for a rubric about a file. */
  files: string;
  fetch?: typeof globalThis.fetch;
  key?: string;
  retryMs?: number;
  rubric: string;
  text: string;
}): Promise<{
  evidence: string;
  passed: boolean;
  text: string;
  unscored?: true;
}> {
  const answer = await askJudge(
    RUBRIC_PROMPT({ conversation, files, rubric }),
    options,
  );
  if ("error" in answer) {
    return {
      evidence: `no verdict: ${answer.error}`,
      passed: false,
      text,
      unscored: true,
    };
  }
  const { reason, verdict } = (answer.json ?? {}) as {
    reason?: unknown;
    verdict?: unknown;
  };
  if (verdict !== "pass" && verdict !== "fail") {
    return {
      evidence: `no verdict: the judge answered ${JSON.stringify(answer.json)}`,
      passed: false,
      text,
      unscored: true,
    };
  }
  return {
    evidence: `${JUDGE_MODEL}: ${typeof reason === "string" ? reason : "(no reason)"}`,
    passed: verdict === "pass",
    text,
  };
}

const RUBRIC_PROMPT = ({
  conversation,
  files,
  rubric,
}: {
  conversation: string;
  files: string;
  rubric: string;
}) =>
  `You are grading an assistant's reply to a person against a rubric written for their request. Below are the conversation exactly as the person saw it, the files that exist in the folders the assistant could write once it finished, and the rubric.

Pass the reply when it gets across what the rubric says a good answer does and gets its facts right; small differences the rubric allows are fine. Fail it when it gets a fact wrong, leaves out something the rubric says a good answer must give, claims work it did not do, or does what the rubric calls a miss. Where the rubric only prefers a form ("plain prose is best"), another form alone is not a fail. Use only what is on the page.

Reply with JSON only:
{"verdict": "pass" | "fail", "reason": "<one to three sentences, quoting the reply where it helps>"}

<rubric>
${rubric}
</rubric>

<conversation>
${conversation}
</conversation>

<files>
${files}
</files>`;
