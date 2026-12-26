import { type FileHandle } from "node:fs/promises";

import { truncateWithoutSplitting } from "./sanitize-model-text";

/** Bytes a text file is read in, past what the file tools read whole. */
const CHUNK_BYTES = 1024 * 1024;

/** A file's bytes, read a range at a time. */
export interface TextSource {
  /** How many bytes there are to read. */
  size: number;
  /**
   * Up to `length` bytes from `position`, fewer only where the bytes end.
   * What comes back may be overwritten by the next read.
   */
  read: (position: number, length: number) => Promise<Uint8Array>;
}

/** Bytes already in memory, as a {@link TextSource}. */
export function bytesSource(bytes: Uint8Array): TextSource {
  return {
    read: async (position, length) =>
      bytes.subarray(position, position + length),
    size: bytes.byteLength,
  };
}

/**
 * An open file, as a {@link TextSource} of the bytes it has now, through one
 * buffer reused for every read.
 */
export async function fileSource(handle: FileHandle): Promise<TextSource> {
  const { size } = await handle.stat();
  const buffer = Buffer.alloc(Math.min(size, CHUNK_BYTES));
  return {
    read: async (position, length) => {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(length, buffer.byteLength),
        position,
      );
      return buffer.subarray(0, bytesRead);
    },
    size,
  };
}

export interface TextPage {
  /** The lines shown, whole but for the ones in `cutLines`. */
  lines: string[];
  /** Each line too long for a page, by its number, with its whole length. */
  cutLines: { bytes: number; line: number }[];
  /** The line the page starts on, 1-based: the last line when `offset` is past it. */
  offset: number;
  /** Lines in the file, a final newline counting as the start of an empty one. */
  totalLines: number;
  hasMoreLines: boolean;
  /** Whether `maxBytes` ended the page before `limit` did. */
  truncatedByBytes: boolean;
}

/**
 * The lines of a text file from `offset`, at most `limit` of them and at
 * most `maxBytes` once joined by newlines, read a chunk at a time so a large
 * file is never held whole. A line is shown whole, on the next page when this
 * one has no room left for it. Only a line longer than a page of its own is
 * cut, to its first `cutLineLength` characters, and the page goes on after it.
 * A `\r\n` ends a line as `\n` does. Bytes are decoded only for the lines
 * shown, and of a line too long for a page only a page of its start.
 */
export async function readTextPage(
  source: TextSource,
  {
    chunkBytes = CHUNK_BYTES,
    limit,
    maxBytes,
    cutLineLength,
    offset,
    signal,
  }: {
    chunkBytes?: number;
    limit: number;
    maxBytes: number;
    cutLineLength: number;
    /** 1-based. */
    offset: number;
    signal?: AbortSignal;
  },
): Promise<TextPage> {
  // Enough bytes of a line to tell whether it fits a page, its `\r` included,
  // and to hold its first `cutLineLength` characters whole however they are
  // encoded, with room for a partial one at the end.
  const prefixBytes = Math.max(maxBytes + 2, 4 * cutLineLength + 16);

  // An object, since the closures below change it.
  const page = {
    bytes: 0,
    cutLines: [] as TextPage["cutLines"],
    lines: [] as string[],
    truncatedByBytes: false,
  };

  /** The line being read, 1-based. */
  let line = 1;
  /** Where in the file the line being read starts. */
  let lineStart = 0;
  /** How many of its bytes have been read. */
  let lineBytes = 0;
  /** The start of it kept for showing, while it is a line to show. */
  let kept: Buffer[] | undefined;
  let keptBytes = 0;

  const wanted = () =>
    line >= offset && page.lines.length < limit && !page.truncatedByBytes;

  const keep = (bytes: Uint8Array) => {
    if (kept === undefined || keptBytes >= prefixBytes) {
      return;
    }
    const part = bytes.subarray(0, prefixBytes - keptBytes);
    // A copy, since the source may reuse what it read into.
    kept.push(Buffer.from(part));
    keptBytes += part.byteLength;
  };

  const show = ({ cut, text }: { cut: boolean; text: string }) => {
    const cost =
      Buffer.byteLength(text, "utf8") + (page.lines.length > 0 ? 1 : 0);
    if (page.bytes + cost > maxBytes) {
      page.truncatedByBytes = true;
      return;
    }
    page.lines.push(text);
    page.bytes += cost;
    if (cut) {
      page.cutLines.push({ bytes: lineBytes, line });
    }
  };

  /**
   * A line's bytes as shown, `\r` dropped from the end of a whole line
   * `\r\n` ended, and whether it had to be cut. Measured as text, since a
   * byte that is not UTF-8 takes three once decoded.
   */
  const shown = (bytes: Buffer, endsInCrlf: boolean) => {
    let text = bytes.toString("utf8");
    if (endsInCrlf && text.endsWith("\r")) {
      text = text.slice(0, -1);
    }
    return Buffer.byteLength(text, "utf8") > maxBytes
      ? { cut: true, text: truncateWithoutSplitting(text, cutLineLength) }
      : { cut: false, text };
  };

  const endLine = (terminated: boolean) => {
    if (kept !== undefined) {
      show(shown(Buffer.concat(kept), terminated && keptBytes === lineBytes));
    }
    if (!terminated) {
      return;
    }
    line++;
    lineStart += lineBytes + 1;
    lineBytes = 0;
    kept = wanted() ? [] : undefined;
    keptBytes = 0;
  };

  kept = wanted() ? [] : undefined;
  let position = 0;
  while (position < source.size) {
    signal?.throwIfAborted();
    const chunk = await source.read(
      position,
      Math.min(chunkBytes, source.size - position),
    );
    if (chunk.byteLength === 0) {
      break;
    }
    let at = 0;
    while (at < chunk.byteLength) {
      const newline = chunk.indexOf(10, at);
      const end = newline === -1 ? chunk.byteLength : newline;
      keep(chunk.subarray(at, end));
      lineBytes += end - at;
      if (newline === -1) {
        break;
      }
      endLine(true);
      at = newline + 1;
    }
    position += chunk.byteLength;
  }
  // What follows the last newline is a line too, empty when the file ends
  // in one.
  endLine(false);
  const totalLines = line;

  // Past the end the page is the last line, which was not known to be the
  // last until the end was reached.
  if (offset > totalLines) {
    const bytes = await source.read(
      lineStart,
      Math.min(prefixBytes, source.size - lineStart),
    );
    show(shown(Buffer.from(bytes), false));
  }

  const start = Math.min(offset, totalLines);
  return {
    cutLines: page.cutLines,
    hasMoreLines: page.truncatedByBytes || totalLines - start + 1 > limit,
    lines: page.lines,
    offset: start,
    totalLines,
    truncatedByBytes: page.truncatedByBytes,
  };
}
