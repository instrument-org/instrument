/**
 * An iCloud Drive placeholder as macOS 12 and 13 write one in place of an
 * evicted file (`.<name>.icloud`): a binary property list naming the file
 * and its size.
 */
export function icloudPlaceholder(name: string, size: number): Buffer {
  const ascii = (text: string) => {
    const bytes = Buffer.from(text, "latin1");
    return Buffer.concat([
      bytes.length < 15
        ? Buffer.from([0x50 | bytes.length])
        : Buffer.from([0x5f, 0x11, bytes.length >> 8, bytes.length & 0xff]),
      bytes,
    ]);
  };
  const int = Buffer.alloc(9);
  int.writeUInt8(0x13, 0);
  int.writeBigInt64BE(BigInt(size), 1);
  const objects = [
    // The dict: three keys, then their three values, by object number.
    Buffer.from([0xd3, 1, 2, 3, 4, 5, 6]),
    ascii("NSURLNameKey"),
    ascii("NSURLFileSizeKey"),
    ascii("NSURLFileResourceTypeKey"),
    ascii(name),
    int,
    ascii("NSURLFileResourceTypeRegular"),
  ];
  const header = Buffer.from("bplist00", "latin1");
  const offsets: number[] = [];
  let at = header.length;
  for (const object of objects) {
    offsets.push(at);
    at += object.length;
  }
  const table = Buffer.alloc(offsets.length * 2);
  offsets.forEach((offset, n) => table.writeUInt16BE(offset, n * 2));
  const trailer = Buffer.alloc(32);
  trailer.writeUInt8(2, 6);
  trailer.writeUInt8(1, 7);
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(at), 24);
  return Buffer.concat([header, ...objects, table, trailer]);
}
