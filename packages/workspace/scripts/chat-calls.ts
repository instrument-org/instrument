import fs from "node:fs";
import path from "node:path";

import {
  loggedCall,
  type LoggedCall,
  type LoggedPart,
  readLoggedParts,
  sessionLogs,
} from "./lib/chat-logs.ts";
import { parseScriptArgs, refuseArgs } from "./lib/parse-script-args.ts";

/**
 * Lists the tool calls in chats' records, one row each, for looking up what
 * the agent ran and what came back across many chats. Read-only.
 * `agent-usage-report` counts the same calls.
 *
 * It prints what people and the agent wrote: read it here and quote only
 * counts.
 */
const USAGE = `Usage: script:chat-calls <folder>... [options]

A folder is anything holding ses_*.jsonl logs, searched to any depth: one chat's records folder, a workspace's chats, an eval run's results, a problem report's files.

  --since <date>, --before <date>  calls begun in a period, in UTC (2026-12-01, 2026-12-01T09:00)
  --tool <name>      only this tool (bash, read_file, ...)
  --match <regex>    only calls whose input matches: a bash call's command, any other call's input as JSON
  --output <regex>   only calls whose output or error matches
  --failed           only calls that failed or exited non-zero
  --text             also what the person and the agent wrote, where --match matches it
  --width <n>        cut each command and output to this many characters (default 200)
  --json             one JSON object a line, nothing cut`;

const { positionals, values } = parseScriptArgs(USAGE, {
  allowPositionals: true,
  options: {
    before: { type: "string" },
    failed: { default: false, type: "boolean" },
    json: { default: false, type: "boolean" },
    match: { type: "string" },
    output: { type: "string" },
    since: { type: "string" },
    text: { default: false, type: "boolean" },
    tool: { type: "string" },
    width: { default: "200", type: "string" },
  },
});
if (positionals.length === 0) {
  refuseArgs("A folder of chats' records is needed.", USAGE);
}
const { before, since, tool } = values;
// Compared as text with each call's time, so any other form would list the wrong calls.
const badDate = [since, before].find(
  (date) =>
    date !== undefined &&
    !/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?)?$/.test(date),
);
if (badDate !== undefined) {
  refuseArgs(`Not a date as 2026-12-01 or 2026-12-01T09:00: ${badDate}`, USAGE);
}
const width = Number(values.width);
if (!(width > 0)) {
  refuseArgs(`--width takes a number above 0, not ${values.width}`, USAGE);
}
const match = pattern(values.match);
const outputMatch = pattern(values.output);
// Words neither fail nor have output, so either option lists calls alone.
const callsOnly = values.failed || outputMatch !== undefined;

// `| head` closes the pipe once it has its lines.
process.stdout.on("error", () => process.exit(0));

// pnpm runs a script in its package's folder; a path is read where it was typed.
const typedIn = process.env.INIT_CWD ?? process.cwd();
const folders = positionals.map((folder) => path.resolve(typedIn, folder));
const missing = folders.filter(
  (folder) => !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory(),
);
const logs = missing.length === 0 ? await logsIn(folders) : [];
if (logs.length === 0) {
  process.stderr.write(
    missing.length > 0
      ? `No folder at ${missing.join(", ")}\n`
      : `No ses_*.jsonl logs in ${folders.join(", ")}\n`,
  );
  process.exit(1);
}

const seen = new Set<string>();
const count = { calls: 0, listed: 0 };
const chats = { listed: new Set<string>(), read: new Set<string>() };
for (const log of logs) {
  const folder = path.dirname(log);
  const session = path.basename(log).split(".")[0] ?? "";
  let headed = false;
  const list = (row: object, lines: string[]) => {
    if (values.json) {
      process.stdout.write(
        `${JSON.stringify({ chat: path.basename(folder), log, session, ...row })}\n`,
      );
      return;
    }
    process.stdout.write(
      `${headed ? "" : `\n${folder}  ${session}\n`}${lines.join("\n")}\n`,
    );
    headed = true;
  };
  for (const { at, part, role } of await readLoggedParts(log)) {
    const call = loggedCall(part);
    const said = call ? inputText(call, part) : part.text;
    // A chat branched from another carries its parts over under new ids.
    const key = `${at} ${part.type} ${said ?? ""}`;
    if (
      (since !== undefined && at < since) ||
      (before !== undefined && at >= before) ||
      said === undefined ||
      (!call && part.type !== "text") ||
      seen.has(key)
    ) {
      continue;
    }
    seen.add(key);
    if (!call) {
      if (values.text && !callsOnly && (!match || match.test(said))) {
        const who = role ?? "unknown";
        list({ at, role: who, text: said }, [`${at}  ${who}: ${cut(said)}`]);
      }
      continue;
    }
    count.calls += 1;
    chats.read.add(folder);
    const output = outputText(call, part);
    const error = errorText(call, part);
    if (
      (tool !== undefined && call.tool !== tool) ||
      (values.failed && !call.failed) ||
      (match && !match.test(said)) ||
      (outputMatch && !outputMatch.test(`${output}\n${error}`))
    ) {
      continue;
    }
    count.listed += 1;
    chats.listed.add(folder);
    const { exitCode } = call.result;
    const ended = part.state?.startsWith("output-") ?? false;
    const outcome = !ended
      ? "unfinished"
      : exitCode !== undefined
        ? `exit ${exitCode}`
        : call.failed
          ? "failed"
          : "ok";
    list(
      {
        at,
        error: error || undefined,
        exitCode,
        failed: call.failed,
        input: part.input,
        output: part.output,
        state: part.state,
        tool: call.tool,
      },
      [
        `${at}  ${call.tool}  ${outcome}  ${cut(said)}`,
        ...(call.failed && error
          ? [`    error: ${cut(error.trim().split("\n")[0] ?? "")}`]
          : []),
        ...(output ? [`    output: ${cut(output)}`] : []),
      ],
    );
  }
}
process.stderr.write(
  `\n${count.listed} of ${count.calls} calls, in ${chats.listed.size} of ${chats.read.size} chats\n`,
);

/** The logs in every folder, each once where one folder is inside another. */
async function logsIn(dirs: string[]): Promise<string[]> {
  return [...new Set((await Promise.all(dirs.map(sessionLogs))).flat())].sort();
}

function pattern(source: string | undefined): RegExp | undefined {
  try {
    return source === undefined ? undefined : new RegExp(source);
  } catch (error) {
    refuseArgs(error instanceof Error ? error.message : String(error), USAGE);
  }
}

/** On one line, cut to `--width`. */
function cut(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  return line.length > width ? `${line.slice(0, width)}…` : line;
}

function inputText({ tool: name }: LoggedCall, { input }: LoggedPart["part"]) {
  const command: unknown =
    name === "bash" && typeof input === "object" && input !== null
      ? Reflect.get(input, "command")
      : undefined;
  return typeof command === "string" ? command : JSON.stringify(input ?? null);
}

function outputText({ result }: LoggedCall, { output }: LoggedPart["part"]) {
  return result.output ?? (output === undefined ? "" : JSON.stringify(output));
}

/** What a call said went wrong: its own error, else its commands' stderr. */
function errorText({ result }: LoggedCall, part: LoggedPart["part"]) {
  return (
    part.errorText ??
    result.stderr ??
    result.ran?.find((run) => run.stderr?.trim())?.stderr ??
    ""
  );
}
