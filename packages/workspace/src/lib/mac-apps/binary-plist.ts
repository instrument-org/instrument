/**
 * Reads the binary property lists macOS's own apps keep their data in
 * (`bplist00`): values in any order, each found through a table of offsets
 * at the end of the file that the last 32 bytes describe. A dictionary is
 * answered as an object, `Data` as bytes and a date as a `Date`. Throws where
 * the bytes aren't one.
 */
export type PlistValue =
  | bigint
  | boolean
  | Date
  | null
  | number
  | PlistValue[]
  | string
  | Uint8Array
  | { [key: string]: PlistValue };

const HEADER = "bplist00";
const TRAILER_BYTES = 32;
/** Dates count seconds from 2001. */
const APPLE_EPOCH_MS = 978_307_200_000;
/** Deeper than any app nests its data; a value that contains itself ends here. */
const MAX_DEPTH = 256;

export function parseBinaryPlist(bytes: Uint8Array): PlistValue {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    buffer.length < HEADER.length + TRAILER_BYTES ||
    buffer.toString("latin1", 0, HEADER.length) !== HEADER
  ) {
    throw new Error("Not a binary property list");
  }
  const trailer = buffer.subarray(-TRAILER_BYTES);
  const offsetBytes = trailer.readUInt8(6);
  const refBytes = trailer.readUInt8(7);
  const top = Number(trailer.readBigUInt64BE(16));
  const table = Number(trailer.readBigUInt64BE(24));

  const unsigned = (at: number, size: number): number =>
    size <= 6
      ? buffer.readUIntBE(at, size)
      : Number(buffer.readBigUInt64BE(at + size - 8));

  /** How many items follow a marker, and where they start: a count of 15 is written after it as an integer. */
  const counted = (at: number, low: number): [count: number, start: number] => {
    if (low !== 0xf) {
      return [low, at + 1];
    }
    const size = 1 << (buffer.readUInt8(at + 1) & 0xf);
    return [unsigned(at + 2, size), at + 2 + size];
  };

  const read = (ref: number, depth: number): PlistValue => {
    if (depth > MAX_DEPTH) {
      throw new Error("The property list nests too deep");
    }
    const at = unsigned(table + ref * offsetBytes, offsetBytes);
    const marker = buffer.readUInt8(at);
    const low = marker & 0xf;
    const refsAt = (start: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        unsigned(start + index * refBytes, refBytes),
      );
    switch (marker >> 4) {
      case 0x0: {
        return low === 0x8 ? false : low === 0x9 ? true : null;
      }
      case 0x1: {
        const size = 1 << low;
        if (size < 8) {
          return unsigned(at + 1, size);
        }
        // Eight bytes are signed; sixteen hold an unsigned value past them.
        const value = buffer.readBigInt64BE(at + 1 + size - 8);
        return Number.isSafeInteger(Number(value)) ? Number(value) : value;
      }
      case 0x2: {
        return low === 2
          ? buffer.readFloatBE(at + 1)
          : buffer.readDoubleBE(at + 1);
      }
      case 0x3: {
        return new Date(APPLE_EPOCH_MS + buffer.readDoubleBE(at + 1) * 1000);
      }
      case 0x4: {
        const [count, start] = counted(at, low);
        return new Uint8Array(buffer.subarray(start, start + count));
      }
      case 0x5: {
        const [count, start] = counted(at, low);
        return buffer.toString("latin1", start, start + count);
      }
      case 0x6: {
        const [count, start] = counted(at, low);
        return Buffer.from(buffer.subarray(start, start + count * 2))
          .swap16()
          .toString("utf16le");
      }
      case 0x8: {
        return unsigned(at + 1, low + 1);
      }
      case 0xa:
      case 0xc: {
        const [count, start] = counted(at, low);
        return refsAt(start, count).map((each) => read(each, depth + 1));
      }
      case 0xd: {
        const [count, start] = counted(at, low);
        const keys = refsAt(start, count);
        const values = refsAt(start + count * refBytes, count);
        return Object.fromEntries(
          keys.map((key, index) => {
            const name = read(key, depth + 1);
            if (typeof name !== "string") {
              throw new TypeError("A property list key that isn't text");
            }
            return [name, read(values[index] ?? 0, depth + 1)];
          }),
        );
      }
      default: {
        throw new Error(`Unknown property list value ${marker}`);
      }
    }
  };
  return read(top, 0);
}
