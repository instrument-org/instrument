import {
  embedSrc,
  type ImageEmbed,
  readImageEmbed,
} from "@/shared/obsidian-embeds";
import {
  type Code,
  type Construct,
  type Effects,
  type Extension,
  type State,
} from "micromark-util-types";
import { type Data, type Processor } from "unified";

/**
 * Reads Obsidian's image embed, `![[name.png|300]]` (`shared/obsidian-embeds.ts`),
 * as a Markdown image: its `url` the picture's path, its `alt` the embed's alt
 * text, and its size as `width` (which the editor's image node reads) and as
 * the `<img>`'s `width` and `height` (which a rendered page draws). `embed`
 * keeps the embed as the file has it, so the editor writes it back that way.
 *
 * It is a syntax extension rather than a pass over the parsed text, so an
 * embed in code, one escaped as `!\[\[`, and a target that is not a picture
 * read exactly as they did before: as what they are, or as text.
 */
export function remarkObsidianEmbeds(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(syntax);
  (data.fromMarkdownExtensions ??= []).push(fromMarkdown);
}

declare module "micromark-util-types" {
  interface TokenTypeMap {
    obsidianImageEmbed: "obsidianImageEmbed";
  }
}

const EXCLAMATION = 33;
const OPEN = 91;
const CLOSE = 93;

const embedConstruct: Construct = {
  // Ahead of the `![` that opens a Markdown image, which would read
  // `![[name.png]]` as text around a bracket.
  add: "before",
  name: "obsidianImageEmbed",
  tokenize(effects: Effects, ok: State, nok: State): State {
    let inner = "";
    const inside = (code: Code): State | undefined => {
      // A line ending, the end, a tab or a bracket ends it as not an embed.
      if (code === null || code < 0 || code === OPEN) {
        return nok(code);
      }
      effects.consume(code);
      if (code === CLOSE) {
        return closing;
      }
      inner += String.fromCharCode(code);
      return inside;
    };
    const closing = (code: Code): State | undefined => {
      if (code !== CLOSE || !readImageEmbed(`![[${inner}]]`)) {
        return nok(code);
      }
      effects.consume(code);
      effects.exit("obsidianImageEmbed");
      return ok;
    };
    const bracket =
      (next: State) =>
      (code: Code): State | undefined => {
        if (code !== OPEN) {
          return nok(code);
        }
        effects.consume(code);
        return next;
      };
    return (code) => {
      if (code !== EXCLAMATION) {
        return nok(code);
      }
      effects.enter("obsidianImageEmbed");
      effects.consume(code);
      return bracket(bracket(inside));
    };
  },
};

const syntax: Extension = { text: { [EXCLAMATION]: embedConstruct } };

type FromMarkdownExtension = Exclude<
  NonNullable<Data["fromMarkdownExtensions"]>[number],
  unknown[]
>;

const fromMarkdown: FromMarkdownExtension = {
  enter: {
    obsidianImageEmbed(token) {
      const raw = this.sliceSerialize(token);
      const embed = readImageEmbed(raw);
      this.enter(
        embed ? imageOf(raw, embed) : { type: "text", value: raw },
        token,
      );
    },
  },
  exit: {
    obsidianImageEmbed(token) {
      this.exit(token);
    },
  },
};

function imageOf(raw: string, embed: ImageEmbed) {
  const size = {
    ...(embed.width === null ? {} : { width: String(embed.width) }),
    ...(embed.height === null ? {} : { height: String(embed.height) }),
  };
  return Object.assign(
    {
      alt: embed.alt ?? "",
      title: null,
      type: "image" as const,
      url: embedSrc(embed),
    },
    { data: { hProperties: size }, embed: raw, width: embed.width },
  );
}
