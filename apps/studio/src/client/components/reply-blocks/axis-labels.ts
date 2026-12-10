/** The least room between two labels on an axis, in px. */
const LABEL_GAP = 12;

/**
 * Which labels under a line chart show, and where, from each label's measured
 * width and the plot's: every `stride`-th label counted back from the last, so
 * the latest point always has its label and the shown ones are evenly spaced,
 * at the smallest stride where no two touch. A label sits centered under its
 * point, moved in where that would put it past either end of the plot. Where
 * not even the last fits beside another, the last shows alone.
 */
export function axisLabelLayout(
  widths: number[],
  plotWidth: number,
): { left: number[]; shown: boolean[] } {
  const count = widths.length;
  const column = plotWidth / Math.max(count, 1);
  const left = widths.map((width, index) =>
    Math.min(
      Math.max((index + 0.5) * column - width / 2, 0),
      Math.max(plotWidth - width, 0),
    ),
  );
  const shownAt = (stride: number) =>
    widths.map((_, index) => (count - 1 - index) % stride === 0);
  for (let stride = 1; stride < count; stride++) {
    const shown = shownAt(stride);
    const indices = shown.flatMap((on, index) => (on ? [index] : []));
    const fits = indices.every((index, at) => {
      const next = indices[at + 1];
      return (
        next === undefined ||
        (left[index] ?? 0) + (widths[index] ?? 0) + LABEL_GAP <=
          (left[next] ?? 0)
      );
    });
    if (fits) {
      return { left, shown };
    }
  }
  return { left, shown: shownAt(Math.max(count, 1)) };
}
