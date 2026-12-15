import fs from "node:fs/promises";

/** What a zip's central directory says about it, read without inflating anything. */
export type ZipDirectory = {
  /** Whether any member is encrypted, which extracting would need a password for. */
  encrypted: boolean;
  /** Every member's path as the archive spells it, folders ending in `/`. */
  names: string[];
};

const END_SIGNATURE = 0x06_05_4b_50;
const ZIP64_LOCATOR_SIGNATURE = 0x07_06_4b_50;
const ZIP64_END_SIGNATURE = 0x06_06_4b_50;
const ENTRY_SIGNATURE = 0x02_01_4b_50;
const END_SIZE = 22;
const MAX_COMMENT = 0xff_ff;
/** A directory this large is a damaged or hostile archive, not one a person extracts. */
const MAX_DIRECTORY_BYTES = 512 * 1024 * 1024;

/**
 * Reads a zip's table of contents from its end: the end-of-directory record,
 * its zip64 form where the counts overflowed, and then the directory itself.
 * Names are UTF-8 where the member says so (flag bit 11) and Latin-1
 * otherwise, which is close enough to name the folder an archive unpacks to.
 */
export async function readZipDirectory(archive: string): Promise<ZipDirectory> {
  const handle = await fs.open(archive, "r");
  try {
    const { size } = await handle.stat();
    const tailLength = Math.min(size, END_SIZE + MAX_COMMENT);
    const tail = Buffer.alloc(tailLength);
    await handle.read(tail, 0, tailLength, size - tailLength);
    let end = -1;
    for (let at = tailLength - END_SIZE; at >= 0; at -= 1) {
      if (tail.readUInt32LE(at) === END_SIGNATURE) {
        end = at;
        break;
      }
    }
    if (end === -1) {
      throw new Error("Not a zip archive");
    }
    let count = tail.readUInt16LE(end + 10);
    let directorySize = tail.readUInt32LE(end + 12);
    let directoryOffset = tail.readUInt32LE(end + 16);
    if (
      count === 0xff_ff ||
      directorySize === 0xff_ff_ff_ff ||
      directoryOffset === 0xff_ff_ff_ff
    ) {
      const locatorAt = end - 20;
      if (
        locatorAt < 0 ||
        tail.readUInt32LE(locatorAt) !== ZIP64_LOCATOR_SIGNATURE
      ) {
        throw new Error("Damaged zip64 archive");
      }
      const zip64EndOffset = Number(tail.readBigUInt64LE(locatorAt + 8));
      const zip64End = Buffer.alloc(56);
      await handle.read(zip64End, 0, 56, zip64EndOffset);
      if (zip64End.readUInt32LE(0) !== ZIP64_END_SIGNATURE) {
        throw new Error("Damaged zip64 archive");
      }
      count = Number(zip64End.readBigUInt64LE(32));
      directorySize = Number(zip64End.readBigUInt64LE(40));
      directoryOffset = Number(zip64End.readBigUInt64LE(48));
    }
    if (directorySize > MAX_DIRECTORY_BYTES) {
      throw new Error("Zip directory too large");
    }
    const directory = Buffer.alloc(directorySize);
    await handle.read(directory, 0, directorySize, directoryOffset);
    const names: string[] = [];
    let encrypted = false;
    let at = 0;
    for (let index = 0; index < count; index += 1) {
      if (
        at + 46 > directory.length ||
        directory.readUInt32LE(at) !== ENTRY_SIGNATURE
      ) {
        throw new Error("Damaged zip directory");
      }
      const flags = directory.readUInt16LE(at + 8);
      const nameLength = directory.readUInt16LE(at + 28);
      const extraLength = directory.readUInt16LE(at + 30);
      const commentLength = directory.readUInt16LE(at + 32);
      const name = directory.subarray(at + 46, at + 46 + nameLength);
      names.push(name.toString(flags & 0x08_00 ? "utf8" : "latin1"));
      if (flags & 0x1) {
        encrypted = true;
      }
      at += 46 + nameLength + extraLength + commentLength;
    }
    return { encrypted, names };
  } finally {
    await handle.close();
  }
}

/**
 * Members as the person thinks of them, as extracting leaves them out:
 * without the `__MACOSX` copy of each file's resource fork that a Mac adds,
 * or its `.DS_Store` files, and with any leading `./` taken off.
 */
function meaningfulMembers(names: readonly string[]) {
  return names
    .map((name) => name.replaceAll("\\", "/").replace(/^(?:\.\/)+/, ""))
    .filter(
      (name) =>
        name !== "" &&
        name !== "__MACOSX/" &&
        !name.startsWith("__MACOSX/") &&
        name.slice(name.lastIndexOf("/") + 1) !== ".DS_Store",
    );
}

/**
 * What an archive unpacks to at its top, the way Archive Utility decides it:
 * the one item at the top as itself, or several in a folder named after the
 * archive. `folder` says whether that one item is a folder.
 */
export function topOfMembers(
  names: readonly string[],
): { folder: boolean; name: string } | null {
  const tops = new Map<string, boolean>();
  for (const name of meaningfulMembers(names)) {
    const slash = name.indexOf("/");
    const top = slash === -1 ? name : name.slice(0, slash);
    tops.set(top, (tops.get(top) ?? false) || slash !== -1);
  }
  if (tops.size !== 1) {
    return null;
  }
  const [[name, folder] = ["", false]] = tops;
  return { folder, name };
}
