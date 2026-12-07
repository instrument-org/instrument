import { plainTextOf } from "./plain-text";

export interface Figure {
  /**
   * Whether the value is words with no figure to set large ("about a third",
   * a bank's name), which reads at the text's size rather than a figure's.
   */
  isWords?: boolean;
  label: string;
  /** What is said of the figure, under it: "a month ($3,100 to $5,600)". */
  note?: string;
  value: string;
}

/** Longer than this, a value is a phrase however much of it is numbers. */
const FIGURE_MAX_LENGTH = 14;

/**
 * Whether a value reads as words: longer than a figure, three words or more,
 * or two words and no number ("In unit").
 */
export const isWordsValue = (value: string) => {
  const text = plainTextOf(value);
  const words = text.split(/\s+/).filter((word) => /^\p{L}{2,}/u.test(word));
  return (
    text.length > FIGURE_MAX_LENGTH ||
    words.length >= 3 ||
    (words.length >= 2 && !/\d/.test(text))
  );
};

// `Revenue: $48,200 (up 12% from Q2)`. The label may be bold and the line a
// bullet; the colon may sit inside the bold.
const FIGURE =
  /^(?:[-*+]\s+|\d+[.)]\s+)?(\*\*|__)?(?<label>[^:*_]+?)(?::\1|\1:|:)\s+(?<value>.+?)(?:\s+\((?<note>[^()]+)\)|\s+[—–-]\s+(?<dash>.+))?$/u;

// A minus written as a hyphen, or with a space after it, in front of an
// amount, which a figure's size shows as the minus sign it means: `-$1,240`
// and `− $45` are `−$1,240` and `−$45`.
const NEGATIVE_SIGN = /^[-−]\s*(?=[$€£¥\d.])/u;

const AMOUNT = String.raw`[-−+~≈]?[$€£¥₹]?\d[\d,]*(?:\.\d+)?(?:%|k|K|M|B|bn)?(?:\s(?:kWh|kW|kg|lb|km|mi|mm|cm|m|h|hr|hrs|min|GB|MB|TB))?`;

// A figure inside the words written around it, with a unit of its own or
// none. `about $19,900 a month` is "about", `$19,900` and "a month"; a range
// (`$14 to $18`) is one figure.
const FIGURE_IN_WORDS = new RegExp(
  String.raw`^(?:(?<lead>about|around|roughly|approximately|approx\.?|nearly|almost|just over|just under|over|under|up to|at least|at most|only)\s+)?(?<figure>${AMOUNT}(?:\s?(?:to|–|-)\s?${AMOUNT})?)(?:\s+(?<tail>\p{L}.*))?$`,
  "iu",
);

// A word that only says the figure is rounded, which a figure's size shows as
// the sign for it: `about $19,900` is `~$19,900`. A word that bounds the
// figure ("up to", "under") changes what it means, so it stays as written.
const ROUNDED = /^(?:about|around|roughly|approximately|approx\.?)$/iu;

/**
 * Splits a value into the figure to set large and the words after it, which
 * go under it. One word after a figure stays with it when the two are short
 * ("31 months"). A value with no figure up front is left whole, and is words
 * when it is too long to set large.
 */
function figureOf(value: string): Pick<Figure, "isWords" | "value"> & {
  tail?: string;
} {
  const groups = FIGURE_IN_WORDS.exec(value)?.groups;
  if (!groups?.figure) {
    return { value, ...(isWordsValue(value) ? { isWords: true } : {}) };
  }
  const { lead, tail } = groups;
  let figure = groups.figure;
  if (lead) {
    figure = ROUNDED.test(lead)
      ? `~${figure.replace(/^[~≈]/u, "")}`
      : `${lead} ${figure}`;
  }
  const withUnit = tail ? `${figure} ${tail}` : figure;
  const keepsUnit =
    tail !== undefined &&
    !/\s/.test(tail) &&
    withUnit.length <= FIGURE_MAX_LENGTH;
  return keepsUnit ? { value: withUnit } : { value: figure, tail };
}

/**
 * Reads a numbers block: one figure per line. A line that is not one is kept
 * in order, to be drawn as Markdown under the figures.
 */
export function parseNumbers(body: string): {
  figures: Figure[];
  rest: string[];
} {
  const figures: Figure[] = [];
  const rest: string[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line === "") {
      continue;
    }
    const groups = FIGURE.exec(line)?.groups;
    if (!groups?.label || !groups.value) {
      rest.push(line);
      continue;
    }
    const said = (groups.note ?? groups.dash)?.trim();
    const { tail, ...figure } = figureOf(
      groups.value
        .replace(/^(\*\*|__)(.*)\1$/, "$2")
        .trim()
        .replace(NEGATIVE_SIGN, "−"),
    );
    // The words after the figure lead its note, with what was in brackets
    // still in them: "a month ($3,100 to $5,600)".
    const note = tail && said ? `${tail} (${said})` : (tail ?? said);
    figures.push({
      label: groups.label.trim(),
      ...figure,
      ...(note ? { note } : {}),
    });
  }
  return { figures, rest };
}
