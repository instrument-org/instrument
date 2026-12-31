import "./lib/sandbox-home";
import "../scripts/lib/test-node-env";
import "../scripts/lib/temporal-global";
import "../scripts/lib/define-globals-apply";

import { REASONING_EFFORTS } from "@instrument-org/ai-gateway";
import { execa } from "execa";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { list, parallel } from "radashi";
import { z } from "zod";

import { parseScriptArgs, refuseArgs } from "../scripts/lib/parse-script-args";
import { EVALS } from "./cases";
import {
  type CompletedRun,
  DEFAULT_MAX_RUN_COST_USD,
  DEFAULT_MAX_RUN_SECONDS,
  DEFAULT_MAX_RUN_TOKENS,
  defineEval,
  HOUSE_FLOOR,
  runEvals,
} from "./harness";
import { removeClaudeAccountLeftovers } from "./lib/claude-account-leftovers";
import { evalResultsDir, printedPath, shellPath } from "./lib/results-dir";
import { withheldNotes, withholdNotes } from "../src/lib/withheld-notes";
import { describeCost } from "./lib/run-cost";
import { sweepOldRuns } from "./lib/sweep-old-runs";
import {
  formatGB,
  MIN_FREE_DISK_BYTES,
  removeRuntime,
  waitForDisk,
} from "./lib/workspace-cleanup";
import { combineTrials, failedAssertionLines, generateReport } from "./report";
import {
  c,
  findClaudeCode,
  formatCost,
  formatNumber,
  isPaidModel,
  listConfiguredModels,
  modelFlagFor,
  modelURI,
  setHumanOutputStream,
  write,
} from "./utils";

/** The house floor on the signed-in Claude account, spelled as `--model` takes it. */
const HOUSE_FLOOR_MODEL = modelFlagFor(
  modelURI.claudeAccount(HOUSE_FLOOR.replace("anthropic/claude-", "")),
);

const USAGE = `Usage: pnpm eval <run|report|list|models> [options]

run [pattern...]  Run the evals whose name holds any pattern (a whole name means that one alone), then report

  --model <model>          required, repeatable: claude:<id> on the signed-in Claude account (${HOUSE_FLOOR_MODEL}), cf:<id> on Workers AI, a bare OpenRouter slug, or a full model URI
  --paid                   allow a metered model, which is everything but cf: and is refused without it
  --prompt <text>          run this prompt as a throwaway case, in place of a pattern
  --name <name>            that case's name
  --chat                   send that prompt through the chat the user talks to, not as a task
  --repeat <n>             run every case n times per model, each in trial-<n>/<case>/; summary.json has each case's min/median/max cost and tokens
  --concurrency <n>        runs going at once (default 8)
  --effort <effort>        ask every task to think that hard: ${REASONING_EFFORTS.join(", ")}
  --max-run-cost <usd>     cap one run's spend, searches included (default ${DEFAULT_MAX_RUN_COST_USD}, 0 disables)
  --max-run-tokens <n>     cap one run's tokens, cache reads included (default ${DEFAULT_MAX_RUN_TOKENS} for a run with no price, 0 disables)
  --max-run-seconds <n>    cap one run's wall clock (default ${DEFAULT_MAX_RUN_SECONDS}, 0 disables)
  --bash-only              open no script channel and drop the script lines from the prompt
  --without <note>         send the model no note of that name, repeatable; a wrong name lists them all
  --fresh-runtime          build the app's Python and caches from nothing in the run's workspace, as a first launch does, not the runtime every run on this computer shares
  --keep-workspace         keep a --fresh-runtime run's runtime, which it removes once reported
  --include-context        put the context messages in each session.md
  --dry-run                print the plan and start nothing
  --json                   print the report as one line on stdout, everything else on stderr
  -y, --yes                do not ask before starting

report <workspace-dir>  Score a past run's sessions again, at no cost

  --name <case>            score every task no chat started as that case
  --include-context, --json  as for run

list [pattern...]    List the committed evals
models [pattern...]  List what the configured providers can run right now`;

const { positionals, values } = parseScriptArgs(USAGE, {
  allowPositionals: true,
  options: {
    "bash-only": { default: false, type: "boolean" },
    concurrency: { default: "8", type: "string" },
    "dry-run": { default: false, type: "boolean" },
    "fresh-runtime": { default: false, type: "boolean" },
    "keep-workspace": { default: false, type: "boolean" },
    effort: { type: "string" },
    "include-context": { default: false, type: "boolean" },
    json: { default: false, type: "boolean" },
    "max-run-cost": { type: "string" },
    "max-run-seconds": { type: "string" },
    "max-run-tokens": { type: "string" },
    model: { multiple: true, type: "string" },
    name: { type: "string" },
    chat: { default: false, type: "boolean" },
    paid: { default: false, type: "boolean" },
    prompt: { type: "string" },
    repeat: { default: "1", type: "string" },
    without: { multiple: true, type: "string" },
    yes: { default: false, short: "y", type: "boolean" },
  },
});

