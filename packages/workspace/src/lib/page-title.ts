/**
 * The name a page gives itself, read from its HTML the way a browser's tab
 * reads it: its `<title>`, then the title it gives link previews
 * (`og:title`, then `twitter:title`), then its first `<h1>`. Undefined when
 * it names itself none of those.
 *
 * Only the document's own title counts: one inside an SVG names the picture,
 * and scripts, styles, templates and comments are not the page's words.
 */
export function pageTitle(html: string): string | undefined {
  const page = withoutNonPageWords(html);
  return (
    plainText(firstElementText(page, "title")) ??
    plainText(metaContent(page, "og:title")) ??
    plainText(metaContent(page, "twitter:title")) ??
    plainText(firstElementText(page, "h1"))
  );
}

/** How long a title is kept, which covers any a reader would take in. */
const MAX_TITLE_LENGTH = 300;

// Each scan below reads the page once. A pattern like `<svg\b[\s\S]*?<\/svg>`
// rescans to the end from every `<svg` that never closes, which on a large
// broken page takes minutes; an element that finds no close after it means
// none of the same name after it will either, so the scans stop looking.

/** The page without comments, scripts, styles, templates, SVGs and noscripts. */
function withoutNonPageWords(html: string): string {
  const opening = /<!--|<(script|style|template|svg|noscript)\b/gi;
  const unclosed = new Set<string>();
  let kept = "";
  let from = 0;
  for (let open = opening.exec(html); open; open = opening.exec(html)) {
    const name = open[1]?.toLowerCase() ?? "!--";
    if (unclosed.has(name)) continue;
    const closing =
      name === "!--" ? /-->/g : new RegExp(`</${name}\\s*>`, "gi");
    closing.lastIndex = open.index + open[0].length;
    const close = closing.exec(html);
    if (!close) {
      unclosed.add(name);
      continue;
    }
    kept += html.slice(from, open.index);
    from = close.index + close[0].length;
    opening.lastIndex = from;
  }
  return kept + html.slice(from);
}

/** What the first `<name>` element holds, as written; undefined when it never closes. */
function firstElementText(html: string, name: string): string | undefined {
  const open = new RegExp(`<${name}\\b`, "i").exec(html);
  if (!open) return undefined;
  const start = html.indexOf(">", open.index + open[0].length);
  if (start === -1) return undefined;
  const closing = new RegExp(`</${name}\\s*>`, "gi");
  closing.lastIndex = start + 1;
  const close = closing.exec(html);
  return close ? html.slice(start + 1, close.index) : undefined;
}

/** Each `<meta …>` tag in the page, whole. */
function* metaTags(html: string): Generator<string> {
  const opening = /<meta\b/gi;
  for (let open = opening.exec(html); open; open = opening.exec(html)) {
    const end = html.indexOf(">", open.index + open[0].length);
    if (end === -1) return;
    yield html.slice(open.index, end + 1);
    opening.lastIndex = end + 1;
  }
}

/** The page's text with each tag taken out; a `<` with no `>` after it stays. */
function withoutTags(text: string): string {
  let kept = "";
  let from = 0;
  for (
    let open = text.indexOf("<");
    open !== -1;
    open = text.indexOf("<", from)
  ) {
    const end = text.indexOf(">", open + 1);
    if (end === -1) break;
    kept += text.slice(from, open);
    from = end + 1;
  }
  return kept + text.slice(from);
}

/** The `content` of the `<meta>` whose `property` or `name` is `key`. */
function metaContent(html: string, key: string): string | undefined {
  for (const tag of metaTags(html)) {
    const attributes = new Map(
      Array.from(
        tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g),
        (match) => [
          match[1]?.toLowerCase() ?? "",
          match[2] ?? match[3] ?? match[4] ?? "",
        ],
      ),
    );
    const named = attributes.get("property") ?? attributes.get("name");
    if (named?.toLowerCase() === key) {
      return attributes.get("content");
    }
  }
  return undefined;
}

/** Text with its tags taken out, its entities read, and its spaces collapsed; undefined when nothing is left. */
export function plainText(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const words = decodeEntities(withoutTags(text))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
  return words === "" ? undefined : words;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "…",
  ldquo: "“",
  lsquo: "‘",
  lt: "<",
  mdash: "—",
  middot: "·",
  nbsp: " ",
  ndash: "–",
  quot: '"',
  rdquo: "”",
  rsquo: "’",
};

function decodeEntities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code =
        name[1]?.toLowerCase() === "x"
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10_ff_ff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}
