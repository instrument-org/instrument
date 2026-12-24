/** A mark in a row's line, and the names of what it stands for. */
interface Mark {
  key: string;
  names: readonly string[];
}

/** How many marks a line draws, and how many in a chat under 480px wide. */
export const MARKS_SHOWN = { narrow: 4, wide: 6 };

/**
 * Where a line's marks go: `places` (apps and sites) first and `files` after
 * them, so files are the first left out when room runs out. Each mark drawn
 * has its place in the line, and what is past the last is named to be counted.
 *
 * `unread` is how many sites have an icon still being read, which may turn out
 * to be one already drawn. Each has a place kept for it, so no file is drawn
 * and then pushed out, and nothing is counted until all are read, since the
 * number would tick up on screen as a row is opened.
 */
export function placeMarks<T extends Mark>({
  files,
  places,
  unread,
}: {
  files: readonly T[];
  places: readonly T[];
  unread: number;
}): {
  marks: { at: number; mark: T }[];
  past: { narrow: string[]; wide: string[] };
} {
  const placed = [
    ...places.map((mark, index) => ({ at: index, mark })),
    ...files.map((mark, index) => ({
      at: places.length + unread + index,
      mark,
    })),
  ];
  const namesFrom = (shown: number) =>
    unread > 0
      ? []
      : placed.flatMap(({ at, mark }) => (at < shown ? [] : mark.names));
  return {
    marks: placed.filter(({ at }) => at < MARKS_SHOWN.wide),
    past: {
      narrow: namesFrom(MARKS_SHOWN.narrow),
      wide: namesFrom(MARKS_SHOWN.wide),
    },
  };
}
