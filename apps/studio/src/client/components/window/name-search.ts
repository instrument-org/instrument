import {
  compareMatches,
  type FoldedName,
  type FoldedWords,
  foldName,
  MATCH_STEPS,
  matchRank,
  matchRanges,
  NO_MATCH,
  positionOf,
  type Ranked,
  stepOf,
} from "@/shared/name-match";

/** Something the command menu or a new tab's box finds by its name. */
export type Named<T> = {
  /**
   * A second name it is found by and not shown under: a page's address, or
   * what a command acts on. A match by it counts as step `atBest` at best.
   */
  also?: { atBest?: number; name: string };
  /** The same from one launch to the next, since picks are remembered by it. */
  id: string;
  name: string;
  /** It is open in a tab now. */
  open?: boolean;
  /** The person pinned, bookmarked or starred it. */
  pinned?: boolean;
  /**
   * Where it is, as its row says beside its name: a file's folder, a page's
   * address. Typed words may be in it as long as one is in the name.
   */
  place?: string | undefined;
  /**
   * The row it is listed as, where several entries are one row (a tab group
   * found by its name or a tab's title): only the best one found is listed.
   */
  row?: string;
  /**
   * More of what it says, which it is found by when every typed word
   * starts a word of it or of the name: a chat's ask, latest line and what it
   * used. A match by it counts as step `inside`.
   */
  text?: string;
  /** How much the person uses it (`usageOf`). */
  use?: number;
  value: T;
};

