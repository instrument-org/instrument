// Refuses a commit that changes words a person chose: a line under a
// `copy: <person>` comment (AGENTS.md › UI copy), unless its message carries a
// `Copy-change: <person> asked` trailer. Run by the commit-msg hook and by
// scripts/commit.sh, which builds commits without git's hooks.
//
//   node scripts/copy-marks.ts <message-file> <base>
//
// What is checked is the index (GIT_INDEX_FILE when set) against <base>. A
// mark covers its own line, the next line that is not blank, and the lines
// after that indented deeper than it, so a prop's multi-line value is covered
// whole; when that line is JSX text, its wrapped lines at the same indent are
// too. The mark's removal counts as a change; the same words at another indent,
// wrapped elsewhere or in another place in the file do not. A mark quoted in a code span
// (`// copy: neil` in prose) is an example and covers nothing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [messageFile, base] = process.argv.slice(2);
if (messageFile === undefined || base === undefined) {
  console.error("usage: node scripts/copy-marks.ts <message-file> <base>");
  process.exit(1);
}
if (/^Copy-change: \S/m.test(readFileSync(messageFile, "utf8")))
  process.exit(0);

const MARK = /(?<![`{])(?:\/\/|\/\*|\{\/\*|<!--)\s*copy:\s*([\w-]+)/;
/** A line of JSX text: words, not a tag, a brace, a prop or a statement. */
const PROSE =
  /^(?![\w$]+\s*[=:(]|(?:const|let|return|export|import)\b)[\p{L}\d“"‘'(]/u;
const CHECKED = /\.(?:tsx?|jsx?|mjs|md|mdx|html|astro)$/;

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const indent = (line: string) => line.length - line.trimStart().length;

type Span = {
  first: number;
  last: number;
  person: string;
  /** Everything the mark covers, each run of white space one space. */
  text: string;
  words: string;
};

/** The 1-based line spans a file's marks cover. */
function spans(lines: string[]): Span[] {
  const found: Span[] = [];
  lines.forEach((line, index) => {
    const person = MARK.exec(line)?.[1];
    if (person === undefined) return;
    let next = index + 1;
    while (next < lines.length && lines[next]?.trim() === "") next++;
    const first = lines[next];
    if (first === undefined) return;
    let last = next;
    const prose = PROSE.test(first.trim());
    while (last + 1 < lines.length) {
      const after = lines[last + 1] ?? "";
      const deeper = indent(after) > indent(first);
      const wrapped =
        prose && indent(after) === indent(first) && PROSE.test(after.trim());
      if (after.trim() === "" || !(deeper || wrapped)) break;
      last++;
    }
    found.push({
      first: index + 1,
      last: last + 1,
      person,
      text: lines
        .slice(next, last + 1)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
      words: first.trim(),
    });
  });
  return found;
}

const touched: string[] = [];
// A renamed file is read under the name <base> has it by, so moving one is not
// a change to its words and editing one while moving it is.
for (const entry of git(
  "diff",
  "--cached",
  "--name-status",
  "--find-renames",
  "--diff-filter=MDR",
  base,
)
  .split("\n")
  .filter(Boolean)) {
  const [status, file = "", renamed = file] = entry.split("\t");
  if (!CHECKED.test(file)) continue;
  const before = git("show", `${base}:${file}`);
  if (!MARK.test(before)) continue;
  const kept =
    status === "D" ? [] : spans(git("show", `:${renamed}`).split("\n"));
  const marked = spans(before.split("\n")).filter((span) => {
    const same = kept.findIndex(
      (after) => after.person === span.person && after.text === span.text,
    );
    if (same !== -1) kept.splice(same, 1);
    return same === -1;
  });
  const hunks = git(
    "diff",
    "--cached",
    "-U0",
    "--find-renames",
    base,
    "--",
    file,
    renamed,
  ).matchAll(/^@@ -(\d+)(?:,(\d+))? /gm);
  for (const [, start = "0", count = "1"] of hunks) {
    const from = Number(start);
    const size = Number(count);
    for (const span of marked) {
      // A pure insertion goes after line `from`; it changes the span only
      // when it lands inside it.
      const hit =
        size === 0
          ? from >= span.first && from < span.last
          : from <= span.last && from + size - 1 >= span.first;
      if (hit)
        touched.push(
          `  ${file}:${String(span.first)} copy: ${span.person}  ${span.words}`,
        );
    }
  }
}

if (touched.length > 0) {
  console.error(
    [
      "copy: this commit changes words a person chose (AGENTS.md › UI copy):",
      ...new Set(touched),
      "Change them only when the person you work for names them, then add a",
      "`Copy-change: <person> asked` trailer and move the mark to whoever chose the new words.",
    ].join("\n"),
  );
  process.exit(1);
}