// With `--json`, stdout carries the report and nothing else, so a caller can
// pipe the run into a parser. Narration moves to stderr, and so does anything
// else that writes to stdout along the way: the workspace server announces its
// port there, and one such line ahead of the report is the difference between
// valid JSON and a parse error.
//
// The report is a single line for the same reason. A failing run invoked
// through `pnpm run` gets pnpm's own epilogue appended to stdout, which nothing
// here can suppress, so `| head -1` has to be enough to recover the report.
//
// Settles once the report is handed to the OS: stdout into a pipe is written
// asynchronously, so a `process.exit` that does not wait for it cuts the
// report off at the pipe's buffer, 64 KB, and a parent reading the line
// (`--repeat`) gets JSON that ends mid-string.
const emitReport = (() => {
  if (!values.json) {
    return async (text: string) => {
      write(text);
    };
  }
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  // Genuinely a different type: the assignment target carries every overload of
  // `write`, and the replacement only ever forwards one call to stderr.
  process.stdout.write = ((...args: Parameters<typeof process.stderr.write>) =>
    process.stderr.write(...args)) as typeof process.stdout.write;
  setHumanOutputStream(process.stderr);
  return (text: string) =>
    new Promise<void>((resolve) => {
      stdoutWrite(text, () => {
        resolve();
      });
    });
})();

// The bash-only arm: no script reaches `instrument`, and the prompt names no
// script surface, so a case measures the shell alone against the same model.
// Read by the workspace per call, and inherited by every trial's process.
if (values["bash-only"]) {
  process.env.INSTRUMENT_SCRIPT_CHANNEL = "0";
}

// The run without the notes named, against the same commit and prompt. Read by
// the workspace per request, and inherited by every trial's process.
if (values.without) {
  withholdNotes(values.without);
}

const subcommand = positionals[0];
const includeContextMessages = values["include-context"];
const dryRun = values["dry-run"];
const concurrency = Number.parseInt(values.concurrency, 10);
const repeat = Number.parseInt(values.repeat, 10);
// Ceilings per run, not per suite: one model failing to make progress should
// not be able to spend the whole budget, and stopping it leaves every other
// run of the suite intact.
const maxRunCostUSD = values["max-run-cost"]
  ? Number.parseFloat(values["max-run-cost"])
  : DEFAULT_MAX_RUN_COST_USD;
const maxRunTokens = values["max-run-tokens"]
  ? Number.parseInt(values["max-run-tokens"], 10)
  : undefined;
const maxRunSeconds = values["max-run-seconds"]
  ? Number.parseInt(values["max-run-seconds"], 10)
  : DEFAULT_MAX_RUN_SECONDS;
// Every positional past the subcommand is a pattern, matched as alternatives.
// Reading only the first silently ran a subset: `run region unreadable` looked
// like it covered both suites and covered one.
// A pattern that is an eval's whole name means that eval alone, so a name
// that begins another still picks out one.
const namePatterns = positionals.slice(1);
const matchesPattern = (name: string) =>
  namePatterns.length === 0 ||
  namePatterns.some((pattern) =>
    EVALS.some((one) => one.name.toLowerCase() === pattern.toLowerCase())
      ? name.toLowerCase() === pattern.toLowerCase()
      : name.toLowerCase().includes(pattern.toLowerCase()),
  );
const patternLabel = namePatterns.join(", ");

/**
 * How hard every task in the run is asked to think: the run's workspace
 * config pins it, so the conversation and the tasks it starts all take it.
 */
const reasoningEffort = values.effort
  ? z.enum(REASONING_EFFORTS).parse(values.effort)
  : undefined;

/**
 * A `cf:` prefix reads the name as a Workers AI id (with or without its
 * `@cf/`), which runs without `--paid`; `claude:` as a Claude model's id (with
 * or without its `claude-`) on the signed-in Claude account; a bare name is an
 * OpenRouter slug, and a full model URI pins any configured provider. All but
 * the first are metered, and metered needs `--paid`.
 */
