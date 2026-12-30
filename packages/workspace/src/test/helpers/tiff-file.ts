/** A gray TIFF 400 pixels wide, its tags after its pixels as most programs write them. */
export function tiffFile({
  compression = 1,
  height = 10,
  isBig = false,
  isTiled = false,
}: {
  compression?: number;
  height?: number;
  /** Whether its numbers have their big end first. */
  isBig?: boolean;
  isTiled?: boolean;
}) {
  const width = 400;
  const pixels = Buffer.alloc(width * height * 3, 0x80);
  const number = (value: number, bytes: 2 | 4) => {
    const buffer = Buffer.alloc(bytes);
    if (isBig) {
      buffer.writeUIntBE(value, 0, bytes);
    } else {
      buffer.writeUIntLE(value, 0, bytes);
    }
    return buffer;
  };
  const tags = [
    [256, width],
    [257, height],
    [258, 8],
    [259, compression],
    [262, 2],
    ...(isTiled ? [] : [[273, 8]]),
    [277, 3],
    ...(isTiled
      ? [
          [322, width],
          [323, height],
          [324, 8],
          [325, pixels.length],
        ]
      : [
          [278, height],
          [279, pixels.length],
        ]),
  ] as const;
  return Buffer.concat([
    Buffer.from(isBig ? "MM" : "II"),
    number(42, 2),
    number(8 + pixels.length, 4),
    pixels,
    number(tags.length, 2),
    // Each one number: of two bytes and two to spare where it fits, or of four.
    ...tags.flatMap(([tag = 0, value = 0]) => [
      number(tag, 2),
      number(value > 0xffff ? 4 : 3, 2),
      number(1, 4),
      ...(value > 0xffff
        ? [number(value, 4)]
        : [number(value, 2), Buffer.alloc(2)]),
    ]),
    number(0, 4),
  ]);
}
