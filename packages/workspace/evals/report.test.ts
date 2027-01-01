import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../src/schemas/session/message";
import { emptyRunCost } from "./lib/run-cost";
import {
  combineTrials,
  countAssertions,
  failedAssertionLines,
  type RollupSummary,
  scoredAssertions,
  unfinishedCalls,
} from "./report";

/** One assistant message holding `parts`, as a session's history holds it. */
function message(parts: unknown[]): SessionMessage.WithParts {
  return {
    id: "msg_1",
    metadata: { createdAt: new Date(0), id: "msg_1", sessionId: "ses_1" },
    parts,
    role: "assistant",
  } as unknown as SessionMessage.WithParts;
}

const toolPart = (state: string) => ({
  input: {},
  metadata: { createdAt: new Date(0), id: `prt_${state}`, messageId: "msg_1" },
  state,
  toolCallId: "call_1",
  type: "tool-load_skill",
});

describe("unfinishedCalls", () => {
  it.each(["input-available", "input-streaming"])(
    "names a call left at %s",
    (state) => {
      expect(unfinishedCalls([message([toolPart(state)])])).toEqual([
        { messageId: "msg_1", state, type: "tool-load_skill" },
      ]);
    },
  );

  it.each(["output-available", "output-error"])(
    "says nothing of a call that reached %s",
    (state) => {
      expect(unfinishedCalls([message([toolPart(state)])])).toEqual([]);
    },
  );

  it("ignores everything that is not a call", () => {
    const text = {
      metadata: { createdAt: new Date(0), id: "prt_t", messageId: "msg_1" },
      state: "done",
      text: "hello",
      type: "text",
    };
    expect(unfinishedCalls([message([text])])).toEqual([]);
  });

  it("says nothing of a session with no messages", () => {
    expect(unfinishedCalls([])).toEqual([]);
  });
});

/**
 * A trial's report holding one run of `caseName`, with one assertion that
 * passed, failed, or (`unscored`) reached no verdict, in a run that may have
 * `errored`.
 */
function trialReport(
  caseName: string,
  run: {
    costUSD?: number;
    errored?: true;
    passed: number;
    tokens: number;
    unscored?: 1;
  },
): RollupSummary {
  const failed = run.unscored ? 0 : 1 - run.passed;
  const unscored = run.unscored ?? 0;
  const errored = run.errored ?? false;
  return {
    errored: errored
      ? [{ label: `${caseName}/m`, outputDir: `${caseName}/m`, reason: "403" }]
      : [],
    assertions: errored
      ? { failed: 0, pass_rate: 0, passed: 0, total: 0, unscored: 0 }
      : {
          failed,
          pass_rate: run.passed,
          passed: run.passed,
          total: run.passed + failed,
          unscored,
        },
    cost: { ...emptyRunCost(), billedSteps: 1, billedUSD: run.costUSD ?? 0 },
    erroredTasks: errored ? 1 : 0,
    modelURIs: ["m"],
    provenance: { generatedAt: "", systemPromptSha256: ["abc"] },
    results: [
      {
        assertions: [],
        caseName,
        chatId: "c",
        cost: emptyRunCost(),
        costUSD: run.costUSD,
        errorReason: errored ? "403" : undefined,
        errored,
        erroredRequests: errored ? 1 : 0,
        failed,
        label: `${caseName}/m`,
        modelURI: "m",
        outputDir: `${caseName}/m`,
        passed: run.passed,
        totalTokens: run.tokens,
        trial: 1,
        unscored,
      },
    ],
    stoppedTasks: 0,
    tasks: 1,
  };
}

describe("combineTrials", () => {
  const combined = combineTrials([
    {
      exitCode: 0,
      rollup: trialReport("a", { costUSD: 0.3, passed: 1, tokens: 300 }),
      trial: 1,
    },
    {
      exitCode: 1,
      rollup: trialReport("a", { costUSD: 0.1, passed: 0, tokens: 100 }),
      trial: 2,
    },
    {
      exitCode: 0,
      rollup: trialReport("a", { costUSD: 0.2, passed: 1, tokens: 200 }),
      trial: 3,
    },
    { exitCode: 1, trial: 4 },
  ]);

  it("keeps every trial's result, numbered and filed under its trial", () => {
    expect(
      combined.results.map(({ outputDir, trial }) => ({ outputDir, trial })),
    ).toEqual([
      // Joined the way the platform spells a path.
      { outputDir: path.join("trial-1", "a", "m"), trial: 1 },
      { outputDir: path.join("trial-2", "a", "m"), trial: 2 },
      { outputDir: path.join("trial-3", "a", "m"), trial: 3 },
    ]);
    expect(combined.trials.at(-1)).toEqual({
      exitCode: 1,
      reported: false,
      trial: 4,
    });
  });

  it("gives each case's spread across its trials", () => {
    expect(combined.spread).toEqual([
      {
        assertions: { passed: 2, total: 3, unscored: 0 },
        caseName: "a",
        costUSD: { max: 0.3, median: 0.2, min: 0.1 },
        errored: 0,
        modelURI: "m",
        stopped: {},
        tokens: { max: 300, median: 200, min: 100 },
        trials: 3,
      },
    ]);
    expect(combined.assertions).toMatchObject({ passed: 2, total: 3 });
  });
});

