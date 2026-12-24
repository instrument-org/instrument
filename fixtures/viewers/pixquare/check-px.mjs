// Reads a Pixquare .px file record by record, by the notes in SKILL.md and
// apart from the viewer's own reader, and says whether it holds together:
// every record inside its parent, every list's count met, every cel's pixels
// starting `78 9c`, inflating as raw deflate to a whole canvas, and every
// frame naming a content the file has. Given a second file, it also says
// which records changed between them, by kind and id, and how many pixels
// of each changed cel differ; every other record has to be the same bytes.
//
//   node fixtures/viewers/pixquare/check-px.mjs <file.px> [<changed.px>]
//
// Exits 1 on anything that does not hold.

import fs from "node:fs";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";

class Bytes {
  constructor(buffer, start, end) {
    this.buffer = buffer;
    this.at = start;
    this.end = end;
  }
  need(n, what) {
    if (this.at + n > this.end) {
      throw new Error(`${what} runs past its end at byte ${this.at}`);
    }
  }
  u8() {
    this.need(1, "a u8");
    return this.buffer.readUInt8(this.at++);
  }
  u32() {
    this.need(4, "a u32");
    const value = this.buffer.readUInt32LE(this.at);
    this.at += 4;
    return value;
  }
  u64() {
    this.need(8, "a u64");
    const value = Number(this.buffer.readBigUInt64LE(this.at));
    this.at += 8;
    return value;
  }
  text(n) {
    this.need(n, "a string");
    const value = this.buffer.toString("utf8", this.at, this.at + n);
    this.at += n;
    return value;
  }
  slice(n) {
    this.need(n, "a run of bytes");
    const value = this.buffer.subarray(this.at, this.at + n);
    this.at += n;
    return value;
  }
  /** A record: header (its first field the content's size), then content. */
  record(kind, headerLength, wide = false) {
    const start = this.at;
    this.need(headerLength, `a ${kind} header`);
    const size = wide
      ? Number(this.buffer.readBigUInt64LE(start))
      : this.buffer.readUInt32LE(start);
    const end = start + headerLength + size;
    if (end > this.end) {
      throw new Error(`a ${kind} record at ${start} runs past its parent`);
    }
    this.at = end;
    return {
      bytes: this.buffer.subarray(start, end),
      content: new Bytes(this.buffer, start + headerLength, end),
      header: new Bytes(this.buffer, start, start + headerLength),
      start,
    };
  }
  list(read) {
    const count = this.u64();
    return Array.from({ length: count }, (_, index) => read(index));
  }
}

