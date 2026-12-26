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
  /**
   * How much of a whole the figure is, 0 to 1, when it is written as one
   * amount of another (`$4,200 of $10,000`, `412 GB of 1 TB`).
   */
  share?: number;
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

// The escapes are −, ≈, € and ₹, and an en dash in the range below: a raw
// template keeps the character itself in the built file (`oneByteOutput` in
// electron.vite.config.ts).
const AMOUNT = String.raw`[-\u2212+~\u2248]?[$\u20ac£¥\u20b9]?\d[\d,]*(?:\.\d+)?(?:%|k|K|M|B|bn)?(?:\s(?:kWh|kW|kg|lb|km|mi|mm|cm|m|h|hr|hrs|min|GB|MB|TB))?`;

// A figure inside the words written around it, with a unit of its own or
// none. `about $19,900 a month` is "about", `$19,900` and "a month"; a range
// (`$14 to $18`) is one figure.
const FIGURE_IN_WORDS = new RegExp(
  String.raw`^(?:(?<lead>about|around|roughly|approximately|approx\.?|nearly|almost|just over|just under|over|under|up to|at least|at most|only)\s+)?(?<figure>${AMOUNT}(?:\s?(?:to|\u2013|-)\s?${AMOUNT})?)(?:\s+(?<tail>\p{L}.*))?$`,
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

const SCALE: Partial<Record<string, number>> = {
  B: 1e9,
  bn: 1e9,
  k: 1e3,
  K: 1e3,
  M: 1e6,
};

// Units that measure one thing at different sizes, in that thing's
// smallest: 412 GB of 1 TB is 412 of 1,000.
const UNIT_SIZE: Partial<Record<string, [kind: string, size: number]>> = {
  cm: ["length", 0.01],
  GB: ["data", 1e3],
  h: ["time", 60],
  hr: ["time", 60],
  hrs: ["time", 60],
  km: ["length", 1000],
  m: ["length", 1],
  MB: ["data", 1],
  min: ["time", 1],
  mm: ["length", 0.001],
  TB: ["data", 1e6],
};

const AMOUNT_PARTS =
  /^[~≈]?(?<currency>[$€£¥₹]?)(?<number>\d[\d,]*(?:\.\d+)?)(?<scale>k|K|M|B|bn)?(?:\s?(?<unit>[A-Za-z]+))?$/u;

/** An amount's size in its unit's smallest, and what it measures. */
function amountOf(text: string) {
  const groups = AMOUNT_PARTS.exec(text.trim())?.groups;
  if (!groups?.number) {
    return undefined;
  }
  const unit = groups.unit ?? "";
  const [kind, size] = UNIT_SIZE[unit] ?? [unit, 1];
  const value =
    Number(groups.number.replaceAll(",", "")) *
    (SCALE[groups.scale ?? ""] ?? 1) *
    size;
  return { currency: groups.currency ?? "", kind, value };
}

// `of $10,000` at the start of the words after a figure, or of its note.
const OF_WHOLE = new RegExp(
  String.raw`^of\s+(?<whole>${AMOUNT})(?=$|[\s,.;)])`,
  "u",
);

/**
 * How much of a whole a figure is, when the words after it name the whole
 * in the same currency and unit (`of $10,000`); undefined otherwise.
 */
function shareOf(value: string, after: string | undefined) {
  const whole =
    after === undefined ? undefined : OF_WHOLE.exec(after)?.groups?.whole;
  const part = whole === undefined ? undefined : amountOf(value);
  const of = whole === undefined ? undefined : amountOf(whole);
  if (!part || !of || of.value <= 0) {
    return undefined;
  }
  const currencies = new Set([part.currency, of.currency].filter(Boolean));
  if (currencies.size > 1 || part.kind !== of.kind) {
    return undefined;
  }
  return Math.min(1, part.value / of.value);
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
    const share = figure.isWords ? undefined : shareOf(figure.value, note);
    figures.push({
      label: groups.label.trim(),
      ...figure,
      ...(note ? { note } : {}),
      ...(share === undefined ? {} : { share }),
    });
  }
  return { figures, rest };
}
