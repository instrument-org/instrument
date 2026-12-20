import { isEmbedImagePath } from "@/shared/obsidian-embeds";
import { readWikilink, wikilinkWords } from "@/shared/wikilinks";
import { Marked, type TokenizerAndRendererExtension } from "marked";

// A Markdown file's text as the HTML its thumbnail is drawn from
// (`rendered-pictures.ts`), read the way the file editor reads it where the
// two would otherwise differ: Obsidian's `[[Note]]` links show their words,
// `==words==` are highlighted, and only `~~` strikes.

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** `[[Note]]`, `[[Note|words]]` and `![[Note]]`, as the words the link shows; a picture's embed is left as written. */
const wikilink: TokenizerAndRendererExtension = {
  level: "inline",
  name: "wikilink",
  renderer: (token) =>
    token.picture === true
      ? escapeHtml(String(token.text))
      : `<a>${escapeHtml(String(token.text))}</a>`,
  start: (src) => /!?\[\[/.exec(src)?.index,
  tokenizer(src) {
    const raw = /^!?\[\[[^[\]\n]+\]\]/.exec(src)?.[0];
    const link = raw === undefined ? undefined : readWikilink(raw);
    if (raw === undefined || !link) {
      return undefined;
    }
    // A picture's embed is taken whole, so its `[[…]]` is not read as a link.
    const picture = link.embed && isEmbedImagePath(link.target);
    return {
      picture,
      raw,
      text: picture ? raw : wikilinkWords(link),
      type: "wikilink",
    };
  },
};

/** `==words==`, between runs of exactly two `=` with no space inside them, so `a == b` stays text. */
const highlight: TokenizerAndRendererExtension = {
  level: "inline",
  name: "highlight",
  renderer(token) {
    return `<mark>${this.parser.parseInline(token.tokens ?? [])}</mark>`;
  },
  start: (src) => /==/.exec(src)?.index,
  tokenizer(src) {
    const match = /^==(?=[^\s=])([^=\n]*[^\s=])==(?!=)/.exec(src);
    if (!match) {
      return undefined;
    }
    const [raw, text = ""] = match;
    return {
      raw,
      text,
      tokens: this.lexer.inlineTokens(text),
      type: "highlight",
    };
  },
};

/** A `~` alone, which GFM would read as the start of a strikethrough: as text. */
const singleTilde: TokenizerAndRendererExtension = {
  level: "inline",
  name: "singleTilde",
  renderer: () => "~",
  start: (src) => /~/.exec(src)?.index,
  tokenizer: (src) =>
    /^~(?!~)/.test(src) ? { raw: "~", type: "singleTilde" } : undefined,
};

const markdown = new Marked({
  extensions: [wikilink, highlight, singleTilde],
  gfm: true,
});

/** The HTML a Markdown file's body is drawn as in its thumbnail. */
export function markdownSheetHtml(body: string): Promise<string> {
  return markdown.parse(body, { async: true });
}