const models = (values.model ?? []).map((model) => {
  if (model.includes("?")) {
    return model;
  }
  if (model.startsWith("cf:")) {
    return modelURI.workersAi(model.slice(3).replace(/^@cf\//, ""));
  }
  if (model.startsWith("claude:")) {
    return modelURI.claudeAccount(model.slice(7).replace(/^claude-/, ""));
  }
  return modelURI.openRouter(model);
});
const onClaudeAccount = (model: string) =>
  model.includes("provider=claude-account");

/**
 * The prompt size from which Claude Haiku 5.5 is billed at the higher rate on
 * the gateway and an Anthropic key, where a long chat clears old tool results
 * and rolls over to stay under it. A Claude account lists no step, so a run of
 * Haiku there alone takes this one, unless the run sets
 * `INSTRUMENT_PRICE_STEP_OVERRIDE` itself (`0` for none): its long jobs then
 * roll over where most people's do.
 */
const HOSTED_HAIKU_PRICE_STEP = 100_000;
const priceStepDefaulted =
  models.length > 0 &&
  models.every(
    (model) => model.startsWith(`${HOUSE_FLOOR}?`) && onClaudeAccount(model),
  ) &&
  process.env.INSTRUMENT_PRICE_STEP_OVERRIDE === undefined;
if (priceStepDefaulted) {
  process.env.INSTRUMENT_PRICE_STEP_OVERRIDE = String(HOSTED_HAIKU_PRICE_STEP);
}

/**
 * No model, no run. There is no default set to fall back on, because a default
 * is what an unattended agent takes, and a list in a source file goes stale
 * between the day it was written and the day it decides what a change was
 * tested against.
 */
if (subcommand === "run" && models.length === 0) {
  write(`${c.red}--model is required.${c.reset}\n\n`);
  write(
    `\`pnpm eval models\` lists what the configured providers can run right now, newest first.\nPick for the question being asked and say which you picked and why.\n\n`,
  );
  write(
    `\`--model ${HOUSE_FLOOR_MODEL} --paid\`, through this computer's signed-in\nClaude Code, is where to start: the model this project is tested against.\nWorkers AI (\`--model cf:<id>\`) runs\nwithout --paid and is free, but every model on it leaves finished work in the\nchat's folder rather than the person's, so a run on one says nothing about\nwhere work goes.\n`,
  );
  process.exit(1);
}

/**
 * Metered models are opt-in, one flag, every time.
 *
 * Not a warning: a warning is read after the money is gone. Agents run this
 * harness unattended and a suite is one case times one model list, so the
 * difference between spending by accident and spending on purpose is the
 * difference between a free run and a bill nobody chose.
 */
const paidModels = models.filter((model) => isPaidModel(model));
if (paidModels.length > 0 && !values.paid) {
  write(
    `${c.red}These models are metered and --paid was not passed:${c.reset}\n`,
  );
  for (const model of paidModels) {
    write(`  ${model.split("?")[0] ?? model}\n`);
  }
  write(
    `\nPass --paid to run them. \`--model ${HOUSE_FLOOR_MODEL}\`\nis the model this project is tested against. Workers AI (\`--model cf:<id>\`)\nruns without --paid, but its models leave finished work in the chat's folder\nrather than the person's.\n`,
  );
  process.exit(1);
}

// Set for every trial's process too, which inherits it.
let foundClaudeCode: string | undefined;
const runsOnClaudeAccount =
  subcommand === "run" && models.some(onClaudeAccount);
if (
  (runsOnClaudeAccount || subcommand === "models") &&
  !process.env.APP_CLAUDE_CODE_PATH
) {
  foundClaudeCode = findClaudeCode();
  if (foundClaudeCode) {
    process.env.APP_CLAUDE_CODE_PATH = foundClaudeCode;
  } else if (runsOnClaudeAccount) {
    write(
      `${c.red}No \`claude\` on the PATH or in ~/.local/bin to run the Claude account through.${c.reset}\nSet APP_CLAUDE_CODE_PATH to a signed-in Claude Code.\n`,
    );
    process.exit(1);
  }
}

/**
 * An ad-hoc prompt runs the real agent against one throwaway case, which is the
 * fastest way to see how a model actually uses a tool or a prompt change without
 * committing an eval case for it.
 */
const adHocEval = values.prompt
  ? defineEval({
      // `--chat` runs the prompt through the agent the user talks to
      // in the app window, which forks tasks of its own.
      kind: values.chat ? "chat" : undefined,
      name: values.name ?? "ad-hoc",
      prompt: values.prompt,
    })
  : undefined;

if (
  subcommand !== "run" &&
  subcommand !== "report" &&
  subcommand !== "list" &&
  subcommand !== "models"
) {
  refuseArgs(
    subcommand === undefined
      ? "No subcommand."
      : `Unknown subcommand: "${subcommand}"`,
    USAGE,
  );
}

// Timestamped, and then stamped with the pid: comparing two conditions means
// starting two runs at once, and several started inside the same millisecond
// resolved to one directory and quietly overwrote each other's results. A
// trial of a `--repeat` run is handed its directory, inside its run's.
const timestamp = `${new Date().toISOString().replaceAll(/[:.]/gu, "-")}-${process.pid}`;
const outputDir =
  process.env.INSTRUMENT_EVAL_OUTPUT_DIR ??
  path.join(evalResultsDir(), timestamp);
/** This process's trial of a `--repeat` run, which numbers its results. */
const trialOfProcess = Number.parseInt(
  process.env.INSTRUMENT_EVAL_TRIAL ?? "1",
  10,
);

type Rollup = Awaited<ReturnType<typeof generateReport>>;

/**
 * Exit status is the only part of a run a caller can read without parsing
 * anything. A failed assertion, a refused request, and a run that hit a cap all
 * count: the last one produced partial results, and passing it as a success is
 * the same trap as reporting a rate-limited run like one that worked. A case
 * stopping itself through `shouldStop` is not that -- it is the case working.
 */
function exitCodeFor(rollup: Rollup): number {
  const capped = rollup.results.some(
    (result) =>
      result.stoppedBy === "budget" ||
      result.stoppedBy === "memory" ||
      result.stoppedBy === "timeout",
  );
  return rollup.assertions.failed > 0 || rollup.erroredTasks > 0 || capped
    ? 1
    : 0;
}

const short = (sha: string) => sha.slice(0, 12);

function tokenCapLabel(): string {
  if (maxRunTokens === undefined) {
    return `${formatNumber(DEFAULT_MAX_RUN_TOKENS)} per run, only for a run with no price`;
  }
  return maxRunTokens > 0 ? `${formatNumber(maxRunTokens)} per run` : "none";
}

function overBudgetLabel(spend: CompletedRun["overBudget"]): string {
  if (!spend) {
    return "over budget";
  }
  return spend.costUSD === undefined
    ? `${formatNumber(spend.tokens)} tokens`
    : `${formatCost(spend.costUSD)}, ${formatNumber(spend.tokens)} tokens`;
}

/**
 * What the run cost and how that was arrived at: billed is what the
 * provider's responses said they charged, estimated is a catalog price on
 * tokens, and searches are always an estimate. See `RunCost`.
 */
function costLines(rollup: Rollup): string[] {
  const line = describeCost(rollup.cost);
  return line === undefined
    ? []
    : [
        `${c.dim}│${c.reset}  ${c.dim}Cost       :${c.reset} ${c.yellow}${line}${c.reset}`,
      ];
}

function printSummary({
  outputDir: out,
  rollup,
  workspaceRootDir,
}: {
  outputDir: string;
  rollup: Rollup;
  workspaceRootDir: string;
}) {
  const { assertions } = rollup;
  const passRate =
    assertions.total > 0 ? `${Math.round(assertions.pass_rate * 100)}%` : "n/a";
  write(
    [
      "",
      `${c.dim}┌─ Eval Results ──────────────────────────────────────${c.reset}`,
      ...erroredLines(rollup),
      `${c.dim}│${c.reset}  ${c.dim}Workspace  :${c.reset} ${workspaceRootDir}`,
      `${c.dim}│${c.reset}  ${c.dim}Results    :${c.reset} ${printedPath(out)}`,
      ...(rollup.modelURIs.length > 0
        ? rollup.modelURIs.map(
            (m, i) =>
              `${c.dim}│${c.reset}  ${c.dim}${i === 0 ? "Models     " : "           "}:${c.reset} ${c.cyan}${m}${c.reset}`,
          )
        : []),
      ...provenanceLines(rollup.provenance),
      `${c.dim}│${c.reset}  ${c.dim}Tasks      :${c.reset} ${c.yellow}${rollup.tasks}${c.reset}`,
      ...(rollup.stoppedTasks > 0
        ? [
            `${c.dim}│${c.reset}  ${c.dim}Stopped    :${c.reset} ${c.yellow}${rollup.stoppedTasks}/${rollup.tasks} ended deliberately${c.reset}`,
          ]
        : []),
      ...(assertions.total > 0
        ? [
            `${c.dim}│${c.reset}  ${c.dim}Assertions :${c.reset} ${assertions.passed === assertions.total ? c.green : c.yellow}${assertions.passed}/${assertions.total} passed (${passRate})${c.reset}`,
          ]
        : []),
      ...(assertions.unscored > 0
        ? [
            `${c.dim}│${c.reset}  ${c.dim}Unscored   :${c.reset} ${c.yellow}${assertions.unscored} reached no verdict, left out of the pass rate${c.reset}`,
          ]
        : []),
      ...costLines(rollup),
      `${c.dim}└─────────────────────────────────────────────────────${c.reset}`,
      "",
      `${c.dim}Re-run the assertions against these same sessions, at no cost:${c.reset}`,
      `  pnpm eval report ${shellPath(workspaceRootDir)}`,
      "",
    ].join("\n"),
  );
}

/**
 * Each run's rendered transcript is the point of an ad-hoc run: it is where you
 * read what the agent actually did, tool call by tool call.
 */
function printTranscripts({
  outputDir: out,
  rollup,
}: {
  outputDir: string;
  rollup: Rollup;
}) {
  if (rollup.results.length === 0) {
    return;
  }
  write(
    [
      `${c.dim}Transcripts:${c.reset}`,
      ...rollup.results.map(
        (result) =>
          `  ${c.cyan}${result.label}${c.reset}  ${printedPath(path.join(out, result.outputDir, "session.md"))}`,
      ),
      "",
    ].join("\n"),
  );
}

/**
 * What the run measured, said at the point the operator can still act on it.
 *
 * The dirty flag is the one worth the line. Measuring an edit before committing
 * it is the ordinary way a prompt change gets scored, and the numbers then
 * belong to a tree that no commit describes -- which is invisible afterwards
 * unless the run said so while someone was watching.
 */
function provenanceLines(provenance: Rollup["provenance"]): string[] {
  const { git, systemPromptSha256, withheldNotes: withheld } = provenance;
  return [
    ...(git
      ? [
          `${c.dim}│${c.reset}  ${c.dim}Commit     :${c.reset} ${short(git.commit)}${git.branch ? ` ${c.dim}on${c.reset} ${git.branch}` : ""}${
            git.dirty ? ` ${c.yellow}+ uncommitted changes${c.reset}` : ""
          }`,
        ]
      : []),
    ...(withheld?.length
      ? [
          `${c.dim}│${c.reset}  ${c.dim}Without    :${c.reset} ${c.yellow}${withheld.join(", ")}${c.reset}`,
        ]
      : []),
    ...(systemPromptSha256.length > 0
      ? [
          `${c.dim}│${c.reset}  ${c.dim}Prompt     :${c.reset} ${systemPromptSha256.map(short).join(", ")}${
            systemPromptSha256.length > 1
              ? ` ${c.yellow}(context was rebuilt mid-run)${c.reset}`
              : ""
          }`,
        ]
      : []),
  ];
}

switch (subcommand) {
  case "list": {
    const filtered = EVALS.filter((e) => matchesPattern(e.name));

    if (filtered.length === 0) {
      process.stderr.write(`No evals matched pattern: "${patternLabel}"\n`);
      process.exit(1);
    }

    write(
      [
        "",
        `${c.dim}Available evals (${filtered.length}):${c.reset}`,
        ...filtered.map((e) => `  ${c.dim}-${c.reset} ${e.name}`),
        "",
      ].join("\n"),
    );
    break;
  }
  case "models": {
    const rows = await listConfiguredModels(patternLabel);
    if (rows.length === 0) {
      process.stderr.write(
        patternLabel
          ? `No models matched pattern: "${patternLabel}"\n`
          : "No models. Check the provider keys in packages/workspace/.env\n",
      );
      process.exit(1);
    }
    // Split by what running one costs, since that is the first thing the choice
    // turns on, and each row carries the spelling that runs it.
    const section = (title: string, entries: typeof rows) => {
      if (entries.length === 0) return [];
      const cells: [string, string, string][] = entries.map((model) => [
        modelFlagFor(model.uri),
        model.releasedAt ?? "",
        model.name,
      ]);
      const width = Math.max(...cells.map(([flag]) => flag.length));
      return [
        "",
        `${c.dim}${title}${c.reset}`,
        ...cells.map(
          ([flag, released, name]) =>
            `  ${flag.padEnd(width)}  ${c.dim}${released}  ${name}${c.reset}`,
        ),
      ];
    };
    write(
      [
        ...section(
          "Workers AI, no --paid needed:",
          rows.filter((model) => !isPaidModel(model.uri)),
        ),
        ...section(
          "Metered, refused without --paid:",
          rows.filter((model) => isPaidModel(model.uri)),
        ),
        "",
        `${c.dim}Newest first. Pick for the question being asked, and say which you picked and why.${c.reset}`,
        "",
      ].join("\n"),
    );
    break;
  }
  case "report": {
    const workspaceRootDir = positionals[1];

    if (!workspaceRootDir) {
      refuseArgs("report needs a workspace's folder.", USAGE);
    }
    // A folder with a space in it, typed unquoted, arrives as several.
    if (positionals.length > 2) {
      refuseArgs(
        `report takes one folder, not ${positionals.length - 1}: quote a path with a space in it.`,
        USAGE,
      );
    }

    const absoluteWorkspaceDir = path.resolve(workspaceRootDir);
    write(`Workspace: ${absoluteWorkspaceDir}\n`);

    const rollup = await generateReport({
      // With --name, the workspace is taken to hold that one case's run.
      caseForRoots: values.name,
      evalCases: EVALS,
      includeContextMessages,
      outputDir,
      workspaceRootDir: absoluteWorkspaceDir,
    });
    if (rollup.tasks === 0) {
      process.exit(1);
    }

    printSummary({
      outputDir,
      rollup,
      workspaceRootDir: absoluteWorkspaceDir,
    });
    if (values.json) {
      await emitReport(`${JSON.stringify(rollup)}\n`);
    }
    process.exit(exitCodeFor(rollup));
    break;
  }
  case "run": {
    const filteredEvals = adHocEval
      ? [adHocEval]
      : EVALS.filter((e) => matchesPattern(e.name));

    if (filteredEvals.length === 0) {
      process.stderr.write(`No evals matched pattern: "${patternLabel}"\n`);
      process.exit(1);
    }

    const totalRuns = filteredEvals.length * models.length * repeat;

    write(
      [
        "",
        `${c.dim}┌─ Eval Plan ─────────────────────────────────────────${c.reset}`,
        `${c.dim}│${c.reset}  ${c.dim}Evals       :${c.reset} ${c.yellow}${filteredEvals.length}${c.reset}`,
        `${c.dim}│${c.reset}  ${c.dim}Models      :${c.reset} ${c.yellow}${models.length}${c.reset}`,
        ...(repeat > 1
          ? [
              `${c.dim}│${c.reset}  ${c.dim}Repeat      :${c.reset} ${c.yellow}${repeat}${c.reset}`,
            ]
          : []),
        `${c.dim}│${c.reset}  ${c.dim}Total runs  :${c.reset} ${c.yellow}${totalRuns}${c.reset}`,
        `${c.dim}│${c.reset}  ${c.dim}Concurrency :${c.reset} ${concurrency}`,
        `${c.dim}│${c.reset}  ${c.dim}Dry run     :${c.reset} ${dryRun ? "yes" : "no"}`,
        `${c.dim}│${c.reset}  ${c.dim}Cost cap    :${c.reset} ${maxRunCostUSD > 0 ? `${formatCost(maxRunCostUSD)} per run` : "none"}`,
        `${c.dim}│${c.reset}  ${c.dim}Token cap   :${c.reset} ${tokenCapLabel()}`,
        `${c.dim}│${c.reset}  ${c.dim}Time cap    :${c.reset} ${maxRunSeconds > 0 ? `${maxRunSeconds}s per run` : "none"}`,
        ...(withheldNotes().length > 0
          ? [
              `${c.dim}│${c.reset}  ${c.dim}Without     :${c.reset} ${c.yellow}${withheldNotes().join(", ")}${c.reset}`,
            ]
          : []),
        ...(foundClaudeCode
          ? [
              `${c.dim}│${c.reset}  ${c.dim}Claude Code :${c.reset} ${foundClaudeCode}`,
            ]
          : []),
        ...(priceStepDefaulted
          ? [
              `${c.dim}│${c.reset}  ${c.dim}Price step  :${c.reset} ${HOSTED_HAIKU_PRICE_STEP.toLocaleString("en-US")} tokens, as hosted Haiku`,
            ]
          : []),
        `${c.dim}├─────────────────────────────────────────────────────${c.reset}`,
        ...filteredEvals.map(
          (e) => `${c.dim}│${c.reset}  ${c.dim}-${c.reset} ${e.name}`,
        ),
        `${c.dim}├─────────────────────────────────────────────────────${c.reset}`,
        ...models.map(
          (m) =>
            `${c.dim}│${c.reset}  ${c.dim}-${c.reset} ${c.cyan}${m}${c.reset}`,
        ),
        `${c.dim}└─────────────────────────────────────────────────────${c.reset}`,
        "",
      ].join("\n"),
    );

    // Nothing is watching a piped or backgrounded run, so a prompt there is a
    // hang rather than a safeguard. It is worth having when a person is present
    // and could still say no, which is exactly when stdin is a terminal.
    if (!dryRun && !values.yes && process.stdin.isTTY) {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stderr,
      });
      const answer = await rl.question("Proceed? (y/N) ");
      rl.close();
      if (answer.toLowerCase() !== "y") {
        write("Aborted.\n");
        process.exit(0);
      }
      write("\n");
    }

    if (
      (repeat > 1 || filteredEvals.length > 1 || models.length > 1) &&
      !dryRun &&
      process.env.INSTRUMENT_EVAL_TRIAL === undefined
    ) {
      process.exit(
        await runCasesApart(
          adHocEval ? [] : filteredEvals.map((evalCase) => evalCase.name),
        ),
      );
    }

    sweepOldRuns();
    if (!dryRun) {
      try {
        await waitForDisk({
          onWait: (free) => {
            write(
              `${c.yellow}Waiting for disk space${c.reset}${c.dim}: ${formatGB(free)} free on the disk holding ${os.tmpdir()}, under the ${formatGB(MIN_FREE_DISK_BYTES)} a case needs. Checking every 30 seconds.${c.reset}\n`,
            );
          },
        });
      } catch (error) {
        write(
          `${c.red}${error instanceof Error ? error.message : String(error)}${c.reset}\n`,
        );
        process.exit(1);
      }
    }
    const { runs, workspaceRootDir } = await runEvals(filteredEvals, {
      concurrency,
      dryRun,
      firstTrial: trialOfProcess,
      freshRuntime: values["fresh-runtime"],
      maxRunCostUSD,
      maxRunSeconds,
      maxRunTokens,
      models,
      reasoningEffort,
      repeat,
    });

    reportStopped(runs);

    if (!dryRun) {
      write(
        `\n${c.green}All evals complete.${c.reset} ${c.dim}Generating report...${c.reset}\n`,
      );

      const rollup = await generateReport({
        evalCases: filteredEvals,
        includeContextMessages,
        outputDir,
        runs,
        workspaceRootDir,
      });
      if (process.env.APP_CLAUDE_CODE_PATH) {
        await removeClaudeAccountLeftovers();
      }
      if (values["fresh-runtime"] && !values["keep-workspace"]) {
        await removeRuntime(workspaceRootDir).catch(() => {
          write(
            `${c.yellow}The workspace's runtime could not be removed:${c.reset} ${workspaceRootDir}\n`,
          );
        });
      }
      printSummary({
        outputDir,
        rollup,
        workspaceRootDir,
      });
      printTranscripts({ outputDir, rollup });
      if (values.json) {
        await emitReport(`${JSON.stringify(rollup)}\n`);
      }
      process.exit(exitCodeFor(rollup));
    }
  }
}

