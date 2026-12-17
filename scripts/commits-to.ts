// Prints the Commits-to trailers of the commits that wrote the lines a change
// changes or removes, so a contract one of them made is in view before the
// change goes further rather than found broken by a later review. Shown, never
// enforced; exits 0 whatever it finds.
//
//   node scripts/commits-to.ts <base> <rev>
//
// The change is `git diff <base>...<rev>`, and its lines are blamed at <base>.
// scripts/land-checks.sh runs it before a landing, scripts/commit.sh after a
// commit.
import { execFileSync } from "node:child_process";

const [base, rev] = process.argv.slice(2);
if (base === undefined || rev === undefined) {
  console.error("usage: node scripts/commits-to.ts <base> <rev>");
  process.exit(1);
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });

const writers = new Set<string>();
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
  for (const [, start, count = "1"] of hunks) {
    if (start === undefined || count === "0") continue;
    const blame = git(
      "blame",
      "--porcelain",
      "-L",
      `${start},+${count}`,
      base,
      "--",
      file,
    );
    for (const [, sha] of blame.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) {
      if (sha !== undefined) writers.add(sha);
    }
  }
}

const found: string[] = [];
for (const sha of writers) {
  const [subject = "", ...body] = git("log", "-1", "--format=%B", sha).split(
    "\n",
  );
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
  console.log(
    `commits whose lines this change changes made these contracts; check it keeps them:\n${found.join("\n")}`,
  );
}
