import { isEmbedImagePath } from "@/shared/obsidian-embeds";
import {
  type Code,
  type Construct,
  type Effects,
  type Extension,
  type State,
} from "micromark-util-types";
import { type Wikilink } from "mdast";
import { type Data, type Processor } from "unified";

/**
 * Reads Obsidian's links between notes, `[[Note]]`, `[[Note|words]]`,
 * `[[Note#Heading]]`, `[[#Heading]]` and the embed `![[Note]]`, as Markdown
 * links: the note's file from the linking file's folder as `url` (`.md`
 * added where the name has no extension), the words as its text. `wikilink`
 * keeps the link as the file has it, so the editor writes it back that way.
 *
 * A link whose name has no extension, or one Obsidian reads as a note, names
 * a note; where the note is in the vault is for the opener to find
 * (`files.findInVault`), as Obsidian finds it: by name, anywhere in the vault.
 *
 * It is a syntax extension, as `remark-obsidian-embeds.ts` is, so a wikilink
 * in code or escaped as `\[[` reads as it did before. An image embed is that
 * extension's; this one reads every other `![[…]]`.
 */
export function remarkWikilinks(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
  (data.toMarkdownExtensions ??= []).push(toMarkdown);
}

declare module "micromark-util-types" {
  interface TokenTypeMap {
    wikilink: "wikilink";
  }
}

declare module "mdast" {
  interface Link {
    /** The wikilink the link was read from, as the file has it. */
    wikilink?: string;
  }
  /** A link the editor writes back as a wikilink (`wikilinkText`). */
  interface Wikilink extends Parent {
    children: PhrasingContent[];
    type: "wikilink";
    /** The wikilink the link was read from, as the file has it. */
    wikilink: string;
  }
  interface PhrasingContentMap {
    wikilink: Wikilink;
  }
  interface RootContentMap {
    wikilink: Wikilink;
  }
}

/** A wikilink's parts, as `[[target#heading|alias]]` has them. */
interface WikilinkParts {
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
function wikilinkWords({ alias, heading, target }: WikilinkParts): string {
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

/**
 * The wikilink a link read from `raw` is written back as, now that its words
 * are `words`: as the file had it while its words are the ones it showed,
 * and with `words` as its alias once they are changed.
 */
function wikilinkText(raw: string, words: string): string {
  const link = readWikilink(raw);
  if (!link || words === wikilinkWords(link)) {
    return raw;
  }
  const alias = words === link.target && !link.heading ? "" : `|${words}`;
  return `${link.embed ? "!" : ""}[[${link.link}${alias}]]`;
}

const EXCLAMATION = 33;
const OPEN = 91;
const CLOSE = 93;

const wikilinkConstruct: Construct = {
  // Ahead of the `[` that opens a Markdown link, which would read
  // `[[Note]]` as text around a bracket.
  add: "before",
  name: "wikilink",
  tokenize(effects: Effects, ok: State, nok: State): State {
    let raw = "";
    const inside = (code: Code): State | undefined => {
      // A line ending, the end or a bracket ends it as not a wikilink.
      if (code === null || code < 0 || code === OPEN) {
        return nok(code);
      }
      effects.consume(code);
      raw += String.fromCharCode(code);
      if (code === CLOSE) {
        return closing;
      }
      return inside;
    };
    const closing = (code: Code): State | undefined => {
      if (code !== CLOSE) {
        return nok(code);
      }
      raw += "]";
      const link = readWikilink(raw);
      // An image embed is a picture, read by the embeds' own extension.
      if (!link || (link.embed && isEmbedImagePath(link.target))) {
        return nok(code);
      }
      effects.consume(code);
      effects.exit("wikilink");
      return ok;
    };
    const bracket =
      (next: State) =>
      (code: Code): State | undefined => {
        if (code !== OPEN) {
          return nok(code);
        }
        effects.consume(code);
        raw += "[";
        return next;
      };
    return (code) => {
      effects.enter("wikilink");
      if (code === EXCLAMATION) {
        effects.consume(code);
        raw = "!";
        return bracket(bracket(inside));
      }
      return bracket(bracket(inside))(code);
    };
  },
};

const syntax: Extension = {
  text: { [EXCLAMATION]: wikilinkConstruct, [OPEN]: wikilinkConstruct },
};

type FromMarkdownExtension = Exclude<
  NonNullable<Data["fromMarkdownExtensions"]>[number],
  unknown[]
>;

const fromMarkdown: FromMarkdownExtension = {
  enter: {
    wikilink(token) {
      const raw = this.sliceSerialize(token);
      const link = readWikilink(raw);
      if (!link) {
        this.enter({ type: "text", value: raw }, token);
        return;
      }
      this.enter(
        {
          children: [{ type: "text", value: wikilinkWords(link) }],
          title: null,
          type: "link",
          url: wikilinkHref(link),
          wikilink: raw,
        },
        token,
      );
    },
  },
  exit: {
    wikilink(token) {
      this.exit(token);
    },
  },
};

type ToMarkdownExtension = Exclude<
  NonNullable<Data["toMarkdownExtensions"]>[number],
  unknown[]
>;

/** The text under a node, formatting aside. */
function plainText(node: { children?: unknown[]; value?: unknown }): string {
  if (typeof node.value === "string") {
    return node.value;
  }
  return (node.children ?? [])
    .map((child) =>
      typeof child === "object" && child !== null ? plainText(child) : "",
    )
    .join("");
}

const toMarkdown: ToMarkdownExtension = {
  handlers: {
    wikilink(node: Wikilink) {
      return wikilinkText(node.wikilink, plainText(node));
    },
  },
};
