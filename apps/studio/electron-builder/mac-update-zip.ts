// Compresses `app.asar` in the Mac update zip one packed file at a time.
//
// An update downloads the blocks of the new zip that the last one does not
// have. electron-builder's zip holds the asar as one deflate stream, which
// differs from its first changed byte to its end, so any edit to the app
// fetches nearly all of it again. Here the compressor starts afresh at each
// packed file, still within one stream, so a file that did not change is the
// same bytes in every version's zip and every unzipper reads it as before.

import { type ArtifactCreated, Platform } from "electron-builder";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { constants, deflateRawSync, inflateRawSync } from "node:zlib";

// electron-builder doesn't export its block splitter, and an app compares a
// zip's blocks with those of zips it split. Untyped here, so stated.
const { buildBlockMap } = createRequire(
  createRequire(import.meta.url).resolve("electron-builder"),
)("app-builder-lib/out/targets/blockmap/blockmap.js") as {
  buildBlockMap: (
    file: string,
    compression: "gzip",
    blockmapFile: string,
  ) => Promise<{ sha512: string; size: number }>;
};

type AsarNode = {
  files?: Record<string, AsarNode>;
  /** Decimal, from the end of the header; absent on an unpacked file or a link. */
  offset?: string;
};

type ZipMember = {
  compressedSize: number;
  dataStart: number;
  /** Where the member's record starts in the central directory. */
  record: number;
  localHeader: number;
};

const ASAR_MEMBER = /^[^/]+\.app\/Contents\/Resources\/app\.asar$/;

const LOCAL_HEADER = 0x04034b50;
const DIRECTORY_RECORD = 0x02014b50;
const DIRECTORY_END = 0x06054b50;
const DIRECTORY_END_SIZE = 22;
const DEFLATE = 8;
/** In a member's flags: its sizes follow its data, not its header. */
const SIZES_AFTER_DATA = 0x8;

/** The offset of every file packed in `asar`, and of its first byte after the header. */
function packedFileOffsets(asar: Buffer): number[] {
  // Two pickles: the header's size, then the header, a string with its length.
  const headerEnd = 8 + asar.readUInt32LE(4);
  // The layout @electron/asar writes.
  const header = JSON.parse(
    asar.toString("utf8", 16, 16 + asar.readUInt32LE(12)),
  ) as AsarNode;
  const offsets = new Set([headerEnd]);
  const collect = (node: AsarNode) => {
    if (node.offset !== undefined) {
      offsets.add(headerEnd + Number(node.offset));
    }
    Object.values(node.files ?? {}).forEach(collect);
  };
  collect(header);
  return [...offsets].sort((a, b) => a - b);
}

/** `asar` as one deflate stream whose compressor starts afresh at each packed file. */
function deflateByFile(asar: Buffer): Buffer {
  const starts = [0, ...packedFileOffsets(asar)];
  const pieces = starts.map((start, index) =>
    deflateRawSync(asar.subarray(start, starts[index + 1]), {
      finishFlush: constants.Z_FULL_FLUSH,
      level: constants.Z_BEST_COMPRESSION,
    }),
  );
  // Each piece ends on a byte with the stream still open; an empty one closes it.
  return Buffer.concat([...pieces, deflateRawSync(Buffer.alloc(0))]);
}

function directoryEnd(zip: Buffer): number {
  // electron-builder's zip has no comment, so the record is the last thing in it.
  const end = zip.length - DIRECTORY_END_SIZE;
  if (end < 0 || zip.readUInt32LE(end) !== DIRECTORY_END) {
    throw new Error("its directory isn't where electron-builder leaves it");
  }
  return end;
}

/** The start of every record in the central directory. */
function directoryRecords(zip: Buffer): number[] {
  const end = directoryEnd(zip);
  const records: number[] = [];
  let at = zip.readUInt32LE(end + 16);
  while (at < end) {
    if (zip.readUInt32LE(at) !== DIRECTORY_RECORD) {
      throw new Error("its directory can't be read");
    }
    records.push(at);
    at +=
      46 +
      zip.readUInt16LE(at + 28) +
      zip.readUInt16LE(at + 30) +
      zip.readUInt16LE(at + 32);
  }
  if (records.length !== zip.readUInt16LE(end + 10)) {
    throw new Error("its directory can't be read");
  }
  return records;
}

