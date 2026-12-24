import { SAMPLE_RATE } from "./speech-level.ts";

/** A word, and the sample of the recording it began at. */
export type Word = { start: number; text: string };

/** The same word is given a slightly different start in two readings of it. */
const SAME_WORD_SAMPLES = 0.3 * SAMPLE_RATE;

/**
 * Joins two readings of a recording that overlap around `cut`. They change
 * over at the word nearest the cut that both heard, so nothing is said twice
 * or lost however each reading timed it, and the words at the seam were heard
 * with what comes before and after them.
 */
export function joinReadings(
  before: readonly Word[],
  after: readonly Word[],
  cut: number,
): Word[] {
  let nearest: { away: number; from: number; to: number } | undefined;
  for (const [to, word] of after.entries()) {
    const away = Math.abs(word.start - cut);
    if (away >= (nearest?.away ?? Number.POSITIVE_INFINITY)) {
      continue;
    }
    const from = before.findLastIndex(
      (same) =>
        Math.abs(same.start - word.start) <= SAME_WORD_SAMPLES &&
        plain(same.text) === plain(word.text),
    );
    if (from !== -1) {
      nearest = { away, from, to };
    }
  }
  return nearest
    ? [...before.slice(0, nearest.from), ...after.slice(nearest.to)]
    : [
        ...before.filter((word) => word.start < cut),
        ...after.filter((word) => word.start >= cut),
      ];
}

/** A word without its capital and punctuation, which two readings may give differently. */
function plain(word: string): string {
  return word.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, "");
}

/** Han and kana, and the marks written with them, take no space between them. */
const SPACELESS = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]`;
const SPACELESS_START = new RegExp(`^${SPACELESS}`, "u");
const SPACELESS_END = new RegExp(`${SPACELESS}$`, "u");

/** What the readings say, with a space between them where their script has one. */
export function joinText(words: readonly Word[]): string {
  let all = "";
  for (const { text } of words) {
    const isSpaceless = SPACELESS_END.test(all) && SPACELESS_START.test(text);
    all += all && text && !isSpaceless ? ` ${text}` : text;
  }
  return all;
}
