// PreToolUse hook on Bash: refuses the git commands that throw away or take in
// other sessions' uncommitted edits when they would run in this repository's
// primary checkout, where several sessions work at once. Worktrees are free.
// `PRIMARY_OK=1` in front of the command lets it through once the person has
// said so. Anything unexpected lets the command run.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** `expands`: the shell runs the substitutions in it, as its delimiter is bare. */
type Heredoc = { body: string; expands: boolean };
type Token = string | { op: string } | Heredoc;

const OPERATORS = new Set([";", "&&", "||", "|", "&", "\n", "(", ")"]);

/** Words that run the text handed to them here, a heredoc's among it. */
const RUNS_TEXT = new Set([
  "bash",
  "dash",
  "eval",
  "fish",
  "ksh",
  "parallel",
  "sh",
  "source",
  "zsh",
]);

/** What may stand ahead of a command's own name, as in `timeout -k 5 60 ./x`. */
const BEFORE_COMMAND =
  /^(?:!|\{|do|else|env|exec|if|nice|nohup|sudo|then|time|timeout|until|while|[A-Za-z_]\w*=.*|-.*|\d[\d.]*[smhd]?)$/s;

/** `<<` or `<<-` and its delimiter, quoted or bare. */
const HEREDOC = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s'"\\;&|()<>])+)/;

/** The heredoc whose text starts at `start`, and where the line after its
 * delimiter starts, or undefined when it has no closing delimiter. */
function heredocAt(
  command: string,
  start: number,
  { delimiter, tabs }: { delimiter: string; tabs: boolean },
) {
  for (let at = start; at < command.length;) {
    const newline = command.indexOf("\n", at);
    const end = newline === -1 ? command.length : newline;
    const line = command.slice(at, end);
    const text = tabs ? line.replace(/^\t+/, "") : line;
    if (text === delimiter) {
      return { body: command.slice(start, at), next: end + 1 };
    }
    // bash also ends one at the `)` that closes its `$(`.
    if (text.startsWith(`${delimiter})`)) {
      const next = end - text.length + delimiter.length;
      return { body: command.slice(start, at), next };
    }
    at = end + 1;
  }
  return undefined;
}

/** Words and operators, with quotes resolved; enough of the shell for git commands. */
export function tokenize(command: string): Token[] {
  const tokens: Token[] = [];
  let heredocs: { delimiter: string; expands: boolean; tabs: boolean }[] = [];
  let word: string | undefined;
  let i = 0;
  const push = () => {
    if (word !== undefined) tokens.push(word);
    word = undefined;
  };
  while (i < command.length) {
    const c = command.charAt(i);
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      word = (word ?? "") + command.slice(i + 1, end === -1 ? undefined : end);
      i = end === -1 ? command.length : end + 1;
    } else if (c === '"') {
      let j = i + 1;
      let text = "";
      while (j < command.length && command.charAt(j) !== '"') {
        if (command.charAt(j) === "\\" && j + 1 < command.length) j += 1;
        text += command.charAt(j);
        j += 1;
      }
      word = (word ?? "") + text;
      i = j + 1;
    } else if (c === "\\" && command.charAt(i + 1) === "\n") {
      i += 2;
    } else if (c === "\\") {
      word = (word ?? "") + command.charAt(i + 1);
      i += 2;
    } else if (c === " " || c === "\t") {
      push();
      i += 1;
    } else if (c === "#" && word === undefined) {
      while (i < command.length && command.charAt(i) !== "\n") i += 1;
    } else if (command.startsWith("<<<", i)) {
      word = (word ?? "") + "<<<";
      i += 3;
    } else {
      const two = command.slice(i, i + 2);
      const [opening, dash, delimiter = ""] =
        (two === "<<" && HEREDOC.exec(command.slice(i))) || [];
      if (opening !== undefined) {
        push();
        heredocs.push({
          delimiter: delimiter.replace(/['"\\]/g, ""),
          expands: !/['"\\]/.test(delimiter),
          tabs: dash === "-",
        });
        i += opening.length;
      } else if (two === "&&" || two === "||") {
        push();
        tokens.push({ op: two });
        i += 2;
      } else if (OPERATORS.has(c)) {
        push();
        tokens.push({ op: c });
        i += 1;
        if (c === "\n") {
          for (const { expands, ...heredoc } of heredocs) {
            const found = heredocAt(command, i, heredoc);
            // One that never closes is read on as commands.
            if (!found) break;
            tokens.push({ body: found.body, expands });
            i = found.next;
          }
          heredocs = [];
        }
      } else {
        word = (word ?? "") + c;
        i += 1;
      }
    }
  }
  push();
  return tokens;
}

/** What makes a git command unsafe in a shared checkout, or undefined. */
export function refusal(args: string[], env: Set<string>): string | undefined {
  const [sub, ...rest] = args;
  const has = (...flags: string[]) => rest.some((arg) => flags.includes(arg));
  const shortFlag = (letter: string) =>
    rest.some((arg) => /^-[a-zA-Z]+$/.test(arg) && arg.includes(letter));
  switch (sub) {
    case "stash":
      return rest[0] === "list" || rest[0] === "show"
        ? undefined
        : "git stash takes every session's edits out of the files";
    case "restore":
      return has("--staged", "-S") && !has("--worktree", "-W")
        ? undefined
        : "git restore discards edits in the files, whoever made them";
    case "checkout":
    case "switch":
      return `git ${sub} rewrites files every session here is editing`;
    case "reset":
      return has("--hard", "--merge", "--keep")
        ? "git reset --hard discards every session's edits"
        : undefined;
    case "clean":
      return shortFlag("f") || has("--force")
        ? "git clean deletes files other sessions just created"
        : undefined;
    case "add":
      return !env.has("GIT_INDEX_FILE") &&
        (has("-A", "--all", ".", ":/") || shortFlag("A"))
        ? "git add -A stages other sessions' edits into the shared index"
        : undefined;
    case "commit":
      if (has("--amend")) {
        return "git commit --amend takes in whatever the shared index holds";
      }
      return has("--all") || shortFlag("a")
        ? "git commit -a commits other sessions' edits"
        : undefined;
    case undefined:
    default:
      return undefined;
  }
}

function resolveDir(from: string, target: string): string {
  const expanded =
    target === "~" || target.startsWith("~/")
      ? path.join(os.homedir(), target.slice(1))
      : target;
  return path.resolve(from, expanded);
}

/**
 * The tokens with each heredoc read as commands where its text may run here,
 * and left out where it is only text: a file being written, a script for
 * another computer over ssh.
 */
function withHeredocs(tokens: Token[]): (string | { op: string })[] {
  const segments: string[][] = [[]];
  for (const token of tokens) {
    if (typeof token === "string") segments.at(-1)?.push(token);
    else segments.push([]);
  }
  // What follows `ssh` runs on the other computer.
  const words = segments.flatMap((segment) => {
    const ssh = segment.indexOf("ssh");
    return ssh === -1 ? segment : segment.slice(0, ssh);
  });
  const names = words.map((word) => path.basename(word.replace(/^.*>/s, "")));
  const runsText =
    names.some((name) => RUNS_TEXT.has(name)) ||
    segments.some((segment) => {
      const command = segment.find((word) => !BEFORE_COMMAND.test(word)) ?? "";
      return (
        command === "." ||
        command.startsWith("$") ||
        // A file named elsewhere in the line, as one it wrote is.
        (command.includes("/") &&
          names.filter((name) => name === path.basename(command)).length > 1)
      );
    });
  return tokens.flatMap((token) => {
    if (typeof token === "string" || "op" in token) return [token];
    return runsText ||
      /^#!.*sh\b/.test(token.body) ||
      (token.expands && /\$\(|`/.test(token.body))
      ? [...withHeredocs(tokenize(token.body)), { op: "\n" }]
      : [];
  });
}

/** Each git command in a command line, with the folder it runs in. */
export function gitCommands(
  command: string,
  cwd: string,
): { args: string[]; dir: string; env: Set<string> }[] {
  const found: { args: string[]; dir: string; env: Set<string> }[] = [];
  let dir = cwd;
  let segment: string[] = [];
  const finish = () => {
    const env = new Set<string>();
    let words = segment;
    for (
      let first = words[0];
      first !== undefined && /^[A-Za-z_][A-Za-z0-9_]*=/.test(first);
      first = words[0]
    ) {
      env.add(first.slice(0, first.indexOf("=")));
      words = words.slice(1);
    }
    if (words[0] === "cd" && words[1] !== undefined) {
      dir = resolveDir(dir, words[1]);
    } else if (words[0] === "git" || words[0]?.endsWith("/git")) {
      let gitDir = dir;
      let i = 1;
      for (let word = words[i]; word?.startsWith("-"); word = words[i]) {
        const value = words[i + 1];
        if (word === "-C" && value !== undefined) {
          gitDir = resolveDir(gitDir, value);
          i += 2;
        } else if (word === "-c") {
          i += 2;
        } else {
          i += 1;
        }
      }
      found.push({ args: words.slice(i), dir: gitDir, env });
    }
    segment = [];
  };
  for (const token of withHeredocs(tokenize(command))) {
    if (typeof token === "string") {
      segment.push(token);
    } else {
      finish();
    }
  }
  finish();
  return found;
}

function realpath(file: string): string | undefined {
  try {
    return fs.realpathSync(file);
  } catch {
    return undefined;
  }
}

/** Whether `dir` is inside this repository's primary checkout rather than a worktree. */
function inPrimaryCheckout(dir: string, repoRoot: string): boolean {
  if (!fs.existsSync(dir)) return false;
  const [gitDir = "", commonDir = ""] = execFileSync(
    "git",
    [
      "-C",
      dir,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
      "--git-common-dir",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  )
    .trim()
    .split("\n");
  const primary = realpath(path.join(repoRoot, ".git"));
  return realpath(gitDir) === primary && realpath(commonDir) === primary;
}

function main() {
  // The hook's input, of which only these two fields are read.
  const input = JSON.parse(fs.readFileSync(0, "utf8")) as {
    cwd?: unknown;
    tool_input?: { command?: unknown };
  };
  const command = input.tool_input?.command;
  if (typeof command !== "string" || /(^|\s)PRIMARY_OK=1\s/.test(command)) {
    return;
  }
  const repoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
  );
  const cwd = typeof input.cwd === "string" ? input.cwd : process.cwd();
  for (const { args, dir, env } of gitCommands(command, cwd)) {
    const why = refusal(args, env);
    if (why === undefined || !inPrimaryCheckout(dir, repoRoot)) continue;
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `Refused in the primary checkout: ${why}, and other sessions have uncommitted edits here. Work in a worktree of your own (git worktree add), and commit one path's change with scripts/commit.sh. To discard or switch anything here, ask the person first; once they say so, run the command again with PRIMARY_OK=1 in front of it.`,
        },
      }),
    );
    return;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch {
    // A guard that cannot read its input lets the command run.
  }
}
