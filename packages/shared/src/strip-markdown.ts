// Reduces Markdown to plain text for surfaces that render no formatting, such
// as native notification bodies. This is preview-quality, not a CommonMark
// parser: it drops the common inline and block markers that would otherwise
// show up as literal symbols, and accepts imperfect output on exotic input.
export function stripMarkdown(markdown: string): string {
  // Fenced code blocks: drop the fence lines, keep the code between them as
  // it is.
  const blocks: string[] = [];
  const unfenced = markdown
    .replaceAll(
      FENCED,
      (_block, _fence: string, code: string) =>
        `\uE002${(blocks.push(code.replace(/\n$/, "")) - 1).toString()}\uE003`,
    )
    // A fence nothing closes, as in a reply still being written.
    .replaceAll(/^\s*(?:```|~~~)[^\n]*$/gm, "");

  const stripped = keepingLiterals(unfenced, (words) => {
    // Images: drop them; their alt text rarely reads well inline.
    let text = words.replaceAll(IMAGE, "");

    text = stripTables(text);

    // An alert's marker reads as the title a reply gives it.
    text = text.replaceAll(
      /^(\s{0,3}>\s?)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gm,
      (_marker, quote: string, kind: string) =>
        `${quote}${kind.slice(0, 1)}${kind.slice(1).toLowerCase()}`,
    );

    // Leading block markers: ATX headings, blockquotes, list bullets and the
    // checkbox a task list puts after one.
    text = text.replaceAll(/^\s{0,3}#{1,6}\s+/gm, "");
    text = text.replaceAll(/^\s{0,3}(?:>[ \t]?)+/gm, "");
    text = text.replaceAll(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, "");
    text = text.replaceAll(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "");

    return stripLinksAndEmphasis(text);
  });
  return stripped.replaceAll(
    /\uE002(\d+)\uE003/g,
    (whole, index: string) => blocks[Number(index)] ?? whole,
  );
}

const FENCED = /^[ \t]*(`{3,}|~{3,})[^\n]*\n((?:[^\n]*\n)*?)[ \t]*\1[ \t]*$/gm;

/** One run of words, such as a table cell, with its inline marks taken off and an image read as its alt text. */
export function stripInlineMarkdown(markdown: string): string {
  return keepingLiterals(markdown, (words) =>
    stripLinksAndEmphasis(words.replaceAll(IMAGE, "$1")),
  );
}

// A link's words, which can hold a pair of brackets, and its target, which can
// hold a pair of parentheses or be wrapped in angle brackets.
const LABEL = String.raw`\[((?:[^\[\]]|\[[^\[\]]*\])*)\]`;
const TARGET = String.raw`\((?:<[^>\n]*>[^)]*|(?:[^()]|\([^()]*\))*)\)`;
const IMAGE = new RegExp(`!${LABEL}${TARGET}`, "g");
const LINK = new RegExp(LABEL + TARGET, "g");

const ENTITIES: Record<string, string> = {
  "#39": "'",
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function stripLinksAndEmphasis(markdown: string): string {
  // Links: keep the visible text, drop the target.
  let text = markdown.replaceAll(LINK, "$1");
  // One whose target the text was cut in the middle of.
  text = text.replace(/\[([^[\]]*)\]\([^()\s]*$/, "$1");
  text = text.replaceAll(/<(https?:\/\/[^\s<>]+)>/g, "$1");

  // Each mark looks only so far for the one that closes it: a long text of
  // marks nothing closes would otherwise take seconds.
  // Bold and strikethrough can run over a line break, though not a blank line.
  text = text.replaceAll(
    /(\*\*|~~)(?![\s*~])((?:.|\n(?!\s*\n)){1,1000}?)(?<![\s*~])\1(?![*~])/g,
    "$2",
  );
  // Emphasis and strikethrough. Run the asterisk/tilde pass twice for nesting.
  text = text.replaceAll(/(\*{1,3}|~~)(?!\s)(.{1,1000}?)(?<!\s[*~]*)\1/g, "$2");
  text = text.replaceAll(/(\*{1,3}|~~)(?!\s)(.{1,1000}?)(?<!\s[*~]*)\1/g, "$2");
  // Underscores only when not inside a word, to spare snake_case identifiers.
  text = text.replaceAll(/\b(_{1,3})(?!\s)(.{1,1000}?)(?<!\s)\1\b/g, "$2");

  return text.replaceAll(
    /&(amp|lt|gt|quot|apos|#39|nbsp);/g,
    (whole, name: string) => ENTITIES[name] ?? whole,
  );
}

// A Windows path, whose backslashes are its own (`C:\_work`), a mark written
// with a backslash to stand for itself, or a run of inline code.
const LITERAL =
  /(?<![\w\\])(?:[A-Za-z]:\\|\\\\(?=\w))[^\s*`|<>"\]]*|\\([*_~`#[\]|]|\$(?=\d))|(?<!`)(`+)(?!`)((?:[^\n]|\n(?!\s*\n)){1,1000}?)(?<!`)\2(?!`)/g;

/**
 * Runs `strip` with paths, escaped marks and inline code out of its reach, since
 * what looks like a mark in code (`*.ts`, `__init__.py`) is part of the code.
 * Each stands as its index between two private-use characters meanwhile.
 */
function keepingLiterals(
  markdown: string,
  strip: (words: string) => string,
): string {
  const literals: string[] = [];
  const held = markdown.replaceAll(
    LITERAL,
    (whole, mark?: string, _ticks?: string, code?: string) =>
      `\uE000${(literals.push(mark ?? code ?? whole) - 1).toString()}\uE001`,
  );
  return strip(held).replaceAll(
    /\uE000(\d+)\uE001/g,
    (whole, index: string) => literals[Number(index)] ?? whole,
  );
}

/** A table's rows as their cells with a dot between, without the row of dashes. */
function stripTables(text: string): string {
  const dashes = /^[ \t]*\|[ \t:|]*-[ \t:|-]*$\n?/gm;
  const undashed = text.replaceAll(dashes, "");
  return undashed === text
    ? text
    : undashed.replaceAll(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_row, cells: string) =>
        cells
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(" · "),
      );
}
