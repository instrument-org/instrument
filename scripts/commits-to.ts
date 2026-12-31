// Prints the Commits-to trailers of the commits that wrote the lines a change
// changes or removes, so a contract one of them made is in view before the
// change goes further rather than found broken by a later review. Shown, never
// enforced; exits 0 whatever it finds.
//
//   node scripts/commits-to.ts <base> <rev> [--all]
//
// The commits that wrote the most of those lines come first, and only the
// first CONTRACTS_SHOWN contracts are printed without --all.
//
// The change is `git diff <base>...<rev>`, and its lines are blamed at <base>.
// scripts/land-checks.sh runs it before a landing, scripts/commit.sh after a
// commit.
import { execFileSync } from "node:child_process";

const CONTRACTS_SHOWN = 8;

const [base, rev, all] = process.argv.slice(2);
if (base === undefined || rev === undefined) {
  console.error("usage: node scripts/commits-to.ts <base> <rev> [--all]");
  process.exit(1);
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

/** How many of the change's lines each commit wrote. */
const writers = new Map<string, number>();
// A renamed file is blamed under the name <base> has it by. A submodule pin
// has no lines to blame.
for (const entry of git(
  "diff",
  "--name-status",
  "--diff-filter=MDR",
  "--ignore-submodules=all",
  `${base}...${rev}`,
)
  .split("\n")
  .filter(Boolean)) {
  const [, file = "", renamed = file] = entry.split("\t");
  const hunks = git(
    "diff",
    "-U0",
    `${base}...${rev}`,
    "--",
    file,
    renamed,
  ).matchAll(/^@@ -(\d+)(?:,(\d+))? /gm);
  const ranges = [...hunks].flatMap(([, start, count = "1"]) =>
    start === undefined || count === "0" ? [] : ["-L", `${start},+${count}`],
  );
  if (ranges.length === 0) continue;
  const blame = git("blame", "--porcelain", ...ranges, base, "--", file);
  for (const [, sha] of blame.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) {
    if (sha !== undefined) writers.set(sha, (writers.get(sha) ?? 0) + 1);
  }
}

const shas = [...writers].sort(([, a], [, b]) => b - a).map(([sha]) => sha);
// Without a sha git log would print HEAD's message.
const messages = new Map(
  (shas.length === 0
    ? ""
    : git("log", "--no-walk", "--format=%H%n%B%x00", ...shas)
  )
    .split("\0")
    .map((entry) => {
      const [sha = "", ...message] = entry.trimStart().split("\n");
      return [sha, message];
    }),
);

const found: string[] = [];
for (const sha of shas) {
  const [subject = "", ...body] = messages.get(sha) ?? [];
  // A value wrapped onto unindented lines still reads as one contract, up to
  // the next trailer; a wrapped line that only looks like `Word: ...` is prose.
  let contract: string | undefined;
  for (const line of [...body, ""]) {
    if (
      contract !== undefined &&
      line.trim() !== "" &&
      !/^(Rejected|Commits-to|Not-tested|Tested|Related|Related-report|Report|Review|Follow-up|Slack|Copy-change|Fixes-CI|Upstream|Co-Authored-By|Signed-off-by): /i.test(
        line,
      )
    ) {
      contract += ` ${line.trim()}`;
      continue;
    }
    if (contract !== undefined)
      found.push(`  ${sha.slice(0, 9)} ${subject}\n    ${contract}`);
    contract = /^Commits-to: (.+)$/.exec(line)?.[1];
  }
}
if (found.length > 0) {
  const shown = all === "--all" ? found : found.slice(0, CONTRACTS_SHOWN);
  console.log(
    `commits whose lines this change changes made these contracts; check it keeps them:\n${shown.join("\n")}`,
  );
  if (shown.length < found.length) {
    console.log(
      `  and ${found.length - shown.length} more: node scripts/commits-to.ts ${base} ${rev} --all`,
    );
  }
}
