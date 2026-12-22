/**
 * Finds the places a source file starts a program by a bare name (`"du"`,
 * not `"/usr/bin/du"`) and gives it no `env`, so the program is looked for
 * on the PATH of the process that starts it: the one the app was launched
 * with, rather than the PATH programs run with (`programSearchPath`). The
 * PATH guards of the workspace package and of Studio's main process read
 * their sources through it.
 *
 * It reads text, not types, so it sees a name written where the call is:
 * `spawn`, `spawnSync`, `execFile`, `execFileSync`, `exec`, `execSync`,
 * `execa`, `execaSync`, `promisify(execFile)(…)` and a name a file gives
 * `promisify(execFile)` or `promisify(exec)`, each in a file that imports
 * `node:child_process` or `execa`. A name passed through a variable or a
 * wrapper of the file's own is not seen.
 */

const STARTERS = [
  "spawn",
  "spawnSync",
  "execFile",
  "execFileSync",
  "exec",
  "execSync",
  "execa",
  "execaSync",
];

/** An `env` option, written out or as shorthand, not a read of `process.env`. */
const GIVES_ENV = /(?<![\w$.])env\s*[:,}]/;

const STARTS_PROGRAMS =
  /from\s+["'](node:)?child_process["']|from\s+["']execa["']/;

export interface BareNameSpawn {
  line: number;
  program: string;
}

export function bareNameSpawns(source: string): BareNameSpawn[] {
  if (!STARTS_PROGRAMS.test(source)) {
    return [];
  }
  const aliases = Array.from(
    source.matchAll(
      /\b(?:const|let)\s+([\w$]+)\s*=\s*promisify\(\s*(?:execFile|exec)\s*\)/g,
    ),
    (match) => match[1] ?? "",
  );
  const names = [...STARTERS, ...aliases].join("|");
  const call = new RegExp(
    `(?:(?<![\\w$.])(?:${names})|promisify\\(\\s*(?:execFile|exec)\\s*\\))\\s*\\(`,
    "g",
  );
  const found: BareNameSpawn[] = [];
  for (const match of source.matchAll(call)) {
    const open = match.index + match[0].length;
    const args = source.slice(open, closingParen(source, open));
    const program = bareProgram(args);
    if (program !== undefined && !GIVES_ENV.test(args)) {
      found.push({
        line: source.slice(0, match.index).split("\n").length,
        program,
      });
    }
  }
  return found;
}

/**
 * The program a call's arguments start with where it is a string literal
 * naming no folder, the first word of it for a command line; undefined for
 * a path, a computed name or anything not a literal. An array joined into a
 * command line counts by its first element.
 */
function bareProgram(args: string): string | undefined {
  const literal = /^\s*\[?\s*(["'`])((?:\\.|(?!\1).)*)/s.exec(args);
  const text = literal?.[2];
  if (text === undefined) {
    return undefined;
  }
  const program = text.split(/\s/)[0] ?? "";
  return program === "" || /[/\\]|\$\{/.test(program) ? undefined : program;
}

/** Where the call whose arguments start at `from` ends, past quoted text and comments. */
function closingParen(source: string, from: number): number {
  let depth = 1;
  let quote: string | undefined;
  for (let at = from; at < source.length; at++) {
    const char = source[at];
    if (quote === undefined && source.startsWith("//", at)) {
      at = source.indexOf("\n", at);
      if (at === -1) {
        return source.length;
      }
    } else if (quote === undefined && source.startsWith("/*", at)) {
      at = source.indexOf("*/", at);
      if (at === -1) {
        return source.length;
      }
      at++;
    } else if (quote !== undefined) {
      if (char === "\\") {
        at++;
      } else if (char === quote) {
        quote = undefined;
      }
    } else if (char === '"' || char === "'" || char === "`") {
      quote = char;
    } else if (char === "(" || char === "[" || char === "{") {
      depth++;
    } else if (char === ")" || char === "]" || char === "}") {
      depth--;
      if (depth === 0) {
        return at;
      }
    }
  }
  return source.length;
}
