import {
  MESSAGE_LINK,
  type MessageDraft,
} from "@instrument-org/workspace/client";

/** A message a reply wrote, as far as comparing one with another reads it. */
export type ComparedMessage = Pick<
  MessageDraft,
  "body" | "kind" | "subject" | "to" | "via"
>;

/** Whether two messages are of one kind, to the same recipient, sent the same way. */
export function isSentAlike(a: ComparedMessage, b: ComparedMessage): boolean {
  return a.kind === b.kind && a.to === b.to && a.via === b.via;
}

/** A stretch of a revised message: words it kept, or new words and what they replaced. */
export type EditStretch =
  | { kind: "kept"; text: string }
  | {
      kind: "new";
      text: string;
      /** The original's words in their place; empty where nothing was. */
      was: string;
    };

/** A message found to be a new version of an earlier one, and what changed. */
export interface MessageEdit {
  original: { body: string; subject?: string };
  /**
   * The revised body, whole, as kept and new stretches. Absent when most of
   * its words are new, a rewrite, where marking them would mark everything.
   */
  stretches?: readonly EditStretch[];
}

interface Word {
  end: number;
  /** What two words are compared by: lowercase, without the punctuation around them. */
  key: string;
  start: number;
  text: string;
}

/** Of the shorter text's words, the share that must sit in shared runs of {@link RUN} or more. */
const IN_RUNS = 0.15;
/** Of the shorter text's words, the share that must match at all. */
const MATCHED = 0.35;
/** The shortest run of shared words that says one text was made from another. */
const RUN = 3;
/**
 * Past this share of new words in the revision, and of the original's words
 * gone from it, a revision is a rewrite and shows no marks. A draft that only
 * grew keeps the original's words, so its additions are still marked.
 */
const REWRITE = 0.6;
/** Comparisons past this many word pairs are skipped rather than paid for. */
const MAX_CELLS = 2_000_000;

/**
 * The message a revised one replaces, from `earlier`, newest first: the first
 * one sent alike (`isSentAlike`) whose body it shares enough words with, in
 * long enough runs, to have been made from it. Undefined when nothing
 * qualifies, or when the body is unchanged.
 */
export function findMessageEdit(
  revised: ComparedMessage,
  earlier: readonly ComparedMessage[],
): MessageEdit | undefined {
  const words = wordsOf(revised.body);
  if (words.length < RUN) {
    return undefined;
  }
  for (const message of earlier) {
    if (!isSentAlike(message, revised)) {
      continue;
    }
    const theirs = wordsOf(message.body);
    const pairs = sharedWords(words, theirs, (word) => word.key);
    if (!pairs || !madeFrom(pairs, Math.min(words.length, theirs.length))) {
      continue;
    }
    const body = message.body.trim();
    if (body === revised.body.trim()) {
      return undefined;
    }
    return {
      original: {
        body,
        ...(message.subject !== undefined && { subject: message.subject }),
      },
      ...stretchesOf(revised.body, words, body),
    };
  }
  return undefined;
}

const WORD = new RegExp(String.raw`(?:${MESSAGE_LINK.source}|\S)+`, "g");

/**
 * The words of a text, with where each sits. A link is one word however long
 * its label, so no stretch ever starts or ends inside one. Curly apostrophes compare as
 * straight ones, so `don’t` in one matches `don't` in the other.
 */
function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((match) => {
    const word = match[0].replaceAll("’", "'");
    const bare = word
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    return {
      end: match.index + match[0].length,
      key: bare || word,
      start: match.index,
      text: word,
    };
  });
}

/**
 * The most words two texts share in the same order (their longest common
 * subsequence), as index pairs, or undefined when the texts are too long to
 * compare.
 */
function sharedWords(
  a: readonly Word[],
  b: readonly Word[],
  compareBy: (word: Word) => string,
): [number, number][] | undefined {
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_CELLS) {
    return undefined;
  }
  const left = a.map(compareBy);
  const right = b.map(compareBy);
  // How many words the texts share from each pair of positions on.
  const width = m + 1;
  const after = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      after[i * width + j] =
        left[i] === right[j]
          ? (after[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(
              after[(i + 1) * width + j] ?? 0,
              after[i * width + j + 1] ?? 0,
            );
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (left[i] === right[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (
      (after[(i + 1) * width + j] ?? 0) >= (after[i * width + j + 1] ?? 0)
    ) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

/** The pairs in runs, each a stretch both texts have word for word. */
function runsOf(pairs: readonly [number, number][]): [number, number][][] {
  const runs: [number, number][][] = [];
  for (const pair of pairs) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last && pair[0] === last[0] + 1 && pair[1] === last[1] + 1) {
      run.push(pair);
    } else {
      runs.push([pair]);
    }
  }
  return runs;
}

/**
 * Whether the shared words say the revision was made from the text: enough
 * of the shorter one's words match, and enough of them in runs too long to
 * share by chance. Measured on the shorter, so a draft that grew (a warmer
 * second pass) still reads as made from the one before. Two messages about
 * different things share words but almost never a run.
 */
function madeFrom(pairs: readonly [number, number][], count: number): boolean {
  const inRuns = runsOf(pairs)
    .filter((run) => run.length >= RUN)
    .reduce((sum, run) => sum + run.length, 0);
  return pairs.length / count >= MATCHED && inRuns / count >= IN_RUNS;
}

/**
 * The revised body as kept and new stretches against the original, or none
 * for a rewrite. A word the original has alone, with new words beside it,
 * reads as one of them, so an odd "the" left standing in a rewritten sentence
 * is not a gap in its tint; at either end it stays, as a sign-off's name does. Words cut with nothing in their place leave no
 * stretch.
 */
function stretchesOf(
  revised: string,
  words: readonly Word[],
  original: string,
): { stretches?: EditStretch[] } {
  const theirs = wordsOf(original);
  const pairs = sharedWords(words, theirs, (word) => word.text) ?? [];
  const shared = new Set(pairs.map(([mine]) => mine));
  const isNew = (at: number) => at >= 0 && at < words.length && !shared.has(at);
  const partner = new Map<number, number>();
  for (const run of runsOf(pairs)) {
    const [[at] = [-1]] = run;
    const atEnd = at === 0 || at === words.length - 1;
    if (run.length > 1 || atEnd || !(isNew(at - 1) || isNew(at + 1))) {
      for (const [mine, other] of run) {
        partner.set(mine, other);
      }
    }
  }
  if (
    (words.length - partner.size) / words.length > REWRITE &&
    (theirs.length - partner.size) / theirs.length > REWRITE
  ) {
    return {};
  }
  const stretches: EditStretch[] = [];
  const keep = (text: string) => {
    const last = stretches.at(-1);
    if (last?.kind === "kept") {
      last.text += text;
    } else if (text !== "") {
      stretches.push({ kind: "kept", text });
    }
  };
  let at = 0;
  let index = 0;
  while (index < words.length) {
    if (partner.has(index)) {
      index++;
      continue;
    }
    const from = index;
    while (index < words.length && !partner.has(index)) {
      index++;
    }
    const before = partner.get(from - 1) ?? -1;
    const after = partner.get(index) ?? theirs.length;
    const start = words[from]?.start ?? 0;
    const end = words[index - 1]?.end ?? start;
    keep(revised.slice(at, start));
    stretches.push({
      kind: "new",
      text: revised.slice(start, end),
      was:
        after - before > 1
          ? original.slice(
              theirs[before + 1]?.start ?? 0,
              theirs[after - 1]?.end ?? 0,
            )
          : "",
    });
    at = end;
  }
  keep(revised.slice(at));
  return { stretches };
}
