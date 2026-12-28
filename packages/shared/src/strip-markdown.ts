// Reduces Markdown to plain text for surfaces that render no formatting, such
// as native notification bodies. This is preview-quality, not a CommonMark
// parser: it drops the common inline and block markers that would otherwise
// show up as literal symbols, and accepts imperfect output on exotic input.
export function stripMarkdown(markdown: string): string {
  // Fenced code blocks: drop the fence lines, keep the code between them.
  const unfenced = markdown.replaceAll(/^\s*(?:```|~~~)[^\n]*$/gm, "");

  return keepingInlineCode(unfenced, (words) => {
    // Images: drop them; their alt text rarely reads well inline.
    let text = words.replaceAll(IMAGE, "");

    text = stripTables(text);

    // Leading block markers: ATX headings, blockquotes, list bullets and the
    // checkbox a task list puts after one.
    text = text.replaceAll(/^\s{0,3}#{1,6}\s+/gm, "");
    text = text.replaceAll(/^\s{0,3}>\s?/gm, "");
    text = text.replaceAll(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, "");
    text = text.replaceAll(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "");

    return stripLinksAndEmphasis(text);
  });
}

/** One run of words, such as a table cell, with its inline marks taken off and an image read as its alt text. */
export function stripInlineMarkdown(markdown: string): string {
  return keepingInlineCode(markdown, (words) =>
    stripLinksAndEmphasis(words.replaceAll(IMAGE, "$1")),
  );
}

// A link's words, which can hold a pair of brackets, and its target, which can
// hold a pair of parentheses or be wrapped in angle brackets.
const LABEL = String.raw`\[((?:[^\[\]]|\[[^\[\]]*\])*)\]`;
const TARGET = String.raw`\((?:<[^>\n]*>[^)]*|(?:[^()]|\([^()]*\))*)\)`;
const IMAGE = new RegExp(`!${LABEL}${TARGET}`, "g");
const LINK = new RegExp(LABEL + TARGET, "g");

function stripLinksAndEmphasis(markdown: string): string {
  // Links: keep the visible text, drop the target.
  let text = markdown.replaceAll(LINK, "$1");

  // Emphasis and strikethrough. Run the asterisk/tilde pass twice for nesting.
  text = text.replaceAll(/(\*{1,3}|~~)(?!\s)(.+?)(?<!\s)\1/g, "$2");
  text = text.replaceAll(/(\*{1,3}|~~)(?!\s)(.+?)(?<!\s)\1/g, "$2");
  // Underscores only when not inside a word, to spare snake_case identifiers.
  return text.replaceAll(/\b(_{1,3})(?!\s)(.+?)(?<!\s)\1\b/g, "$2");
}

/**
 * Runs `strip` with each inline code span out of its reach, since what looks
 * like a mark in code (`*.ts`, `__init__.py`) is part of the code. A span
 * stands as its index between two private-use characters meanwhile.
 */
function keepingInlineCode(
  markdown: string,
  strip: (words: string) => string,
): string {
  const spans: string[] = [];
  const held = markdown.replaceAll(
    /(?<!`)(`+)(?!`)((?:[^\n]|\n(?!\s*\n))+?)(?<!`)\1(?!`)/g,
    (_whole, _ticks: string, code: string) =>
      `\uE000${(spans.push(code) - 1).toString()}\uE001`,
  );
  return strip(held).replaceAll(
    /\uE000(\d+)\uE001/g,
    (whole, index: string) => spans[Number(index)] ?? whole,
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
          .split(/(?<!\\)\|/)
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(" · "),
      );
}