/** One thing the words found, as `compareMatches` orders it. */
export type Found<T> = Ranked & {
  entry: Named<T>;
  /** The typed words its name has, where the others are in its place. */
  nameWords?: FoldedWords;
  /** The step its shown name matched at, or `NO_MATCH` when only its second name did. */
  shownStep: number;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How much the person uses something, as one number for `Named.use` that is
 * higher for more: one for each time they opened it, halved for every week
 * since the last time. Something with no count is opened once.
 */
export function usageOf(
  { at, count = 1 }: { at: number; count?: number },
  now: number,
): number {
  return at <= 0 ? 0 : count * 0.5 ** (Math.max(0, now - at) / WEEK_MS);
}

const MOST_FOLDED = 20_000;
const foldedNames = new Map<string, FoldedName>();

/** A name folded for matching, kept so each is folded once across searches. */
function folded(name: string): FoldedName {
  const kept = foldedNames.get(name);
  if (kept) {
    return kept;
  }
  if (foldedNames.size >= MOST_FOLDED) {
    foldedNames.clear();
  }
  const made = foldName(name);
  foldedNames.set(name, made);
  return made;
}

/**
 * The entries the words find, best first (`compareMatches`). An entry with a
 * second name is found by the better of the two, one with a `place` by its
 * name and place between them, and one with `text` by it too, when its names
 * do no better. Of the entries of one `row`, only the
 * best found is kept. `wrongLetter` also takes a
 * name one wrong letter away (step 4), for when nothing else was found.
 */
export function findNamed<T>(
  entries: readonly Named<T>[],
  words: FoldedWords,
  wrongLetter = false,
): Found<T>[] {
  const found: Found<T>[] = [];
  for (const entry of entries) {
    const own = matchRank(folded(entry.name), words, wrongLetter);
    const shownStep = own === NO_MATCH ? NO_MATCH : stepOf(own);
    let step = shownStep;
    let position = own === NO_MATCH ? 0 : positionOf(own);
    if (entry.also) {
      const other = matchRank(folded(entry.also.name), words, wrongLetter);
      const otherStep =
        other === NO_MATCH
          ? NO_MATCH
          : Math.max(stepOf(other), entry.also.atBest ?? 0);
      if (otherStep !== NO_MATCH && (step === NO_MATCH || otherStep < step)) {
        step = otherStep;
        position = positionOf(other);
      }
    }
    const nameWords =
      step === NO_MATCH && entry.place !== undefined
        ? wordsBeside(folded(entry.name), folded(entry.place), words)
        : undefined;
    if (nameWords) {
      step = MATCH_STEPS.startsWords;
      position = positionOf(matchRank(folded(entry.name), nameWords));
    }
    const text =
      entry.text !== undefined &&
      (step === NO_MATCH || step > MATCH_STEPS.inside)
        ? folded(`${entry.name}\n${entry.text}`)
        : undefined;
    if (
      text !== undefined &&
      words.words.length > 0 &&
      words.words.every((word) => startsWordOf(text, word))
    ) {
      step = MATCH_STEPS.inside;
      position = entry.name.length;
    }
    if (step === NO_MATCH) {
      continue;
    }
    found.push({
      entry,
      name: entry.name,
      ...(nameWords ? { nameWords } : {}),
      open: entry.open,
      pinned: entry.pinned,
      position,
      shownStep: nameWords ? step : shownStep,
      step,
      use: entry.use,
    });
  }
  const listedRows = new Set<string>();
  return found.toSorted(compareMatches).filter(({ entry: { row } }) => {
    if (row === undefined) {
      return true;
    }
    if (listedRows.has(row)) {
      return false;
    }
    listedRows.add(row);
    return true;
  });
}

/** Whether a typed word starts a word of the name. */
function startsWordOf(name: FoldedName, word: string): boolean {
  const rank = matchRank(name, { text: word, words: [word] });
  return rank !== NO_MATCH && stepOf(rank) <= MATCH_STEPS.startsWords;
}

/**
 * The typed words that start words of the name, when there are some and the
 * rest start words of the place; undefined otherwise.
 */
function wordsBeside(
  name: FoldedName,
  place: FoldedName,
  { words }: FoldedWords,
): FoldedWords | undefined {
  const inName = words.filter((word) => startsWordOf(name, word));
  return inName.length > 0 &&
    words.every((word) => inName.includes(word) || startsWordOf(place, word))
    ? { text: inName.join(" "), words: inName }
    : undefined;
}

/** What to draw as matched in a found thing's shown name, for `FuzzyHighlight`. */
export function rangesOf<T>(
  found: Found<T>,
  words: FoldedWords,
): null | number[] {
  return found.shownStep === NO_MATCH
    ? null
    : matchRanges(
        folded(found.entry.name),
        found.nameWords ?? words,
        found.shownStep,
      );
}

/** The rows a kind has among the best matches before every other kind's are in. */
const BEST_PER_KIND = 2;

/**
 * The best matches of every kind in one list, `limit` at most, from what each
 * kind found, the kinds in the order ties keep. The first is the first of the
 * `remembered` picks the words still find, or else the best match of any kind
 * when it is exact or the words start its name, or start words of an open
 * one's, a pinned one first. The rest go by step, and then by the step of
 * their kind's best match. Each kind's best two are taken before the rest of
 * it, so many matches of one kind leave room for the others, and of matches
 * as good as each other, every kind's best before any kind's second.
 */
export function bestMatches<T>({
  kinds,
  limit,
  remembered,
}: {
  kinds: readonly { found: readonly Found<T>[] }[];
  limit: number;
  /** The ids picked for these words before, the likeliest first. */
  remembered: readonly string[];
}): Found<T>[] {
  const all = kinds.flatMap((kind) => kind.found);
  const promoted =
    remembered
      .map((id) => all.find((found) => found.entry.id === id))
      .find((found) => found !== undefined) ??
    all
      .filter(
        (found) =>
          found.step <=
          (found.open ? MATCH_STEPS.startsWords : MATCH_STEPS.startsName),
      )
      .toSorted(
        (a, b) =>
          Number(b.pinned ?? false) - Number(a.pinned ?? false) ||
          compareMatches(a, b),
      )[0];
  const ranked = kinds
    .toSorted(
      (a, b) => (a.found[0]?.step ?? NO_MATCH) - (b.found[0]?.step ?? NO_MATCH),
    )
    .flatMap((kind) =>
      kind.found
        .filter((found) => found !== promoted)
        .map((found, index) => ({ found, index })),
    )
    .toSorted((a, b) => a.found.step - b.found.step);
  const taken = new Set(
    ranked
      .toSorted(
        (a, b) =>
          Number(a.index >= BEST_PER_KIND) - Number(b.index >= BEST_PER_KIND) ||
          a.found.step - b.found.step ||
          a.index - b.index,
      )
      .slice(0, promoted ? limit - 1 : limit),
  );
  return [
    ...(promoted ? [promoted] : []),
    ...ranked.filter((each) => taken.has(each)).map(({ found }) => found),
  ];
}