describe("failedAssertionLines", () => {
  const checked = (
    trial: number,
    results: RollupSummary["results"][number]["assertions"],
    errored = false,
  ) => ({
    ...trialReport("a", { passed: 0, tokens: 1 }).results[0]!,
    ...countAssertions(results),
    assertions: results,
    errored,
    outputDir: `trial-${trial}`,
    trial,
  });
  const found = { evidence: "found", passed: true, text: "saved a file" };
  const missing = { evidence: "no\nfile", passed: false, text: "saved a file" };
  const unjudged = { ...missing, text: "in French", unscored: true as const };
  const lines = (results: Parameters<typeof failedAssertionLines>[0]) =>
    failedAssertionLines(results, path.join("/", "eval results"))
      .map((line) => stripVTControlCharacters(line).trim())
      .map((line) => line.replaceAll(path.sep, "/"));

  it("names a failed check once, with each failing trial's transcript", () => {
    expect(
      lines([
        checked(1, [missing, unjudged]),
        checked(2, [found]),
        checked(3, [missing]),
        checked(4, [missing], true),
      ]),
    ).toMatchInlineSnapshot(`
      [
        "Failed:",
        "a/m",
        "✗ saved a file (2 of 3 trials)",
        "trial 1: no file",
        "trial 3: no file",
        "trial 1: '/eval results/trial-1/session.md'",
        "trial 3: '/eval results/trial-3/session.md'",
      ]
    `);
  });

  it("says where the transcripts are when nothing failed", () => {
    expect(lines([checked(1, [found]), checked(2, [found])]))
      .toMatchInlineSnapshot(`
        [
          "Transcripts: a session.md per run, the first at '/eval results/trial-1/session.md'",
        ]
      `);
  });
});

describe("countAssertions", () => {
  it("counts an unscored result as neither passed nor failed", () => {
    expect(
      countAssertions([
        { evidence: "", passed: true, text: "a" },
        { evidence: "", passed: false, text: "b" },
        { evidence: "no verdict", passed: false, text: "c", unscored: true },
      ]),
    ).toEqual({ failed: 1, passed: 1, unscored: 1 });
  });
});

describe("combineTrials with an unscored trial", () => {
  it("keeps the unscored trial out of the pass rate and counts it apart", () => {
    const combined = combineTrials([
      {
        exitCode: 0,
        rollup: trialReport("a", { passed: 1, tokens: 1 }),
        trial: 1,
      },
      {
        exitCode: 0,
        rollup: trialReport("a", { passed: 0, tokens: 1, unscored: 1 }),
        trial: 2,
      },
    ]);
    expect(combined.assertions).toEqual({
      failed: 0,
      pass_rate: 1,
      passed: 1,
      total: 1,
      unscored: 1,
    });
    expect(combined.spread[0]?.assertions).toEqual({
      passed: 1,
      total: 1,
      unscored: 1,
    });
  });
});

describe("a trial whose model request was refused", () => {
  // A refused request that wrote nothing passed every check that looks for
  // something wrong, which read as 4 of 4 passed.
  const combined = combineTrials([
    {
      exitCode: 0,
      rollup: trialReport("a", { passed: 1, tokens: 1 }),
      trial: 1,
    },
    {
      exitCode: 1,
      rollup: trialReport("a", { errored: true, passed: 1, tokens: 1 }),
      trial: 2,
    },
  ]);

  it("is left out of the pass rate", () => {
    expect(combined.assertions).toEqual({
      failed: 0,
      pass_rate: 1,
      passed: 1,
      total: 1,
      unscored: 0,
    });
    expect(combined.spread[0]).toMatchObject({
      assertions: { passed: 1, total: 1 },
      errored: 1,
      trials: 2,
    });
  });

  it("is listed first in the summary, under its trial", () => {
    expect(Object.keys(combined)[0]).toBe("errored");
    expect(combined.errored).toEqual([
      {
        label: "a/m",
        outputDir: path.join("trial-2", "a", "m"),
        reason: "403",
      },
    ]);
    expect(combined.erroredTasks).toBe(1);
  });

  it("counts nothing of an errored run's own results", () => {
    expect(
      scoredAssertions([
        { errored: true, failed: 0, passed: 4, unscored: 0 },
        { errored: false, failed: 1, passed: 1, unscored: 1 },
      ]),
    ).toEqual({ failed: 1, pass_rate: 0.5, passed: 1, total: 2, unscored: 1 });
  });
});
