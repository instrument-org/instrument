/** An arrow pointer's outline in points, its tip at the origin, as macOS draws one. */
const ARROW: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 17],
  [4, 13],
  [7, 20],
  [9.5, 19],
  [6.5, 12.5],
  [12, 12.5],
];
/** The white edge around the arrow, in points. */
const ARROW_EDGE = 1.5;
const BLACK = Buffer.from([0, 0, 0, 0xff]).readUInt32LE();
const WHITE = Buffer.from([0xff, 0xff, 0xff, 0xff]).readUInt32LE();

/** Whether a point is inside a polygon, by counting the edges a ray to its right crosses. */
function isInside(x: number, y: number, polygon: typeof ARROW): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i] ?? [0, 0];
    const [xj, yj] = polygon[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Draws an arrow pointer with its tip where the pointer is, black edged in
 * white, at the frame's scale, so it reads over light and dark alike.
 */
export function drawPointer({
  bitmap,
  height,
  pointer,
  scale,
  width,
}: {
  bitmap: Uint8Array;
  height: number;
  pointer: { x: number; y: number };
  scale: number;
  width: number;
}) {
  const pixels = new Uint32Array(
    bitmap.buffer,
    bitmap.byteOffset,
    bitmap.byteLength / 4,
  );
  const tipX = Math.round(pointer.x * width);
  const tipY = Math.round(pointer.y * height);
  const reach = Math.ceil((21 + ARROW_EDGE) * scale);
  const edge = ARROW_EDGE * scale;
  const near = [
    [0, 0],
    [edge, 0],
    [-edge, 0],
    [0, edge],
    [0, -edge],
    [edge * 0.7, edge * 0.7],
    [-edge * 0.7, edge * 0.7],
    [edge * 0.7, -edge * 0.7],
    [-edge * 0.7, -edge * 0.7],
  ] as const;
  for (let dy = -Math.ceil(edge); dy <= reach; dy += 1) {
    const y = tipY + dy;
    if (y < 0 || y >= height) {
      continue;
    }
    for (let dx = -Math.ceil(edge); dx <= reach; dx += 1) {
      const x = tipX + dx;
      if (x < 0 || x >= width) {
        continue;
      }
      // The pixel's center, in the arrow's points.
      const px = (dx + 0.5) / scale;
      const py = (dy + 0.5) / scale;
      if (isInside(px, py, ARROW)) {
        pixels[y * width + x] = BLACK;
      } else if (
        near.some(([ox, oy]) =>
          isInside(px + ox / scale, py + oy / scale, ARROW),
        )
      ) {
        pixels[y * width + x] = WHITE;
      }
    }
  }
}
