import { Parser } from "htmlparser2";

/** Parts inside parts deeper than any mail program writes. */
const MAX_DEPTH = 20;

interface Part {
  body: string;
  headers: Map<string, string>;
}

/**
 * The words of a message from its raw source, as RFC 2045 and 2046 lay it
 * out: every text part that is shown and not attached, in order, and of the
 * same words written two ways (`multipart/alternative`) the plain ones.
 */
export function textOfSource(source: string): string {
  return textsIn(partOf(source.replaceAll(/\r\n?/g, "\n")), 0)
    .map((text) => text.trim())
    .filter(Boolean)
    .join("\n\n");
}

/** A message or a part: its headers up to the first empty line, and the rest. */
function partOf(text: string): Part {
  const end = text.startsWith("\n") ? 0 : text.indexOf("\n\n");
  const head = end === -1 ? text : text.slice(0, end);
  const headers = new Map<string, string>();
  // A line that starts with a space continues the header above it.
  for (const line of head.replaceAll(/\n[ \t]+/g, " ").split("\n")) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim().toLowerCase();
    if (colon > 0 && !headers.has(name)) {
      headers.set(name, line.slice(colon + 1).trim());
    }
  }
  return {
    body: end === -1 ? "" : text.slice(end).replace(/^\n{1,2}/, ""),
    headers,
  };
}

function textsIn({ body, headers }: Part, depth: number): string[] {
  const contentType = headers.get("content-type") ?? "text/plain";
  const type = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  if (type.startsWith("multipart/")) {
    const boundary = parameter(contentType, "boundary");
    if (boundary === undefined || depth >= MAX_DEPTH) {
      return [];
    }
    const parts = partsOf(body, boundary);
    if (type !== "multipart/alternative") {
      return parts.flatMap((part) => textsIn(part, depth + 1));
    }
    const versions = parts.map((part) => ({
      isPlain: part.headers.get("content-type")?.startsWith("text/plain"),
      texts: textsIn(part, depth + 1),
    }));
    const wordy = versions.filter(({ texts }) =>
      texts.some((text) => text.trim() !== ""),
    );
    return (wordy.find(({ isPlain }) => isPlain) ?? wordy[0])?.texts ?? [];
  }
  const disposition = headers.get("content-disposition") ?? "";
  if (
    (type !== "text/plain" && type !== "text/html") ||
    /^attachment\b/i.test(disposition) ||
    /\bfilename\*?/i.test(disposition)
  ) {
    return [];
  }
  const text = decoded(
    body,
    headers.get("content-transfer-encoding")?.toLowerCase(),
    parameter(contentType, "charset") ?? "utf-8",
  );
  return [type === "text/html" ? textOfHtml(text) : text];
}

/** The parts between a multipart body's boundary lines. */
function partsOf(body: string, boundary: string): Part[] {
  const parts: string[][] = [];
  for (const line of body.split("\n")) {
    const marker = line.trimEnd();
    if (marker === `--${boundary}--`) {
      break;
    }
    if (marker === `--${boundary}`) {
      parts.push([]);
    } else {
      parts.at(-1)?.push(line);
    }
  }
  return parts.map((lines) => partOf(lines.join("\n")));
}

/** One parameter of a header, `name=value` or `name="value"`. */
function parameter(header: string, name: string): string | undefined {
  const match = new RegExp(
    String.raw`;\s*${name}\s*=\s*(?:"([^"]*)"|([^;\s]+))`,
    "i",
  ).exec(header);
  return match?.[1] ?? match?.[2];
}

/** A part's text out of its transfer encoding. */
function decoded(
  body: string,
  encoding: string | undefined,
  charset: string,
): string {
  switch (encoding) {
    case "base64": {
      const letters = body.replaceAll(/[^A-Za-z0-9+/]/g, "");
      // The end of a long message is left off, which can cut inside a group.
      const whole = letters.length - (letters.length % 4 === 1 ? 1 : 0);
      return ofBytes(atob(letters.slice(0, whole)), charset);
    }
    case "quoted-printable": {
      return ofBytes(
        body
          .replaceAll(/=[ \t]*\n/g, "")
          .replaceAll(/=([0-9A-F]{2})/gi, (_, hex: string) =>
            String.fromCodePoint(Number.parseInt(hex, 16)),
          ),
        charset,
      );
    }
    // Mail gives a source a character for each byte, 8-bit words included.
    case undefined:
    default: {
      return /^[\0-\u00FF]*$/.test(body) ? ofBytes(body, charset) : body;
    }
  }
}

/** Text from its bytes, a character for each, as UTF-8 where the charset is not one known here. */
function ofBytes(binary: string, charset: string): string {
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

const HIDDEN = new Set(["head", "script", "style", "title"]);
const OWN_LINE = new Set([
  "blockquote",
  "br",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "li",
  "p",
  "table",
  "tr",
]);

/** The words of an HTML part, a line for each block. */
function textOfHtml(html: string): string {
  let text = "";
  let hidden = 0;
  const parser = new Parser({
    onclosetag: (name) => {
      if (HIDDEN.has(name)) {
        hidden -= 1;
      } else if (OWN_LINE.has(name)) {
        text += "\n";
      } else if (name === "td" || name === "th") {
        text += " ";
      }
    },
    onopentag: (name) => {
      if (HIDDEN.has(name)) {
        hidden += 1;
      }
    },
    ontext: (words) => {
      if (hidden === 0) {
        text += words.replaceAll(/\s+/g, " ");
      }
    },
  });
  parser.end(html);
  return text
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n");
}
