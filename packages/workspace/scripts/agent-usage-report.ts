import path from "node:path";

import {
  type AgentUsage,
  readAgentUsage,
  type UsageRow,
} from "./lib/agent-usage.ts";
import { parseScriptArgs, refuseArgs } from "./lib/parse-script-args.ts";

/**
 * How the agent's commands and the notes it is given do across many chats:
 *
 *   pnpm --filter @instrument-org/workspace script:agent-usage-report <folder>...
 *     [--since 2026-12-01] [--before 2026-12-22] [--split 2026-12-15]
 *     [--program agent-browser] [--top 20] [--json]
 *
 * A folder is anything holding chats' records: a workspace's
 * `.instrument/chats`, or a folder of problem reports' files. `--split` counts
 * each side of a date apart, for a change that shipped then. `--program` keeps
 * the error list to one command.
 *
 * A failure that printed nothing, as a search with no match, is counted apart
 * as silent. A note's row reads against `(every call)`: a note that changes
 * nothing is followed by what any call is. Some rows are kept for the app and
 * never sent to the agent (`workSummary`, `turnEndLayout`).
 *
 * It prints counts and error messages with their names taken out, but an error
 * can still say something private: read it here and quote only the counts.
 */
const USAGE =
  "Usage: script:agent-usage-report <folder>... [--since <date>] [--before <date>] [--split <date>] [--program <name>] [--top <n>] [--json]";
const { positionals, values } = parseScriptArgs(USAGE, {
  allowPositionals: true,
  options: {
    before: { type: "string" },
    json: { type: "boolean" },
    program: { type: "string" },
    since: { type: "string" },
    split: { type: "string" },
    top: { default: "20", type: "string" },
  },
});
if (positionals.length === 0) {
  refuseArgs("A folder of chats' records is needed.", USAGE);
}

const folders = positionals.map((folder) => path.resolve(folder));
const top = Number(values.top);
const { before, program, since, split } = values;
const periods = split
  ? [
      { before: split, since },
      { before, since: split },
    ]
  : [{ before, since }];
const usages = await Promise.all(
  periods.map((dates) => readAgentUsage(folders, dates)),
);

const rate = (row: UsageRow | undefined) =>
  row
    ? `${((100 * row.failed) / row.total).toFixed(1)}% (${row.failed}/${row.total})${row.silent > 0 ? ` +${row.silent} silent` : ""}, ${row.chats} chats`
    : "-";

function table(head: string[], body: string[][]) {
  const widths = head.map((cell, column) =>
    Math.max(cell.length, ...body.map((row) => (row[column] ?? "").length)),
  );
  return [head, ...body]
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

/** One row per name, with each period's failures beside the others'. */
function failures(title: string, pick: (usage: AgentUsage) => UsageRow[]) {
  const names = [
    ...new Set(
      usages
        .flatMap(pick)
        .sort((a, b) => b.total - a.total)
        .map((row) => row.name),
    ),
  ].slice(0, top);
  return table(
    [title, ...usages.map((usage) => `failed, ${period(usage)}`), "refused"],
    names.map((name) => {
      const each = usages.map((usage) =>
        pick(usage).find((row) => row.name === name),
      );
      return [
        name,
        ...each.map(rate),
        String(each.reduce((sum, row) => sum + (row?.refused ?? 0), 0)),
      ];
    }),
  );
}

function period(usage: AgentUsage) {
  return usage.from === ""
    ? "no chats"
    : `${usage.from.slice(0, 10)} to ${usage.to.slice(0, 10)}`;
}

if (values.json) {
  process.stdout.write(`${JSON.stringify(usages, null, 2)}\n`);
} else {
  const sections = [
    usages
      .map(
        (usage) =>
          `${period(usage)}: ${usage.chats} chats, ${usage.sessions} sessions`,
      )
      .join("\n"),
    failures("tool", (usage) => usage.tools),
    failures("command", (usage) => usage.programs),
    ...usages.flatMap((usage) => [
      `Errors, ${period(usage)}\n${table(
        ["count", "chats", "command", "message"],
        usage.errors
          .filter((row) => program === undefined || row.program === program)
          .slice(0, top)
          .map((row) => [
            String(row.count),
            String(row.chats),
            row.program,
            row.message,
          ]),
      )}`,
      `Notes, ${period(usage)}\n${table(
        ["note", "sent", "chats", "characters", "what the agent did next"],
        usage.notes.map((row) => [
          row.name,
          String(row.total),
          String(row.chats),
          String(row.averageSize),
          row.next
            .slice(0, 4)
            .map(({ share, step }) => `${step} ${Math.round(share * 100)}%`)
            .join(", "),
        ]),
      )}`,
    ]),
  ];
  process.stdout.write(`${sections.join("\n\n")}\n`);
}
