import { type CodeLine } from "@/shared/code-lines";
import {
  syntaxLanguage,
  type SyntaxToken,
  syntaxTokensOf,
} from "@/shared/syntax-highlight";
import { type LanguageDescription } from "@codemirror/language";
import { noop } from "radashi";
import { useEffect, useState } from "react";

// The colors of a message's code, in the box and once sent: the language is
// the word after the opening backticks, and code naming none stays plain.

/** Past this a block stays plain: each edit in the box parses it again. */
const MAX_COLORED_CHARS = 50_000;

/** One line of colored code. */
export interface ColoredLine {
  /** The grammar's name, which some kinds of token are colored by. */
  language: string;
  tokens: SyntaxToken[];
}

/**
 * The colored lines among `lines`, whose places in code are `code`, and the
 * grammars still to load, whose code is plain until they have.
 */
export function colorCode(
  lines: readonly string[],
  code: readonly (CodeLine | undefined)[],
): {
  colored: (ColoredLine | undefined)[];
  toLoad: LanguageDescription[];
} {
  const colored: (ColoredLine | undefined)[] = lines.map(() => undefined);
  const toLoad = new Set<LanguageDescription>();
  code.forEach((opening, start) => {
    if (!opening?.isFirst) {
      return;
    }
    const length = code.slice(start).findIndex((line) => line?.isLast);
    const end = start + length + (opening.isClosed ? 0 : 1);
    const words = lines.slice(start + 1, end).join("\n");
    if (words.trim() === "" || words.length > MAX_COLORED_CHARS) {
      return;
    }
    const description = syntaxLanguage(
      /`\s*([^\s`{,]+)/.exec(lines[start] ?? "")?.[1],
    );
    if (!description) {
      return;
    }
    if (!description.support) {
      toLoad.add(description);
      return;
    }
    const language = description.name.toLowerCase();
    syntaxTokensOf(words, description).forEach((tokens, index) => {
      colored[start + 1 + index] = { language, tokens };
    });
  });
  return { colored, toLoad: [...toLoad] };
}

/** Loads grammars, calling `onLoad` once they have. One that fails leaves its code plain. */
export function loadGrammars(
  grammars: readonly LanguageDescription[],
  onLoad: () => void,
) {
  void Promise.all(
    grammars.map((grammar) =>
      grammar.load().then(
        () => true,
        () => false,
      ),
    ),
  ).then((loaded) => {
    if (loaded.includes(true)) {
      onLoad();
    }
  }, noop);
}

/** The colored lines of a message's code, plain until its grammars load. */
export function useCodeColors(
  lines: readonly string[],
  code: readonly (CodeLine | undefined)[],
): (ColoredLine | undefined)[] {
  // Reads which grammars have loaded while rendering, which a memoized render
  // would answer from before they had.
  "use no memo";
  const [, setLoads] = useState(0);
  const { colored, toLoad } = colorCode(lines, code);
  const names = toLoad.map(({ name }) => name).join("\n");
  useEffect(() => {
    if (names === "") {
      return;
    }
    let live = true;
    const grammars = names
      .split("\n")
      .flatMap((name) => syntaxLanguage(name) ?? []);
    loadGrammars(grammars, () => {
      if (live) {
        setLoads((count) => count + 1);
      }
    });
    return () => {
      live = false;
    };
  }, [names]);
  return colored;
}
