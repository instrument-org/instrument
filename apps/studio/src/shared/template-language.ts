import {
  defineLanguageFacet,
  Language,
  languageDataProp,
} from "@codemirror/language";
import {
  type Input,
  NodeType,
  Parser,
  parseMixed,
  type PartialParse,
  Tree,
} from "@lezer/common";
import { styleTags, tags as t } from "@lezer/highlight";

/** A stretch of a template that is not its HTML: a comment, a style, or code in the template's language. */
interface Region {
  from: number;
  kind: "code" | "comment" | "mark" | "style";
  to: number;
}

const HTML_COMMENT = /<!--[^]*?(?:-->|$)/y;
/** A script, which the HTML grammar reads whole. */
const SCRIPT = /<script\b[^>]*>[^]*?(?:<\/script\s*>|$)/iy;
/** A style, which it leaves plain when it is in SCSS. */
const STYLE = /(<style\b[^>]*>)([^]*?)(?:<\/style\s*>|$)/iy;
const FRONT_MATTER = /^(---[ \t]*\r?\n)([^]*?)(^---[ \t]*$|(?![^]))/m;

/** Where a `{` at `from` closes. Quotes are not read, since an apostrophe in an element's text is none. */
function closingBrace(text: string, from: number) {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    if (text[at] === "{") {
      depth++;
    } else if (text[at] === "}") {
      depth--;
      if (depth === 0) {
        return at;
      }
    }
  }
  return text.length;
}

/** Astro: the script between the `---` lines, then HTML with expressions in braces. */
export function astroRegions(text: string): Region[] {
  const regions: Region[] = [];
  let at = 0;
  const front = FRONT_MATTER.exec(text);
  if (front && text.slice(0, front.index).trim() === "") {
    const [, open = "", script = "", close = ""] = front;
    const from = front.index + open.length;
    const to = from + script.length;
    at = to + close.length;
    regions.push(
      { from: front.index, kind: "mark", to: from },
      { from, kind: "code", to },
      { from: to, kind: "mark", to: at },
    );
  }
  while (at < text.length) {
    const skipped = [HTML_COMMENT, SCRIPT].some((pattern) => {
      pattern.lastIndex = at;
      if (!pattern.test(text)) {
        return false;
      }
      at = pattern.lastIndex;
      return true;
    });
    if (skipped) {
      continue;
    }
    STYLE.lastIndex = at;
    const [style, open = "", rules = ""] = STYLE.exec(text) ?? [];
    if (style) {
      const from = at + open.length;
      regions.push({ from, kind: "style", to: from + rules.length });
      at += style.length;
      continue;
    }
    if (text[at] === "{") {
      const close = closingBrace(text, at);
      regions.push({ from: at + 1, kind: "code", to: close });
      at = close;
    }
    at++;
  }
  return regions;
}

/** ERB, EJS and EEx: HTML with code between `<%` and `%>`, a `#` after the `<%` making it a comment. */
export function percentTagRegions(text: string): Region[] {
  return [
    ...text.matchAll(/(<%(?:#|!--|[-=_|]{0,2}))([^]*?)([-_]?%>|$(?![^]))/g),
  ].flatMap(({ 0: all, 1: open = "", 2: code = "", index }): Region[] => {
    const to = index + all.length;
    if (open === "<%#" || open === "<%!--") {
      return [{ from: index, kind: "comment", to }];
    }
    const from = index + open.length;
    return [
      { from: index, kind: "mark", to: from },
      { from, kind: "code", to: from + code.length },
      { from: from + code.length, kind: "mark", to },
    ];
  });
}

/**
 * A template colored by a grammar for each of its parts: `html` for the page,
 * `style` and `code` for what `regionsOf` finds in it, each region read on its
 * own.
 */
export function templateLanguage({
  code,
  html,
  name,
  regionsOf,
  style,
}: {
  code: Parser;
  html: Parser;
  name: string;
  regionsOf: (text: string) => Region[];
  style: Parser;
}): Language {
  const data = defineLanguageFacet({
    commentTokens: { block: { close: "-->", open: "<!--" } },
  });
  const template = NodeType.define({
    id: 0,
    name: "Template",
    props: [[languageDataProp, data]],
    top: true,
  });
  const typeOf = {
    code: NodeType.define({ id: 1, name: "Code" }),
    comment: NodeType.define({
      id: 2,
      name: "Comment",
      props: [styleTags({ Comment: t.comment })],
    }),
    mark: NodeType.define({
      id: 3,
      name: "Mark",
      props: [styleTags({ Mark: t.operator })],
    }),
    style: NodeType.define({ id: 4, name: "Style" }),
  };

  class RegionParser extends Parser {
    createParse(input: Input): PartialParse {
      let stoppedAt: null | number = null;
      return {
        advance: () => {
          const length = stoppedAt ?? input.length;
          const regions = regionsOf(input.read(0, length)).filter(
            ({ from, to }) => to > from,
          );
          return new Tree(
            template,
            regions.map(
              ({ from, kind, to }) => new Tree(typeOf[kind], [], [], to - from),
            ),
            regions.map(({ from }) => from),
            length,
          );
        },
        parsedPos: 0,
        stopAt: (at) => {
          stoppedAt = at;
        },
        get stoppedAt() {
          return stoppedAt;
        },
      };
    }
  }

  const wrap = parseMixed((node) => {
    if (node.type === typeOf.code) {
      return { parser: code };
    }
    if (node.type === typeOf.style) {
      return { parser: style };
    }
    if (node.type !== template) {
      return null;
    }
    const overlay: { from: number; to: number }[] = [];
    let at = 0;
    for (
      let region = node.node.firstChild;
      region;
      region = region.nextSibling
    ) {
      if (region.from > at) {
        overlay.push({ from: at, to: region.from });
      }
      at = region.to;
    }
    if (at < node.to) {
      overlay.push({ from: at, to: node.to });
    }
    return overlay.length === 0 ? null : { overlay, parser: html };
  });
  class TemplateParser extends RegionParser {
    override createParse(
      input: Input,
      fragments: Parameters<typeof wrap>[2] = [],
      ranges: Parameters<typeof wrap>[3] = [{ from: 0, to: input.length }],
    ) {
      return wrap(super.createParse(input), input, fragments, ranges);
    }
  }
  return new Language(data, new TemplateParser(), [], name);
}
