import path from "node:path";
import { z } from "zod";

import { AGENT_BROWSER_COMMAND } from "./agent-browser";
import { type CommandRun } from "./command-runs";
import { isUnopenedFolder } from "./native-text";

/** A command that failed where its call's output does not show the error. */
export const HiddenErrorSchema = z.object({
  /** What it wrote to stderr to say why, cut short. */
  error: z.string(),
  exitCode: z.number(),
  name: z.string(),
});

export type HiddenError = z.output<typeof HiddenErrorSchema>;

/** The most errors a call names; past that it counts them. */
const MAX_HIDDEN_ERRORS = 3;

const MAX_ERROR_CHARS = 200;

/** Enough of a line to tell the output has it, though a later stage cut its end. */
const SHOWN_CHARS = 80;

/**
 * What follows a command's name on a line it signed: a colon, or its
 * subcommand and one (`instrument app: …`), and not the words of a usage line
 * (`instrument app request <app> …`).
 */
const SIGNATURE_END = /^(?: [\w-]+)?: /;

/** Commands whose status 1 is an answer (no match, a difference), not a failure. */
const ANSWERS_WITH_ONE = new Set(["cmp", "diff", "grep", "rg", "which"]);

/** Whether a run ended in failure, rather than with a status that is its answer. */
export function runFailed(
  run: CommandRun,
): run is CommandRun & { exitCode: number } {
  return (
    run.exitCode !== undefined &&
    !(run.exitCode === 1 && ANSWERS_WITH_ONE.has(run.name))
  );
}

/**
 * The failures among a call's runs whose error its output does not show, as
 * after `2>/dev/null` or a redirect to a file. A failure that wrote nothing to
 * stderr is left out: that is how a program answers (`ping` with no reply,
 * `git diff --quiet`), and there is no error to pass on. So are the folders a
 * `find` passed over, and what another note of the result says: a path the
 * app's rules refused, and agent-browser's failures. `told` holds the lines
 * said before of the same call, which are left out, and gains these.
 */
export function hiddenErrors(
  runs: readonly CommandRun[],
  output: string,
  told = new Set<string>(),
): { failed: HiddenError[]; more: number } {
  const failed = new Map<string, HiddenError>();
  const found: string[] = [];
  for (const run of runs) {
    if (!runFailed(run) || run.name === AGENT_BROWSER_COMMAND.name) {
      continue;
    }
    const lines = (
      run.error === undefined ? errorLines(run) : linesOf(run.error)
    ).filter(
      (line) => !told.has(line) && !output.includes(line.slice(0, SHOWN_CHARS)),
    );
    const error = lines.join(run.error === undefined ? "; " : " ");
    found.push(...lines);
    // One command can leave two rows, as `python3` running `python` does, the
    // one the agent typed last.
    if (error !== "") {
      failed.set(error, {
        error: cut(error),
        exitCode: run.exitCode,
        name: run.name,
      });
    }
  }
  for (const line of found) {
    told.add(line);
  }
  return {
    failed: [...failed.values()].slice(0, MAX_HIDDEN_ERRORS),
    more: Math.max(0, failed.size - MAX_HIDDEN_ERRORS),
  };
}

function linesOf(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * The lines of a run's stderr that say what went wrong: the last that calls
 * itself an error (`fatal: …`, `KeyError: …`), else each the command signed
 * (`rg: a: No such file or directory`), else the first and the last, since a
 * program says it ahead of its help or after its progress.
 */
function errorLines({ name, refused = [], stderr = "" }: CommandRun): string[] {
  const written = linesOf(stderr);
  const lines = written.filter(
    (line) =>
      !refused.some((refusal) => refusal.includes(line)) &&
      !(name === "find" && isUnopenedFolder(line)),
  );
  const error = lines.findLast((line) => /^\w*(?:error|fatal)\b/i.test(line));
  if (error !== undefined) {
    return [error];
  }
  const command = path.basename(name);
  const signed = lines.filter(
    (line) =>
      line.startsWith(command) &&
      SIGNATURE_END.test(line.slice(command.length)),
  );
  if (signed.length > 0) {
    return [...new Set(signed)];
  }
  // Where stderr ends with what another note says, that is why it failed.
  return lines.at(-1) === written.at(-1)
    ? [...new Set([...lines.slice(0, 1), ...lines.slice(-1)])]
    : [];
}

/** An error cut in the middle, since the reason is at its end and what it is about at its start. */
function cut(error: string): string {
  return error.length > MAX_ERROR_CHARS
    ? `${error.slice(0, MAX_ERROR_CHARS / 2)}…${error.slice(-MAX_ERROR_CHARS / 2)}`
    : error;
}
