import { z } from "zod";

/**
 * What the helper's `sort-photos` and `sort-files` say of one photo beside
 * what names it: Vision's judgment of its small picture, or a null score
 * where this Mac had no picture of it to judge.
 */
export const SortedRowSchema = z.object({
  best: z.boolean().optional(),
  blurry: z.boolean().default(false),
  bytes: z.number().nullable(),
  dark: z.boolean().default(false),
  date: z.string().nullable(),
  group: z.number().optional(),
  score: z.number().nullable(),
  utility: z.boolean().default(false),
});
type SortedRow = z.output<typeof SortedRowSchema>;

/** Which of the sorted photos an answer lists. */
export const ShowField = z.enum(["best", "copies", "blurry", "all"]).optional();

const CountsSchema = z.object({
  best: z.number(),
  blurry: z.number(),
  copies: z.number(),
  dark: z.number(),
  photos: z.number(),
  unread: z.number(),
  utility: z.number(),
});

/** How many there were of each kind, and what the ones to spare take up. */
export const SortedCountsShape = {
  bytes: z.object({ blurry: z.number(), copies: z.number() }).optional(),
  counts: CountsSchema,
};

/** One photo as an answer lists it: what is true of it, and nothing for what isn't. */
export const ListedPhotoShape = {
  best: z.boolean().optional(),
  bytes: z.number().optional(),
  date: z.string().optional(),
  group: z.number().optional(),
  marks: z.array(z.enum(["blurry", "dark", "favorite", "utility"])).optional(),
  score: z.number().nullable(),
};
const ListedPhotoSchema = z.object(ListedPhotoShape);

/** What the marks, counts and scores mean, as both ways to sort say it. */
export const SORTING_WORDS = `show picks the list: best (when left out) is every photo that is neither blurry nor a near copy of a better one, highest score first; copies is each group of near copies whole, its best first; blurry and all are what they say. A near copy is another shot of the same moment. A score runs from -1 to 1, most photos from 0.2 to 0.7, and rates how a photo looks, not what it means to anyone. It is rough: night skies, fog and fires score below 0, one photo in fifty scores half a point off by chance, and two near copies 0.15 apart are as good as each other. So look at the close ones before you pick, and never drop a photo for its score alone. The mark dark is a photo with hardly any light in it, and utility a screenshot, a paper, a sign or the like. counts.unread couldn't be judged, for having no picture on this Mac.`;

type Show = NonNullable<z.output<typeof ShowField>>;

const isCopy = (row: SortedRow) => !row.blurry && row.best === false;

const higher = (one: SortedRow, other: SortedRow) =>
  (other.score ?? -1) - (one.score ?? -1);

const LISTED: Record<Show, <R extends SortedRow>(rows: R[]) => R[]> = {
  all: (rows) => rows,
  best: (rows) =>
    rows
      .filter((row) => row.score !== null && !row.blurry && !isCopy(row))
      .toSorted(higher),
  blurry: (rows) => rows.filter((row) => row.blurry),
  copies: (rows) =>
    rows
      .filter((row) => row.group !== undefined)
      .toSorted(
        (one, other) =>
          (one.group ?? 0) - (other.group ?? 0) ||
          Number(other.best) - Number(one.best) ||
          higher(one, other),
      ),
};

/**
 * The photos `show` asks for, with how many there are of each kind. Each
 * photo is counted once under best, copies, blurry or unread; dark and
 * utility say more about some of them.
 */
export function sortedList<R extends SortedRow>(
  rows: R[],
  show: Show = "best",
) {
  const spare = {
    blurry: rows.filter((row) => row.blurry),
    copies: rows.filter(isCopy),
  };
  const size = (of: R[]) => of.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
  return {
    bytes: rows.some((row) => row.bytes !== null)
      ? { blurry: size(spare.blurry), copies: size(spare.copies) }
      : undefined,
    counts: {
      best: LISTED.best(rows).length,
      blurry: spare.blurry.length,
      copies: spare.copies.length,
      dark: rows.filter((row) => row.dark).length,
      photos: rows.length,
      unread: rows.filter((row) => row.score === null).length,
      utility: rows.filter((row) => row.utility).length,
    },
    listed: LISTED[show](rows),
  };
}

/** One photo as the answer lists it, beside what names it. */
export function listedPhoto(
  row: SortedRow & { favorite?: boolean },
): z.output<typeof ListedPhotoSchema> {
  const marks = (["blurry", "dark", "favorite", "utility"] as const).filter(
    (mark) => row[mark] === true,
  );
  return {
    score: row.score,
    ...(row.date !== null && { date: row.date }),
    ...(row.bytes !== null && { bytes: row.bytes }),
    ...(row.group !== undefined && { best: row.best, group: row.group }),
    ...(marks.length > 0 && { marks }),
  };
}
