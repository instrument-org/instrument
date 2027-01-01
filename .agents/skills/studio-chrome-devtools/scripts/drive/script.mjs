// A script handed to `run`: its words wrapped as a module, and what went
// wrong in it told by its own lines.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The wrapper's lines before the script's first. */
const LINES_BEFORE = 3;

/**
 * Statements as a module that runs them with every word in scope. They run in
 * a function of their own, so a script may name its own variables after words
 * it does not use.
 */
export function wordsModule(body, names) {
  return `export const isWords = true;
export default (__words, args) => { const { ${names.join(", ")} } = __words;
return (async () => {
${body}
})(); };
`;
}

/**
 * What tells a script's errors by its own lines: `file` is the module that
 * ran, `text` what the person wrote, and `isWords` whether it was wrapped.
 */
export function scriptPlaces({ file, isWords, names = [], text }) {
  const lines = text.split("\n");
  // A stack names the file as a URL does, `--check` as the disk does.
  const name = `(?:${[file, pathToFileURL(file).pathname]
    .map((each) =>
      path.basename(each).replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("|")})`;
  const place = (line) => {
    const own = line - (isWords ? LINES_BEFORE : 0);
    return own >= 1 && own <= lines.length
      ? { code: lines[own - 1].trim(), line: own }
      : undefined;
  };
  /** The script line a stack passes through, the innermost one. */
  const inStack = (stack) => {
    const found = new RegExp(`${name}(?:\\?[^:\\s]*)?:(\\d+)`).exec(
      stack ?? "",
    );
    return found ? place(Number(found[1])) : undefined;
  };
  return {
    /** Where in the script an error came from. */
    of: (error) => inStack(error?.stack) ?? inStack(error?.calledFrom),
    /** The error's message, with what a script that reused a word's name did. */
    message(error) {
      const message = error instanceof Error ? error.message : String(error);
      const word = /^Cannot access '([\w$]+)' before initialization/.exec(
        message,
      )?.[1];
      return isWords && names.includes(word)
        ? `${message}\n${word} is a word, and a variable of that name hides it, on its own line too: name the variable something else.`
        : message;
    },
    /** Why the module does not parse, by the script's own line, or undefined when it does. */
    syntaxError() {
      const { status, stderr } = spawnSync(
        process.execPath,
        ["--check", file],
        { encoding: "utf8" },
      );
      if (status === 0) return undefined;
      const at = place(
        Number(new RegExp(`${name}:(\\d+)`).exec(stderr)?.[1] ?? 0),
      );
      const reason = /^\w*Error: .*$/m.exec(stderr)?.[0] ?? stderr.trim();
      return `The script does not parse: ${reason}${at ? `\n  line ${at.line}: ${at.code}` : isWords ? "\nIts brackets do not close." : ""}`;
    },
  };
}

/** Where a script stopped and why, in one line, for the end of its output. */
export function stoppedLine(message, at) {
  const [first, ...rest] = message.split("\n");
  const detail = rest.find((line) =>
    /^(?:Nearest|Its last try threw): /.test(line),
  );
  const code =
    at && (at.code.length > 100 ? `${at.code.slice(0, 99)}…` : at.code);
  return `Stopped${at ? ` at line ${at.line}, \`${code}\`` : ""}: ${first}${detail ? ` ${detail}` : ""}`;
}

/**
 * What a script returned, with the promises left in it answered: `return {
 * text: page().text() }` means the text.
 */
export async function resolveWithin(value) {
  const settled = await value;
  if (Array.isArray(settled)) {
    return Promise.all(settled.map(resolveWithin));
  }
  if (settled && Object.getPrototypeOf(settled) === Object.prototype) {
    return Object.fromEntries(
      await Promise.all(
        Object.entries(settled).map(async ([key, each]) => [
          key,
          await resolveWithin(each),
        ]),
      ),
    );
  }
  return settled;
}

/** A purpose no longer than `max`, cut between words where it can be. */
export function shortened(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).trim();
}