export function readPx(buffer) {
  const records = [];
  const keep = (kind, id, record) => {
    records.push({ bytes: record.bytes, id, kind });
  };
  const head = new Bytes(buffer, 0, 64);
  const size = head.u64();
  const idLength = head.u8();
  if (64 + size !== buffer.length) {
    throw new Error(
      `the header says ${64 + size} bytes, the file has ${buffer.length}`,
    );
  }
  const r = new Bytes(buffer, 64, buffer.length);
  const art = { id: r.text(idLength), width: r.u32(), height: r.u32() };
  r.list((i) => {
    const record = r.record("entry", 16);
    record.header.u32();
    record.header.u8();
    const id = record.content.text(record.content.u8());
    keep("entry", `${i}:${id}`, record);
  });
  r.list((i) => keep("group", String(i), r.record("group", 32)));
  const frames = [];
  r.list(() => {
    const record = r.record("layer", 32);
    record.header.u32();
    const idLen = record.header.u8();
    const nameLen = record.header.u8();
    const id = record.content.text(idLen);
    record.content.text(nameLen);
    record.content.list(() => {
      const frame = record.content.record("frame", 32);
      frame.header.u32();
      const frameIdLen = frame.header.u8();
      const contentLen = frame.header.u8();
      const frameId = frame.content.text(frameIdLen);
      frame.content.u32();
      frame.content.u8();
      frames.push({
        content: frame.content.text(contentLen),
        frameId,
        layer: id,
      });
    });
    keep("layer", id, record);
  });
  const pixels = new Map();
  r.list(() => {
    const record = r.record("frame content", 32, true);
    record.header.u64();
    const idLen = record.header.u8();
    const rawLength = record.header.u32();
    const compressedLength = record.header.u32();
    const id = record.content.text(idLen);
    const compressed = record.content.slice(compressedLength);
    if (compressed[0] !== 0x78 || compressed[1] !== 0x9c) {
      throw new Error(`${id}'s pixels do not start 78 9c`);
    }
    const raw = zlib.inflateRawSync(compressed.subarray(2));
    if (raw.length !== rawLength) {
      throw new Error(
        `${id} inflates to ${raw.length} bytes, its header says ${rawLength}`,
      );
    }
    pixels.set(id, raw);
    keep("content", id, record);
  });
  const palette = r.list(() => r.slice(4));
  r.list((i) => keep("reference", String(i), r.record("reference", 32)));
  r.list(() => r.slice(r.u64()));
  r.list((i) => keep("symmetry", String(i), r.record("symmetry", 16)));
  r.list((i) => keep("tag", String(i), r.record("tag", 16)));
  r.list((i) => keep("tileset", String(i), r.record("tileset", 32)));
  r.list((i) =>
    keep("tilemap layer", String(i), r.record("tilemap layer", 32)),
  );
  r.list((i) =>
    keep("tilemap content", String(i), r.record("tilemap content", 32, true)),
  );
  const indexed = r.at < r.end ? r.u8() === 1 : false;
  if (r.at !== r.end) {
    throw new Error(`${r.end - r.at} bytes left over after the last field`);
  }
  const canvas = art.width * art.height * (indexed ? 1 : 4);
  for (const [id, raw] of pixels) {
    if (raw.length !== canvas) {
      throw new Error(
        `${id} has ${raw.length} bytes, a whole canvas is ${canvas}`,
      );
    }
  }
  for (const frame of frames) {
    if (!pixels.has(frame.content)) {
      throw new Error(
        `${frame.layer}/${frame.frameId} names ${frame.content}, which the file lacks`,
      );
    }
  }
  return { art, frames, indexed, palette, pixels, records };
}

function differing(a, b, step) {
  let count = 0;
  for (let at = 0; at < a.length; at += step) {
    if (!a.subarray(at, at + step).equals(b.subarray(at, at + step))) count++;
  }
  return count;
}

/** What changed from `before` to `after`, record by record; throws where they don't line up. */
export function comparePx(before, after) {
  const a = readPx(before);
  const b = readPx(after);
  if (a.records.length !== b.records.length) {
    throw new Error(
      `${a.records.length} records before, ${b.records.length} after`,
    );
  }
  const lines = [];
  for (const [index, record] of a.records.entries()) {
    const other = b.records[index];
    const name = `${record.kind} ${record.id}`;
    if (other.kind !== record.kind || other.id !== record.id) {
      throw new Error(
        `record ${index} is ${name} before, ${other.kind} ${other.id} after`,
      );
    }
    if (record.bytes.equals(other.bytes)) {
      lines.push(`same     ${name}`);
      continue;
    }
    if (record.kind !== "content") {
      throw new Error(`${name} changed, and only cels' pixels may`);
    }
    const pixels = differing(
      a.pixels.get(record.id),
      b.pixels.get(record.id),
      a.indexed ? 1 : 4,
    );
    lines.push(`changed  ${name}: ${pixels} pixels differ`);
  }
  return lines;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [first, second] = process.argv.slice(2);
  if (!first) {
    throw new Error("Name a .px file, and a changed copy of it to compare");
  }
  try {
    const read = readPx(fs.readFileSync(first));
    console.log(
      `${first}: ${read.art.width}×${read.art.height}, ${read.records.length} records, ${read.pixels.size} cels, all read`,
    );
    if (second) {
      readPx(fs.readFileSync(second));
      console.log(`${second}: all read`);
      for (const line of comparePx(
        fs.readFileSync(first),
        fs.readFileSync(second),
      )) {
        console.log(line);
      }
    }
  } catch (error) {
    console.error(`Does not hold: ${error.message}`);
    process.exit(1);
  }
}
