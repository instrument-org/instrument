import { truncateWithoutSplitting } from "./sanitize-model-text";

const count = (n: number) => n.toLocaleString("en-US");

/**
 * What a list that stops short says to the agent reading it: how many are
 * shown, how many there are where that is known, and `rest`, the sentence
 * that says how to get the others, or that nothing here can. A list cut
 * without it reads as the whole.
 */
export function cutNote({
  rest,
  shown,
  total,
  what,
}: {
  rest: string;
  shown: number;
  /** How many there are in all, where the source says. */
  total?: number;
  /** What they are, in the plural: "messages". */
  what: string;
}): string {
  return total === undefined
    ? `Showing the first ${count(shown)} ${what}; there are more. ${rest}`
    : `Showing the first ${count(shown)} of ${count(total)} ${what}. ${rest}`;
}

/**
 * The text whole where it fits, else its first characters and, where they
 * stop, that they do, how long the whole is, and `rest`, a clause that says
 * where the rest is.
 */
export function cutText(text: string, limit: number, rest: string): string {
  return text.length > limit
    ? `${truncateWithoutSplitting(text, limit)}… [cut at ${count(limit)} of ${count(text.length)} characters; ${rest}]`
    : text;
}
