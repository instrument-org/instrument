import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";

/**
 * A file a guide carries, as a new chat's message takes one: its name and
 * its bytes in base64.
 */
export interface GuideFile {
  content: string;
  filename: string;
}

/** How many files one guide may carry. */
const MAX_FILES = 20;

/** How large a guide's files may be together, unpacked. */
const MAX_BYTES = 8 * 1024 * 1024;

/** A script block naming a file: its attributes, then what it holds. */
const BLOCK =
  /<script\b([^>]*\bdata-guide-file\s*=[^>]*)>([\s\S]*?)<\/script>/gi;

/** A plain file name: no folders, and nothing a file manager hides. */
const NAME = /^[\w][\w .-]{0,99}$/;

function attribute(attributes: string, name: string): string | undefined {
  const found = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    "i",
  ).exec(attributes);
  return found?.[1] ?? found?.[2];
}

/**
 * The files a guide's HTML carries, each in a script block the page never
 * runs (`docs/architecture/guides.md`):
 *
 *     <script type="application/octet-stream" data-guide-file="tool.py"
 *             data-encoding="gzip-base64" data-sha256="…">H4sI…</script>
 *
 * `data-encoding` is `base64` (when absent too) or `gzip-base64`, and
 * `data-sha256`, when given, is the hash of the file as unpacked. Throws,
 * saying which file and why, for a block it cannot unpack, so a guide never
 * starts a chat with some of its files.
 */
export function guideFilesIn(html: string): GuideFile[] {
  const files: GuideFile[] = [];
  let total = 0;
  for (const [, attributes = "", body = ""] of html.matchAll(BLOCK)) {
    const filename = attribute(attributes, "data-guide-file") ?? "";
    if (!NAME.test(filename)) {
      throw new Error(`A guide's file needs a plain name, not “${filename}”`);
    }
    if (files.some((file) => file.filename === filename)) {
      throw new Error(`The guide has two files named “${filename}”`);
    }
    if (files.length === MAX_FILES) {
      throw new Error(`A guide carries at most ${MAX_FILES.toString()} files`);
    }
    const encoding = attribute(attributes, "data-encoding") ?? "base64";
    if (encoding !== "base64" && encoding !== "gzip-base64") {
      throw new Error(`“${filename}” has an encoding that is not known`);
    }
    const packed = Buffer.from(body.replaceAll(/\s+/g, ""), "base64");
    let bytes: Buffer;
    try {
      bytes =
        encoding === "gzip-base64"
          ? gunzipSync(packed, { maxOutputLength: MAX_BYTES - total })
          : packed;
    } catch {
      throw new Error(`“${filename}” could not be unpacked`);
    }
    total += bytes.length;
    if (total > MAX_BYTES) {
      throw new Error("The guide's files are too large together");
    }
    const sha256 = attribute(attributes, "data-sha256");
    if (
      sha256 !== undefined &&
      createHash("sha256").update(bytes).digest("hex") !== sha256.toLowerCase()
    ) {
      throw new Error(`“${filename}” is not the file the guide says it is`);
    }
    files.push({ content: bytes.toString("base64"), filename });
  }
  return files;
}
