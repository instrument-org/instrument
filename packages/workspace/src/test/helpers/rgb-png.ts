import zlib from "node:zlib";

/** A PNG chunk with its CRC. */
function chunk(type: string, body: Uint8Array) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.byteLength, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, body, crc]);
}

/**
 * An RGB PNG of `rows` (each [red, green, blue] pixels), each row written
 * with the filter given beside it, as another encoder would choose them.
 */
export function rgbPng(rows: { filter: number; pixels: number[][] }[]) {
  const width = rows[0]?.pixels.length ?? 0;
  const stride = width * 3;
  let above = new Uint8Array(stride);
  const lines = rows.map(({ filter, pixels }) => {
    const line = Uint8Array.from(pixels.flat());
    const out = new Uint8Array(stride + 1);
    out[0] = filter;
    for (let at = 0; at < stride; at += 1) {
      const left = at >= 3 ? (line[at - 3] ?? 0) : 0;
      const up = above[at] ?? 0;
      const upLeft = at >= 3 ? (above[at - 3] ?? 0) : 0;
      const estimate = left + up - upLeft;
      const paeth =
        Math.abs(estimate - left) <= Math.abs(estimate - up) &&
        Math.abs(estimate - left) <= Math.abs(estimate - upLeft)
          ? left
          : Math.abs(estimate - up) <= Math.abs(estimate - upLeft)
            ? up
            : upLeft;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter] ?? 0;
      out[at + 1] = ((line[at] ?? 0) - predicted) & 0xff;
    }
    above = line;
    return out;
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(rows.length, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(lines))),
    chunk("IEND", new Uint8Array()),
  ]);
}

/**
 * A PNG with an ICC profile, `iCCP`, after its header, as the guest tags a
 * capture on a display that is not sRGB.
 */
export function withIccProfile(png: Uint8Array, profile: Uint8Array) {
  const bytes = Buffer.from(png);
  // The signature and the header, IHDR, which the profile has to follow.
  const headed = 8 + 25;
  return Buffer.concat([
    bytes.subarray(0, headed),
    chunk(
      "iCCP",
      Buffer.concat([
        Buffer.from("Display P3\0\0", "latin1"),
        zlib.deflateSync(profile),
      ]),
    ),
    bytes.subarray(headed),
  ]);
}
