/**
 * Which sed scripts may run without the OS sandbox, for the `sed` rule in
 * `unsandboxed-uutils.ts`.
 *
 * GNU sed opens a file by name for `r`, `R`, `w`, `W`, `s///w`, `-f`, `-i`
 * and its operands, and starts a program for `e` and `s///e`; nothing in it
 * loads a library, uses the network or passes on its environment. The rule
 * accepts no option that names a file and hands the operand over as stdin,
 * and the reader below accepts only commands that work on the text they are
 * given. `--sandbox` goes ahead of every other argument as well
 * (`sedArgsOutside`), since sed refuses those commands only in what it
 * compiles after that option. It refuses while it reads the script, before any
 * input is read or output printed.
 *
 * What is left is sed itself: a C program, reading a script and a file that
 * may both come from someone else. A memory bug in it would run as the person
 * with no sandbox around it, as one in the C regular expression library
 * `grep` links would. So the reader is a list of what is let through rather
 * than of what is not, and leaves out back-references in a pattern, whose
 * matcher is the part of the GNU regular expression code with the longest
 * history of bugs.
 */

import { sedProgramArgs } from "./sed-args";

/** Commands that take nothing after them and print nothing but the text. */
const PLAIN = "=dDgGhHnNpPxz";

/** What a `s` or `y` may be delimited by: none a pattern gives a meaning of its own. */
const DELIMITER = /[!"#%&',/:;<=>@_`|~-]/;

/** Reads past spaces and tabs. */
function pastBlanks(script: string, at: number): number {
  let end = at;
  while (script[end] === " " || script[end] === "\t") {
    end++;
  }
  return end;
}

function pastDigits(script: string, at: number): number {
  let end = at;
  while (/^\d$/.test(script[end] ?? "")) {
    end++;
  }
  return end;
}

/**
 * Reads a bracket expression from after its `[`, state for state as sed's
 * `snarf_char_class` does: 1 after a `[` inside it, 2 inside `[:alpha:]`,
 * `[.x.]` or `[=x=]`, 3 after what may close that, and 0 otherwise. A
 * backslash is a character like any other.
 */
function pastBrackets(script: string, from: number): number | undefined {
  let at = from;
  if (script[at] === "^") {
    at++;
  }
  if (script[at] === "]") {
    at++;
  }
  let state = 0;
  let closer = "";
  for (; at < script.length; at++) {
    const char = script[at] ?? "";
    if (char === "\n") {
      return undefined;
    }
    if (char === "[") {
      state = state === 0 ? 1 : state;
      continue;
    }
    if (char === "]" && state < 2) {
      return at + 1;
    }
    if (/[.:=]/.test(char) && state === 1) {
      closer = char;
      state = 2;
    } else if (char === closer && state === 2) {
      state = 3;
    } else if (char === "]" && state === 3) {
      state = 0;
    } else {
      state = state < 2 ? 0 : 2;
    }
  }
  return undefined;
}

/** Reads a pattern, a replacement or a list of characters to its delimiter. */
function pastDelimited(
  script: string,
  from: number,
  delimiter: string,
  kind: "pattern" | "text",
): number | undefined {
  let at = from;
  while (at < script.length) {
    const char = script[at];
    if (char === delimiter) {
      return at + 1;
    }
    if (char === "\n") {
      return undefined;
    }
    if (char === "\\") {
      const next = script[at + 1];
      if (
        next === undefined ||
        next === "c" ||
        (kind === "pattern" && /[1-9\n]/.test(next))
      ) {
        return undefined;
      }
      at += 2;
    } else if (char === "[" && kind === "pattern") {
      const end = pastBrackets(script, at + 1);
      if (end === undefined) {
        return undefined;
      }
      at = end;
    } else {
      at++;
    }
  }
  return undefined;
}

/** Reads a line number, `$`, a pattern, or after a comma `+N` and `~N`. */
function pastAddress(
  script: string,
  from: number,
  second: boolean,
): number | undefined {
  const char = script[from] ?? "";
  if (char === "$") {
    return from + 1;
  }
  if (second && (char === "+" || char === "~")) {
    const end = pastDigits(script, from + 1);
    return end === from + 1 ? undefined : end;
  }
  if (/\d/.test(char)) {
    const end = pastDigits(script, from);
    if (script[end] !== "~") {
      return end;
    }
    const step = pastDigits(script, end + 1);
    return step === end + 1 ? undefined : step;
  }
  const custom = char === "\\";
  const delimiter = custom ? (script[from + 1] ?? "") : char;
  if (custom ? !DELIMITER.test(delimiter) : delimiter !== "/") {
    return undefined;
  }
  let end = pastDelimited(
    script,
    from + (custom ? 2 : 1),
    delimiter,
    "pattern",
  );
  while (end !== undefined && /^[IM]$/.test(script[end] ?? "")) {
    end++;
  }
  return end;
}

/** Reads the text of an `a`, `i` or `c`, to the end of a line no backslash continues. */
function pastText(script: string, from: number): number | undefined {
  let at = pastBlanks(script, from);
  if (at >= script.length) {
    return undefined;
  }
  // `a\` and a new line, or the one-line form with its text escaped.
  if (script[at] === "\\") {
    at += 2;
    if (at > script.length) {
      return undefined;
    }
  }
  while (at < script.length && script[at] !== "\n") {
    if (script[at] === "\\") {
      at++;
      if (at >= script.length) {
        return undefined;
      }
    }
    at++;
  }
  return at;
}

/** Whether a command that takes nothing more ends here. */
function endsCommand(script: string, from: number): number | undefined {
  const at = pastBlanks(script, from);
  return at >= script.length || /[\n;}#]/.test(script[at] ?? "")
    ? at
    : undefined;
}

/** Reads one command from its letter, or undefined for one not on the list. */
function pastCommand(script: string, from: number): number | undefined {
  const letter = script[from] ?? "";
  const after = from + 1;
  if (letter !== "" && PLAIN.includes(letter)) {
    return endsCommand(script, after);
  }
  switch (letter) {
    case "{": {
      return after;
    }
    case "}": {
      return endsCommand(script, after);
    }
    case "q":
    case "Q": {
      return endsCommand(script, pastDigits(script, pastBlanks(script, after)));
    }
    case ":":
    case "b":
    case "t":
    case "T": {
      let end = pastBlanks(script, after);
      while (/^[\w.-]$/.test(script[end] ?? "")) {
        end++;
      }
      return endsCommand(script, end);
    }
    case "a":
    case "i":
    case "c": {
      return pastText(script, after);
    }
    case "s":
    case "y": {
      const delimiter = script[after] ?? "";
      if (!DELIMITER.test(delimiter)) {
        return undefined;
      }
      const middle = pastDelimited(
        script,
        after + 1,
        delimiter,
        letter === "s" ? "pattern" : "text",
      );
      let end =
        middle === undefined
          ? undefined
          : pastDelimited(script, middle, delimiter, "text");
      while (
        letter === "s" &&
        end !== undefined &&
        /^[\dgIiMmp \t]$/.test(script[end] ?? "")
      ) {
        end++;
      }
      return end === undefined ? undefined : endsCommand(script, end);
    }
    default: {
      return undefined;
    }
  }
}

/**
 * Whether every command in a sed script only works on the text sed is given:
 * it reads the script as sed 4.10's `compile_program` does and stops at
 * anything outside what is listed above, which includes a script sed would
 * refuse. `F` is not on the list because it prints the input's name, nor `l`,
 * whose lines end where the shell's `COLS` says.
 */
export function sedScriptOnlyEditsText(script: string): boolean {
  let at = 0;
  for (;;) {
    while (/^[;\t-\r ]$/.test(script[at] ?? "")) {
      at++;
    }
    if (at >= script.length) {
      return true;
    }
    if (script[at] === "#") {
      const end = script.indexOf("\n", at);
      if (end === -1) {
        return true;
      }
      at = end;
      continue;
    }
    if (/[\d$/\\]/.test(script[at] ?? "")) {
      const first = pastAddress(script, at, false);
      if (first === undefined) {
        return false;
      }
      at = pastBlanks(script, first);
      if (script[at] === ",") {
        const second = pastAddress(script, pastBlanks(script, at + 1), true);
        if (second === undefined) {
          return false;
        }
        at = pastBlanks(script, second);
      }
    }
    if (script[at] === "!") {
      at = pastBlanks(script, at + 1);
    }
    const end = pastCommand(script, at);
    if (end === undefined) {
      return false;
    }
    at = end;
  }
}

/** sed's arguments for a run outside the sandbox: `--sandbox` before any script it compiles. */
export function sedArgsOutside(
  args: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  return ["--sandbox", ...sedProgramArgs(args, platform)];
}

/**
 * The sed build the reader was written against: the instrument-org/sed-build
 * release and each target's program by sha256, which
 * `unsandboxed-uutils-integrity.ts` checks a program against. A test holds
 * them equal to `apps/studio/scripts/download-data-tools.ts`, so a new
 * release fails until its sources have been read again.
 */
export const REVIEWED_SED = {
  hashes: {
    "darwin-arm64":
      "7b30ac185f5a5a2f5bdc2818fd65ebdc6dbc67c3c383ac11f31e30bfbc435a78",
    "darwin-x64":
      "dd0c81f0a0c4e0339e41a44c2c66bb89641aa8c5b0527955380a53f531ad8866",
    "linux-arm64":
      "8cccb66cd27c3cdf6f0680ccb4a20b3168fff62a5d8ad00f174433d1283a1db7",
    "linux-x64":
      "3fcd9135ada00cd767c4ff4a61439024ca662915fde92ba19bfdbb16f5158911",
    "win32-arm64":
      "0619ae4e1537a8703ec9f623d912ca2a3bdc43fe271251e5625dbd1da85f5fa4",
    "win32-x64":
      "6ef75c0dff10fc012f22557d10b3eb26607ca0fbc23a72ab84d869d88d7a53b4",
  },
  release: "4.10-1",
} as const;