function findAsar(zip: Buffer): ZipMember {
  const record = directoryRecords(zip).find((at) =>
    ASAR_MEMBER.test(
      zip.toString("utf8", at + 46, at + 46 + zip.readUInt16LE(at + 28)),
    ),
  );
  if (record === undefined) {
    throw new Error("it has no app.asar");
  }
  const localHeader = zip.readUInt32LE(record + 42);
  if (
    zip.readUInt32LE(localHeader) !== LOCAL_HEADER ||
    zip.readUInt16LE(record + 10) !== DEFLATE ||
    (zip.readUInt16LE(record + 8) & SIZES_AFTER_DATA) !== 0
  ) {
    throw new Error("its app.asar isn't stored as electron-builder stores it");
  }
  return {
    compressedSize: zip.readUInt32LE(record + 20),
    dataStart:
      localHeader +
      30 +
      zip.readUInt16LE(localHeader + 26) +
      zip.readUInt16LE(localHeader + 28),
    localHeader,
    record,
  };
}

function readAsar(zip: Buffer): Buffer {
  const { compressedSize, dataStart } = findAsar(zip);
  return inflateRawSync(zip.subarray(dataStart, dataStart + compressedSize));
}

/**
 * The parts, in order, of `zip` with its asar compressed by file. Everything
 * else in it is the same bytes, but for the asar's size and the offsets after.
 */
function withAsarDeflatedByFile(zip: Buffer): Buffer[] {
  const { compressedSize, dataStart, localHeader, record } = findAsar(zip);
  const data = deflateByFile(readAsar(zip));
  const growth = data.length - compressedSize;

  const before = Buffer.from(zip.subarray(0, dataStart));
  before.writeUInt32LE(data.length, localHeader + 18);

  const end = directoryEnd(zip);
  const directoryStart = zip.readUInt32LE(end + 16);
  const directory = Buffer.from(zip.subarray(directoryStart));
  directory.writeUInt32LE(data.length, record - directoryStart + 20);
  for (const at of directoryRecords(zip)) {
    const offset = zip.readUInt32LE(at + 42);
    if (offset > localHeader) {
      directory.writeUInt32LE(offset + growth, at - directoryStart + 42);
    }
  }
  directory.writeUInt32LE(directoryStart + growth, end - directoryStart + 16);

  return [
    before,
    data,
    zip.subarray(dataStart + compressedSize, directoryStart),
    directory,
  ];
}

/** Rewrites the zip `file` and its blockmap in place, and returns what the update feed says of it. */
async function compressAsarByFile(file: string) {
  // Named so that nothing which collects a build's zips and blockmaps takes
  // one from a build that died here.
  const partial = `${file}.partial`;
  const partialBlockmap = `${file}.blockmap.partial`;
  try {
    const zip = await readFile(file);
    await writeFile(partial, withAsarDeflatedByFile(zip));
    if (!readAsar(await readFile(partial)).equals(readAsar(zip))) {
      throw new Error("its app.asar came out different");
    }
    const feedInfo = await buildBlockMap(partial, "gzip", partialBlockmap);
    await rename(partial, file);
    await rename(partialBlockmap, `${file}.blockmap`);
    return { feedInfo, sizeBefore: zip.length };
  } catch (error) {
    // electron-builder prints a failure's message and not its cause.
    throw new Error(
      `Couldn't rewrite the update zip ${file}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    await rm(partial, { force: true });
    await rm(partialBlockmap, { force: true });
  }
}

/**
 * electron-builder's `artifactBuildCompleted`, which runs once the zip and its
 * blockmap are written and before the feed that names them is. That blockmap
 * is announced before the zip is, so `--publish` would upload it as it was;
 * releases package with `--publish never` and upload the output folder.
 */
export async function rewriteMacUpdateZip({
  file,
  packager,
  updateInfo,
}: ArtifactCreated) {
  if (packager.platform !== Platform.MAC || !file.endsWith(".zip")) {
    return;
  }
  const { feedInfo, sizeBefore } = await compressAsarByFile(file);
  // The object the feed is written from.
  Object.assign(updateInfo, feedInfo);
  console.log(
    `mac-update-zip: compressed app.asar by file in ${file} (${sizeBefore} to ${feedInfo.size} bytes)`,
  );
}
