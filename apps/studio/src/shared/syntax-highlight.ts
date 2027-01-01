import { LanguageDescription, LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type Tree, TreeFragment } from "@lezer/common";
import {
  highlightCode,
  type Tag,
  tagHighlighter,
  tags as t,
} from "@lezer/highlight";

/**
 * Code highlighted the one way the app highlights it, with CodeMirror's Lezer
 * grammars: the editors through CodeMirror itself, and every view that only
 * shows code (a reply's code blocks, a command, a notebook's cells, a file's
 * thumbnail) as static markup from {@link highlightLines}. Both mark a token
 * with the same class, `syntax-<kind>`, colored in `code-colors.css`, so code
 * reads the same wherever it is and a theme is one stylesheet.
 */

/** The kinds of token that are colored, and the grammar tags each covers. */
const TOKEN_KINDS: { kind: string; tag: Tag | Tag[] }[] = [
  {
    kind: "keyword",
    tag: [
      t.keyword,
      t.modifier,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.operator,
      t.escape,
      t.character,
    ],
  },
  {
    kind: "string",
    tag: [t.string, t.special(t.string), t.regexp, t.docString],
  },
  {
    kind: "constant",
    tag: [
      t.number,
      t.bool,
      t.null,
      t.atom,
      t.self,
      t.constant(t.variableName),
      t.standard(t.variableName),
      t.standard(t.typeName),
      t.special(t.variableName),
      t.unit,
      t.color,
      t.url,
      t.attributeName,
      t.monospace,
    ],
  },
  { kind: "comment", tag: [t.comment, t.meta] },
  {
    kind: "function",
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.macroName,
    ],
  },
  {
    kind: "entity",
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.definition(t.typeName),
      t.labelName,
      t.changed,
    ],
  },
  { kind: "tag", tag: [t.tagName, t.quote, t.inserted] },
  { kind: "invalid", tag: t.invalid },
  { kind: "deleted", tag: t.deleted },
  { kind: "property", tag: [t.propertyName, t.definition(t.propertyName)] },
  { kind: "heading", tag: t.heading },
  { kind: "emphasis", tag: t.emphasis },
  { kind: "strong", tag: t.strong },
  { kind: "strikethrough", tag: t.strikethrough },
  { kind: "link", tag: t.link },
];

/** Marks each token with its kind's class, for CodeMirror and for static markup alike. */
export const syntaxClassHighlighter = tagHighlighter(
  TOKEN_KINDS.map(({ kind, tag }) => ({ class: `syntax-${kind}`, tag })),
);

/**
 * Every grammar the app has: CodeMirror's own set, community ones for
 * languages it lacks, and our own for Blood, each loaded the first time it is
 * asked for.
 */
export const syntaxLanguages: readonly LanguageDescription[] = [
  ...languages,
  LanguageDescription.of({
    extensions: ["blood"],
    load: async () =>
      new LanguageSupport((await import("./blood-language")).bloodLanguage),
    name: "Blood",
  }),
  LanguageDescription.of({
    alias: ["ex", "exs"],
    extensions: ["ex", "exs"],
    load: async () => (await import("codemirror-lang-elixir")).elixir(),
    name: "Elixir",
  }),
  LanguageDescription.of({
    extensions: ["nix"],
    load: async () => (await import("@replit/codemirror-lang-nix")).nix(),
    name: "Nix",
  }),
  LanguageDescription.of({
    alias: ["sol"],
    extensions: ["sol"],
    load: async () =>
      (await import("@replit/codemirror-lang-solidity")).solidity,
    name: "Solidity",
  }),
  LanguageDescription.of({
    extensions: ["svelte"],
    load: async () => (await import("@replit/codemirror-lang-svelte")).svelte(),
    name: "Svelte",
  }),
];

/**
 * What callers name a language by that the grammars do not: ids from the
 * extension table and fence words a reply uses. Anything else is matched by
 * the grammar's own name and aliases, and then by its file extensions, which
 * covers `py`, `rs`, `md` and the like.
 */
const ALIASES: Record<string, string> = {
  console: "shell",
  docker: "dockerfile",
  fish: "shell",
  jsonc: "json",
  matlab: "octave",
  mdx: "markdown",
  shellscript: "shell",
  vb: "vb.net",
};

/** Names for no language at all, one of which LaTeX claims as an extension. */
const PLAIN_TEXT = new Set(["plain", "plaintext", "text", "txt"]);