/**
 * A run of more than one case or model, or of one case more than once, runs
 * each case of each trial on each model as a run of its own, in a child
 * process with a home and a workspace of its own. The product reads the
 * home from HOME, once per process, and keeps memories in the workspace, so
 * runs in one process share every file a case plants, every file a run
 * writes, and every memory a case saves: a case that checks a file's time
 * reads another's, and a
 * memory case is scored against what the case before it remembered. Each
 * child prints its own narration and results and writes them to
 * `trial-<n>/<case>/` in this run's directory, `trial-<n>/<case>/<model>/`
 * when it names more than one model; this writes the run's
 * `summary.json` over every child, with each case's spread across its trials,
 * and prints the spread.
 */
async function runCasesApart(caseNames: readonly string[]): Promise<number> {
  // Always set by `lib/sandbox-home`, imported first, to the home this run
  // was given or the one it made itself.
  const baseHome = process.env.INSTRUMENT_EVAL_HOME ?? os.tmpdir();
  const script = process.argv[1] ?? "";
  // The patterns come off and each child is named its one case; an ad hoc
  // `--prompt` run has no patterns and keeps its arguments as they are.
  const patterns = positionals.slice(1);
  const args = withoutOptions(process.argv.slice(2), [
    "--concurrency",
    "--model",
    "--repeat",
  ]).filter((arg) => {
    if (arg === "--json" || arg === "--yes" || arg === "-y") {
      return false;
    }
    const pattern = patterns.indexOf(arg);
    if (pattern === -1) {
      return true;
    }
    patterns.splice(pattern, 1);
    return false;
  });
  const names: (string | undefined)[] =
    caseNames.length === 0 ? [undefined] : [...caseNames];
  // Each model too: models run one after another in a child, so a later one
  // would find what an earlier one saved.
  const asked = values.model ?? [];
  const units = list(1, repeat).flatMap((trial) =>
    names.flatMap((caseName) =>
      asked.map((model, modelIndex) => ({
        caseName,
        model,
        modelIndex,
        trial,
      })),
    ),
  );
  const trials = await parallel(
    Math.max(1, concurrency),
    units,
    async ({ caseName, model, modelIndex, trial }) => {
      const dir = path.join(
        `trial-${trial}`,
        caseName ?? "",
        asked.length > 1 ? model.replaceAll(/[^a-z0-9.-]/giu, "-") : "",
      );
      const child = await execa(
        process.execPath,
        [
          ...process.execArgv,
          script,
          ...args,
          ...(caseName === undefined ? [] : [caseName]),
          "--model",
          model,
          "--repeat",
          "1",
          "--concurrency",
          "1",
          "--json",
          "--yes",
        ],
        {
          env: {
            ...process.env,
            // The agent is told this path, so it says nothing of the case: a
            // model that reads the case's name acts on what it tests.
            INSTRUMENT_EVAL_HOME: `${baseHome}-${String(trial)}-${String(caseName === undefined ? 0 : caseNames.indexOf(caseName))}-${String(modelIndex)}`,
            INSTRUMENT_EVAL_OUTPUT_DIR: path.join(outputDir, dir),
            INSTRUMENT_EVAL_TRIAL: String(trial),
          },
          reject: false,
          stderr: "inherit",
          stdin: "ignore",
        },
      );
      const report = child.stdout
        .split("\n")
        .find((line) => line.startsWith("{"));
      // The child's own `--json` report, written by this same CLI. A line
      // that does not parse, from a child killed while it wrote, is a child
      // that did not report, so every other child's report still counts.
      let rollup: Rollup | undefined;
      try {
        rollup = report ? (JSON.parse(report) as Rollup) : undefined;
      } catch {
        rollup = undefined;
      }
      return {
        caseName,
        dir,
        exitCode: child.exitCode ?? 1,
        model: asked.length > 1 ? model : undefined,
        rollup,
        trial,
      };
    },
  );
  const combined = combineTrials(trials);
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(
    path.join(outputDir, "summary.json"),
    JSON.stringify(combined, null, 2),
    "utf8",
  );
  const { passed, total } = combined.assertions;
  const range = (
    figure: { max: number; median: number; min: number } | undefined,
    format: (value: number) => string,
  ) =>
    figure
      ? `${format(figure.min)} / ${format(figure.median)} / ${format(figure.max)}`
      : "n/a";
  write(
    [
      "",
      `${c.dim}┌─ Trials ────────────────────────────────────────────${c.reset}`,
      ...erroredLines(combined),
      ...trials.map(({ caseName, model, rollup, trial }) => {
        const unit = [caseName, model]
          .filter((part) => part !== undefined)
          .map((part) => ` ${part}`)
          .join("");
        return rollup
          ? rollup.errored.length > 0 && rollup.assertions.total === 0
            ? `${c.dim}│${c.reset}  trial ${trial}${unit}: ${c.red}errored${c.reset}`
            : `${c.dim}│${c.reset}  trial ${trial}${unit}: ${rollup.assertions.passed}/${rollup.assertions.total} assertions passed${unscoredNote(rollup.assertions.unscored)}`
          : `${c.dim}│${c.reset}  trial ${trial}${unit}: ${c.yellow}no report${c.reset}`;
      }),
      `${c.dim}│${c.reset}  all: ${passed}/${total} assertions passed${unscoredNote(combined.assertions.unscored)}`,
      ...costLines(combined),
      `${c.dim}├─ Spread, min / median / max ────────────────────────${c.reset}`,
      ...combined.spread.map(
        (one) =>
          `${c.dim}│${c.reset}  ${c.cyan}${one.caseName}${c.reset} ${c.dim}(${one.trials} trials, ${one.assertions.passed}/${one.assertions.total} passed)${c.reset}${unscoredNote(one.assertions.unscored)}${one.errored > 0 ? `, ${c.red}${one.errored} errored${c.reset}` : ""}\n${c.dim}│${c.reset}    cost ${range(one.costUSD, formatCost)}   tokens ${range(one.tokens, formatNumber)}`,
      ),
      `${c.dim}└─────────────────────────────────────────────────────${c.reset}`,
      ...failedAssertionLines(combined.results, outputDir),
      `${c.dim}Results:${c.reset} ${printedPath(outputDir)}`,
      "",
    ].join("\n"),
  );
  if (values.json) {
    await emitReport(`${JSON.stringify(combined)}\n`);
  }
  return trials.some((each) => each.exitCode !== 0) ? 1 : 0;
}

