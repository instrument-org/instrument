/** A number as an ICC profile keeps one: 16 bits of whole number, 16 of fraction. */
function fixed(value: number) {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(Math.round(value * 65_536), 0);
  return bytes;
}

/**
 * The ICC profile Chromium tags a capture with on a Display P3 screen, as
 * it writes one: primaries adapted to D50 and sRGB's curve as a `para` of
 * type 4, shared by the three channels.
 */
export function displayP3Profile(): Buffer {
  const xyz = (values: number[]) =>
    Buffer.concat([
      Buffer.from("XYZ \0\0\0\0", "latin1"),
      ...values.map(fixed),
    ]);
  const curve = Buffer.concat([
    Buffer.from("para\0\0\0\0", "latin1"),
    Buffer.from([0, 4, 0, 0]),
    ...[2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.040_45, 0, 0].map(fixed),
  ]);
  const tags: [string, Buffer][] = [
    ["rXYZ", xyz([0.515_106, 0.241_180, -0.001_053])],
    ["gXYZ", xyz([0.291_962, 0.692_230, 0.041_885])],
    ["bXYZ", xyz([0.157_150, 0.066_589, 0.784_378])],
    ["rTRC", curve],
    ["gTRC", curve],
    ["bTRC", curve],
  ];
  const tableEnd = 128 + 4 + tags.length * 12;
  const table = Buffer.alloc(4 + tags.length * 12);
  table.writeUInt32BE(tags.length, 0);
  const bodies: Buffer[] = [];
  let offset = tableEnd;
  for (const [index, [signature, body]] of tags.entries()) {
    // The three curves are one body, as Chromium writes them.
    const shared = signature.endsWith("TRC") && signature !== "rTRC";
    const at = shared ? tableEnd + 3 * 20 : offset;
    table.write(signature, 4 + index * 12, "latin1");
    table.writeUInt32BE(at, 8 + index * 12);
    table.writeUInt32BE(body.length, 12 + index * 12);
    if (!shared) {
      bodies.push(body);
      offset += body.length;
    }
  }
  const header = Buffer.alloc(128);
  header.writeUInt32BE(offset, 0);
  header[8] = 4;
  header[9] = 0x30;
  header.write("mntrRGB XYZ ", 12, "latin1");
  header.write("acsp", 36, "latin1");
  return Buffer.concat([header, table, ...bodies]);
}
