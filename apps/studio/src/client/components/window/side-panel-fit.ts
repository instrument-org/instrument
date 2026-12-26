/** A row of the side panel's sections, in layout px (`h-7`). */
export const PANEL_ROW_HEIGHT = 28;

/** A section's heading with the gap above it, in layout px (`h-6`, `mt-2`). */
export const PANEL_HEADING_HEIGHT = 32;

/** A line of the Apps section's icons past its first, with the gap above it, in layout px (`size-8`, `pt-0.5`). */
export const PANEL_ICON_LINE_HEIGHT = 34;

/**
 * How many of the Apps section's icons fit on a line of a section `width`
 * layout px wide: 32px each (`size-8`), 2px apart and in from each side.
 */
export function iconsPerLine(width: number): number {
  return Math.max(1, Math.floor((width - 2) / 34));
}

/**
 * The rows each section of the side panel shows past its first, given the
 * `room` left once every section has its heading and first row, and how many
 * more rows each one has (`wants`, in the panel's order). Rows go one at a
 * time to each section in turn while one still fits, so a short window takes
 * evenly from every section and a section with few rows gives the rest of
 * its share to the others. A row is `PANEL_ROW_HEIGHT` tall unless `heights`
 * says otherwise for its section. Dealing stops at the first row that doesn't
 * fit, so a taller panel never takes a row from one section for another.
 */
export function dealRows(
  room: number,
  wants: readonly number[],
  heights: readonly (number | undefined)[] = [],
): number[] {
  const dealt = wants.map(() => 0);
  let left = room;
  while (dealt.some((count, at) => count < (wants[at] ?? 0))) {
    for (const [at, count] of dealt.entries()) {
      if (count < (wants[at] ?? 0)) {
        left -= heights[at] ?? PANEL_ROW_HEIGHT;
        if (left < 0) {
          return dealt;
        }
        dealt[at] = count + 1;
      }
    }
  }
  return dealt;
}