/**
 * The runs a model request failed in, first in a summary: their assertions
 * are counted nowhere, so a pass rate under them says nothing about them.
 */
function erroredLines(rollup: Rollup): string[] {
  return rollup.errored.length === 0
    ? []
    : [
        `${c.dim}│${c.reset}  ${c.dim}Errored    :${c.reset} ${c.red}${rollup.errored.length}/${rollup.tasks} did not finish, left out of the pass rate${c.reset}`,
        ...rollup.errored.map(
          (run) =>
            `${c.dim}│${c.reset}    ${c.red}${run.label}${c.reset} ${c.dim}${run.reason} (${run.outputDir})${c.reset}`,
        ),
      ];
}

/** How many assertions reached no verdict, when any did. */
function unscoredNote(unscored: number): string {
  return unscored > 0 ? `, ${c.yellow}${unscored} unscored${c.reset}` : "";
}

/** `args` with each of `names` and its value left out, in either spelling. */
function withoutOptions(args: string[], names: string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (names.includes(arg)) {
      index++;
      continue;
    }
    if (names.some((name) => arg.startsWith(`${name}=`))) {
      continue;
    }
    kept.push(arg);
  }
  return kept;
}

/**
 * Loud and above the summary, because a run stopped early still produces a task
 * and a transcript and otherwise reads exactly like one that finished.
 */
function reportStopped(runs: CompletedRun[]) {
  const capped = runs.filter(
    (run) =>
      run.stoppedBy === "budget" ||
      run.stoppedBy === "memory" ||
      run.stoppedBy === "timeout",
  );
  if (capped.length === 0) {
    return;
  }
  process.stderr.write(
    [
      "",
      `${c.red}${capped.length} run(s) hit a cap${c.reset}${c.dim} -- their results are partial:${c.reset}`,
      ...capped.map(
        (run) =>
          `  ${c.cyan}${run.label}${c.reset} ${c.dim}(${run.stoppedBy === "budget" ? overBudgetLabel(run.overBudget) : run.stoppedBy === "memory" ? "out of memory" : "out of time"})${c.reset}`,
      ),
      "",
    ].join("\n"),
  );
}
