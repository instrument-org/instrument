// Obsidian's link between notes, `[[Note]]`, as Obsidian writes it: a note's
// name or path in the vault, then optionally `#` and a heading, then
// optionally `|` and the words it shows (`\|` inside a table); `![[Note]]`
// embeds the note. Read here for the file editor (`remark-wikilinks.ts`) and
// for a Markdown file's thumbnail (`rendered-pictures.ts`).

/** A wikilink's parts, as `[[target#heading|alias]]` has them. */
export interface WikilinkParts {
  alias: string | undefined;
  /** Whether it is an embed, `![[…]]`. */
  embed: boolean;
  heading: string | undefined;
  /** Everything before the alias, as the file has it: `target#heading`. */
  link: string;
  target: string;
}

/**
 * The parts of a wikilink, `[[…]]` or `![[…]]`, or none for text that is not
 * one. In a table, Obsidian has the alias's bar escaped, `[[a\|b]]`.
 */
export function readWikilink(raw: string): undefined | WikilinkParts {
  const match = /^(!?)\[\[([^[\]\n]+)\]\]$/.exec(raw);
  if (!match) {
    return undefined;
  }
  const [, bang = "", inner = ""] = match;
  const bar = /\\?\|/.exec(inner);
  const link = bar ? inner.slice(0, bar.index) : inner;
  const alias = bar ? inner.slice(bar.index + bar[0].length) : undefined;
  const hash = link.indexOf("#");
  const target = (hash === -1 ? link : link.slice(0, hash)).trim();
  const heading = hash === -1 ? undefined : link.slice(hash + 1).trim();
  if (!target && !heading) {
    return undefined;
  }
  return {
    alias: alias?.trim() || undefined,
    embed: bang === "!",
    heading: heading || undefined,
    link,
    target,
  };
}

/** The words a wikilink shows: its alias, or the note and heading it names as Obsidian shows them. */
export function wikilinkWords({
  alias,
  heading,
  target,
}: WikilinkParts): string {
  if (alias !== undefined) {
    return alias;
  }
  if (heading === undefined) {
    return target;
  }
  return target ? `${target} > ${heading}` : heading;
}

/** An extension at the end of a name: `.pdf`, `.canvas`, never `.12` in a date. */
const EXTENSION = /\.[a-z][a-z0-9]{0,7}$/i;

/**
 * The address a wikilink names from the linking file's folder: the note's
 * file, each name in its path encoded, and the heading after `#`.
 */
export function wikilinkHref({ heading, target }: WikilinkParts): string {
  const file = target && (EXTENSION.test(target) ? target : `${target}.md`);
  const path = file ? file.split("/").map(encodeURIComponent).join("/") : "";
  return heading === undefined
    ? path
    : `${path}#${encodeURIComponent(heading)}`;
}
