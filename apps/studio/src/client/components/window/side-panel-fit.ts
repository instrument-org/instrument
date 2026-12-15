/** A row of the side panel's sections, in layout px (`h-7`). */
export const PANEL_ROW_HEIGHT = 28;

/** A section's heading with the gap above it, in layout px (`h-6`, `mt-2`). */
export const PANEL_HEADING_HEIGHT = 32;

/**
 * The rows each section of the side panel shows past its first, given the
 * `room` left once every section has its heading and first row, and how many
 * more rows each one has (`wants`, in the panel's order). Rows go one at a
 * time to each section in turn while one still fits, so a short window takes
 * evenly from every section and a section with few rows gives the rest of
 * its share to the others.
 */
export function dealRows(room: number, wants: readonly number[]): number[] {
  const dealt = wants.map(() => 0);
  let rows = Math.max(0, Math.floor(room / PANEL_ROW_HEIGHT));
  while (rows > 0 && dealt.some((count, at) => count < (wants[at] ?? 0))) {
    for (const [at, count] of dealt.entries()) {
      if (rows === 0) {
        break;
      }
      if (count < (wants[at] ?? 0)) {
        dealt[at] = count + 1;
        rows -= 1;
      }
    }
  }
  return dealt;
}