/** The grammar for a language named by id, alias or extension; undefined for none. */
export function syntaxLanguage(
  name: string | undefined,
): LanguageDescription | undefined {
  if (!name) {
    return;
  }
  const lower = name.toLowerCase();
  if (PLAIN_TEXT.has(lower)) {
    return;
  }
  const asked = ALIASES[lower] ?? lower;
  return (
    LanguageDescription.matchLanguageName(syntaxLanguages, asked, false) ??
    syntaxLanguages.find((description) =>
      description.extensions.includes(asked),
    )
  );
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * The code from `from`, which starts a line, to its end as one
 * `<span class="line">` of `syntax-*` spans per line, marked from `tree`, a
 * parse of the whole code.
 */
function markLines(code: string, tree: Tree, from: number): string[] {
  const lines: string[] = [];
  let line = "";
  highlightCode(
    code,
    tree,
    syntaxClassHighlighter,
    (text, classes) => {
      line += classes
        ? `<span class="${classes}">${escapeHtml(text)}</span>`
        : escapeHtml(text);
    },
    () => {
      lines.push(`<span class="line">${line}</span>`);
      line = "";
    },
    from,
  );
  lines.push(`<span class="line">${line}</span>`);
  return lines;
}

/**
 * Marked lines inside the `<pre class="code-highlight"><code>` that holds
 * them, which names the grammar in `data-language`.
 */
export function encloseLines({
  language,
  lines,
}: {
  language: string;
  lines: string[];
}): string[] {
  const name = escapeHtml(language);
  const last = lines.length - 1;
  return lines.map(
    (each, index) =>
      `${index === 0 ? `<pre class="code-highlight" data-language="${name}"><code>` : ""}${each}${index === last ? "</code></pre>" : ""}`,
  );
}

function loadedGrammar(description: LanguageDescription) {
  const grammar = description.support?.language;
  if (!grammar) {
    throw new Error(`The ${description.name} grammar is not loaded yet`);
  }
  return grammar;
}

/** A colored stretch of a line, from and to in the line, with its `syntax-*` classes. */
export interface SyntaxToken {
  classes: string;
  from: number;
  to: number;
}

/**
 * Each line's colored tokens, in a grammar already loaded, for a view that
 * sets them on text it already shows.
 */
export function syntaxTokensOf(
  code: string,
  description: LanguageDescription,
): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  let at = 0;
  highlightCode(
    code,
    loadedGrammar(description).parser.parse(code),
    syntaxClassHighlighter,
    (text, classes) => {
      if (classes) {
        lines.at(-1)?.push({ classes, from: at, to: at + text.length });
      }
      at += text.length;
    },
    () => {
      lines.push([]);
      at = 0;
    },
  );
  return lines;
}

/**
 * The code as static markup in a grammar already loaded (`description.support`
 * set), one string per line, to be joined with `\n`: a
 * `<pre class="code-highlight">` whose `<code>` holds a `<span class="line">`
 * per line of `syntax-*` spans.
 */
export function highlightLoaded(
  code: string,
  description: LanguageDescription,
): string[] {
  const grammar = loadedGrammar(description);
  return encloseLines({
    language: description.name.toLowerCase(),
    lines: markLines(code, grammar.parser.parse(code), 0),
  });
}

/**
 * {@link highlightLoaded} for one block of code highlighted again each time it
 * changes, which while the code is `arriving` costs in proportion to the
 * change rather than to the block. A reply streams a long fence a few hundred
 * characters at a time, and highlighting all of it on every update costs the
 * square of its length over the stream.
 *
 * While the code is `arriving`, each call parses from the previous call's
 * tree, which Lezer reuses wherever the change leaves it whole, and marks
 * again only the lines from the one the change starts in; the lines above
 * keep the markup they were shown with. That markup can lag: text further on
 * can change how earlier text parses (an underline that makes the line above
 * it a Markdown heading), and a reused tree is not always the one a fresh
 * parse gives (YAML's indentation can come out wrong). So a call that is not
 * `arriving` parses the whole code afresh, and a finished block reads exactly
 * as {@link highlightLoaded} marks it.
 *
 * It gives the marked lines and the grammar's name, which
 * {@link encloseLines} makes into {@link highlightLoaded}'s markup.
 */
export function createIncrementalHighlighter() {
  let language: LanguageDescription | undefined;
  let code = "";
  let tree: Tree | undefined;
  /** Marked lines, without the `<pre>` that encloses them. */
  let lines: string[] = [];
  /** Where each line of `code` starts. */
  const lineStarts = [0];
  /** Whether `lines` came from one fresh parse of all of `code`. */
  let fresh = false;
  let shown = { language: "", lines };

  return {
    highlight(
      next: string,
      description: LanguageDescription,
      { arriving }: { arriving: boolean },
    ): { language: string; lines: string[] } {
      const grammar = loadedGrammar(description);
      const sameLanguage = description === language;
      if (sameLanguage && next === code && (arriving || fresh)) {
        return shown;
      }
      language = description;

      let firstLine = 0;
      if (arriving && sameLanguage && tree) {
        // Where the two first differ: mostly the old end, as code streams in.
        let changedFrom = next.startsWith(code) ? code.length : 0;
        const limit = Math.min(code.length, next.length);
        while (
          changedFrom < limit &&
          code.charCodeAt(changedFrom) === next.charCodeAt(changedFrom)
        ) {
          changedFrom++;
        }
        tree = grammar.parser.parse(
          next,
          TreeFragment.applyChanges(TreeFragment.addTree(tree), [
            {
              fromA: changedFrom,
              fromB: changedFrom,
              toA: code.length,
              toB: next.length,
            },
          ]),
        );
        // The line the change starts in, searched from the end, where a
        // streaming block changes.
        firstLine = Math.max(
          0,
          lineStarts.findLastIndex((start) => start <= changedFrom),
        );
        fresh = false;
      } else {
        tree = grammar.parser.parse(next);
        fresh = true;
      }

      const lineStart = lineStarts[firstLine] ?? 0;
      lines = lines
        .slice(0, firstLine)
        .concat(markLines(next, tree, lineStart));
      lineStarts.length = firstLine + 1;
      for (
        let at = next.indexOf("\n", lineStart);
        at !== -1;
        at = next.indexOf("\n", at + 1)
      ) {
        lineStarts.push(at + 1);
      }
      code = next;
      shown = { language: description.name.toLowerCase(), lines };
      return shown;
    },
  };
}

/**
 * {@link highlightLoaded}, loading the grammar first. Undefined when there is
 * no grammar for the language.
 */
export async function highlightLines(
  code: string,
  language: string | undefined,
): Promise<string[] | undefined> {
  const description = syntaxLanguage(language);
  if (!description) {
    return;
  }
  await description.load();
  return highlightLoaded(code, description);
}
