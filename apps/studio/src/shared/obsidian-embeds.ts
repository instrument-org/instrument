// Obsidian's image embed, `![[name.png]]`, as Obsidian writes it: a file name
// or a path in the vault, then optionally `#` and a heading or block (which an
// image ignores), then optionally `|` and the picture's alt text, its width
// (`|300`) or width and height (`|300x200`), or both (`|alt|300`). In a table
// cell the `|` is written `\|`. Only a target with a picture's extension is an
// image embed; `![[Some Note]]` embeds a note, which Instrument shows as a
// link to it (`wikilinks.ts`).

/** The extensions Obsidian shows as a picture. */
const EMBED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "avif",
  "bmp",
  "gif",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
]);

/** One image embed, read from what the file has. */
export interface ImageEmbed {
  /** The alt text after the `|`, or null when there is none. */
  alt: null | string;
  /** Everything before the first `|`: the target and any `#` part, as written. */
  head: string;
  height: null | number;
  /** The path or name of the picture: the target with the `#` part and the spaces around it gone. */
  path: string;
  /** How the file separates the parts: `|`, or `\|` inside a table. */
  separator: "\\|" | "|";
  width: null | number;
}

const SIZE = /^\s*(\d+)(?:x(\d+))?\s*$/;

/** Whether a path names a picture, by its extension. */
export function isEmbedImagePath(path: string): boolean {
  const extension = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase();
  return extension !== undefined && EMBED_IMAGE_EXTENSIONS.has(extension);
}

/**
 * The image embed `raw` is (`![[…]]`, the whole of it), or none when it is
 * not one: a note, a heading of this file, or anything with a line break or
 * a bracket inside.
 */
export function readImageEmbed(raw: string): ImageEmbed | undefined {
  const inner = /^!\[\[([^[\]\n\r]+)\]\]$/.exec(raw)?.[1];
  if (inner === undefined) {
    return undefined;
  }
  const bar = inner.indexOf("|");
  const escaped = bar > 0 && inner[bar - 1] === "\\";
  const separator = escaped ? "\\|" : "|";
  const head = bar < 0 ? inner : inner.slice(0, escaped ? bar - 1 : bar);
  const path = (head.split("#")[0] ?? "").trim();
  if (!path || !isEmbedImagePath(path)) {
    return undefined;
  }
  const alias = bar < 0 ? null : inner.slice(bar + 1);
  const parts = alias === null ? [] : alias.split(separator);
  const size = SIZE.exec(parts.at(-1) ?? "");
  const alt = size ? parts.slice(0, -1).join(separator) : alias;
  return {
    alt: alt || null,
    head,
    height: size?.[2] === undefined ? null : Number(size[2]),
    path,
    separator,
    width: size?.[1] === undefined ? null : Number(size[1]),
  };
}

/**
 * The address an embed's picture is linked by in a Markdown image, its path
 * escaped a segment at a time so a space in a name reads as the name.
 */
export function embedSrc(embed: ImageEmbed): string {
  return embed.path.split("/").map(encodeURIComponent).join("/");
}

/**
 * The embed `raw` as the file should have it for a picture shown with
 * `picture`: `raw` itself while nothing about it changed, the same embed with
 * the new width when only that did (a height goes with the old width), and
 * none when it no longer says the same picture or alt text, which a Markdown
 * image then says instead.
 */
export function imageEmbedText(
  raw: string,
  picture: { alt: string; src: string; title: string; width: null | number },
): string | undefined {
  const embed = readImageEmbed(raw);
  if (
    !embed ||
    picture.title !== "" ||
    picture.src !== embedSrc(embed) ||
    picture.alt !== (embed.alt ?? "")
  ) {
    return undefined;
  }
  if (picture.width === embed.width) {
    return raw;
  }
  const alias = [
    ...(embed.alt === null ? [] : [embed.alt]),
    ...(picture.width === null ? [] : [String(picture.width)]),
  ];
  return `![[${[embed.head, ...alias].join(embed.separator)}]]`;
}
