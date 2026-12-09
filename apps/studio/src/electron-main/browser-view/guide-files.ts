import { type GuideStagedFile } from "@/shared/guides";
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

/** A plain file name: no folders, and nothing a file manager hides. */
const NAME = /^[\w][\w .-]{0,99}$/;

/** Base64 as a block holds it once its whitespace is out: whole groups of four, padded at the end. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The script blocks naming a file, each as its attributes and what it
 * holds, in one pass over the page: a block with no end stops the scan,
 * since nothing after it is outside a script.
 */
function* fileBlocks(
  html: string,
): Generator<{ attributes: string; body: string }> {
  const open = /<script\b/gi;
  const close = /<\/script>/gi;
  for (let found = open.exec(html); found; found = open.exec(html)) {
    const tagEnd = html.indexOf(">", found.index);
    if (tagEnd === -1) {
      return;
    }
    close.lastIndex = tagEnd + 1;
    const end = close.exec(html);
    if (!end) {
      return;
    }
    const attributes = html.slice(found.index + "<script".length, tagEnd);
    if (/\bdata-guide-file\s*=/i.test(attributes)) {
      yield { attributes, body: html.slice(tagEnd + 1, end.index) };
    }
    open.lastIndex = close.lastIndex;
  }
}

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
  for (const { attributes, body } of fileBlocks(html)) {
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
    // Node decodes what is not base64 to whatever bytes it can, an empty
    // file at worst, so the text is checked first.
    const text = body.replaceAll(/\s+/g, "");
    if (!BASE64.test(text) || text.length % 4 !== 0) {
      throw new Error(`“${filename}” is not base64`);
    }
    const packed = Buffer.from(text, "base64");
    let bytes: Buffer;
    try {
      bytes =
        encoding === "gzip-base64"
          ? // Node refuses a limit of 0, which an empty file after files
            // filling the whole allowance would ask for.
            gunzipSync(packed, {
              maxOutputLength: Math.max(1, MAX_BYTES - total),
            })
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

/**
 * Gives a draft a guide's files through `stage`, which writes one into the
 * draft's folder and answers the name it took there, numbered where the
 * folder has a file of that name. `given` starts as the files an earlier
 * request of the guide gave the same draft that are still in its folder; a
 * file with the same bytes as one of those is not written again. Each file
 * written is added to `given` as it is, so a `stage` that throws partway
 * leaves `given` naming every file in the folder for the request.
 */
export async function giveGuideFiles(
  files: readonly GuideFile[],
  given: GuideStagedFile[],
  stage: (file: GuideFile) => Promise<string>,
): Promise<void> {
  for (const file of files) {
    const sha256 = createHash("sha256")
      .update(Buffer.from(file.content, "base64"))
      .digest("hex");
    if (given.some((each) => each.sha256 === sha256)) {
      continue;
    }
    const name = await stage(file);
    // Written again over a file the guide gave before, under its name.
    const before = given.findIndex((each) => each.name === name);
    if (before !== -1) {
      given.splice(before, 1);
    }
    given.push({ name, sha256 });
  }
}
