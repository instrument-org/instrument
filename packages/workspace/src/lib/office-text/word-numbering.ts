import { attr, type El, isOn, isTrue, kid, kids } from "./xml.ts";

function roman(value: number): string {
  let left = value;
  let text = "";
  for (const [size, letters] of [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ] as const) {
    text += letters.repeat(Math.floor(left / size));
    left %= size;
  }
  return text;
}

/** a to z, then aa to zz, as Word counts. */
const letters = (value: number) =>
  String.fromCodePoint(97 + ((value - 1) % 26)).repeat(
    Math.floor((value - 1) / 26) + 1,
  );

const ordinal = (value: number) => {
  const tens = value % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : (["th", "st", "nd", "rd"][value % 10] ?? "th");
  return `${value}${suffix}`;
};

const FORMATS = new Map<string, (value: number) => string>([
  ["decimal", String],
  ["decimalZero", (value) => String(value).padStart(2, "0")],
  ["lowerLetter", letters],
  ["lowerRoman", roman],
  ["none", () => ""],
  ["ordinal", ordinal],
  ["upperLetter", (value) => letters(value).toUpperCase()],
  ["upperRoman", (value) => roman(value).toUpperCase()],
]);

/** Past this a count is a damaged file's, and spelling it would never end. */
const MAX_COUNT = 100_000;

const val = (el: El | undefined, name: string) => attr(kid(el, name), "val");

const byId = (root: El | undefined, name: string, id: string) =>
  new Map(
    kids(root)
      .filter((el) => el.name === name)
      .map((el) => [attr(el, id) ?? "", el]),
  );

/**
 * The clause and list numbers Word shows, which it works out and never stores
 * in the text. Asked about each paragraph once, in order.
 */
export class WordNumbering {
  private readonly abstracts: Map<string, El>;
  private readonly counts = new Map<string, Map<number, number>>();
  private readonly defaultStyle: string | undefined;
  private readonly lists: Map<string, El>;
  private readonly restarted = new Set<string>();

  private readonly styles: ReadonlyMap<string, El>;

  constructor(styles: ReadonlyMap<string, El>, numbering: El | undefined) {
    this.styles = styles;
    this.lists = byId(numbering, "num", "numId");
    this.abstracts = byId(numbering, "abstractNum", "abstractNumId");
    this.defaultStyle = [...styles].find(
      ([, style]) =>
        attr(style, "type") === "paragraph" && isTrue(attr(style, "default")),
    )?.[0];
  }

  /**
   * What stands before a paragraph, given its properties: a number such as
   * `4.2` or `(b)`, or `-` for a bullet, with how deep in its list it is.
   */
  label(
    properties: El | undefined,
  ): { depth: number; text: string } | undefined {
    const place = this.placeOf(properties);
    const found = place && this.abstractOf(place.list);
    if (!found) {
      return undefined;
    }
    const { depth, list } = place;
    const levels = new Map(
      kids(found.abstract)
        .filter(({ name }) => name === "lvl")
        .map((level) => [Number(attr(level, "ilvl")), level]),
    );
    const starts = new Map<number, number>();
    for (const override of kids(this.lists.get(list))) {
      if (override.name !== "lvlOverride") {
        continue;
      }
      const at = Number(attr(override, "ilvl"));
      const replaced = kid(override, "lvl");
      if (replaced) {
        levels.set(at, replaced);
      }
      const start = val(override, "startOverride");
      if (start !== undefined) {
        starts.set(at, Number(start));
      }
    }
    const level = levels.get(depth);
    if (!level) {
      return undefined;
    }
    const startOf = (at: number) =>
      starts.get(at) ?? Number(val(levels.get(at), "start") ?? 1);

    const counts = this.counts.get(found.id) ?? new Map<number, number>();
    this.counts.set(found.id, counts);
    for (const at of starts.keys()) {
      if (at <= depth && !this.restarted.has(`${list}/${at}`)) {
        this.restarted.add(`${list}/${at}`);
        counts.delete(at);
      }
    }
    const before = counts.get(depth);
    counts.set(depth, before === undefined ? startOf(depth) : before + 1);
    for (const deeper of [...counts.keys()].filter((at) => at > depth)) {
      const restart = val(levels.get(deeper), "lvlRestart");
      if (restart === undefined || depth < Number(restart)) {
        counts.delete(deeper);
      }
    }

    const format = val(level, "numFmt") ?? "decimal";
    if (format === "bullet") {
      return { depth, text: "-" };
    }
    const allDecimal = isOn(kid(level, "isLgl"));
    // A way of counting not known here gives no number, never a wrong one.
    const unknown: number[] = [];
    const text = (val(level, "lvlText") ?? "").replaceAll(
      /%([1-9])/g,
      (_, digit: string) => {
        const at = Number(digit) - 1;
        const spell = FORMATS.get(
          allDecimal ? "decimal" : (val(levels.get(at), "numFmt") ?? "decimal"),
        );
        const count = counts.get(at) ?? startOf(at);
        if (!spell || !(count <= MAX_COUNT)) {
          unknown.push(at);
          return "";
        }
        return count < 1 ? String(count) : spell(count);
      },
    );
    return {
      depth,
      text: unknown.length === 0 && text.trim() !== "" ? text.trim() : "-",
    };
  }

  /** The list definition a list uses, through the numbering style it may name. */
  private abstractOf(
    list: string,
    seen: readonly string[] = [],
  ): { abstract: El; id: string } | undefined {
    const id = val(this.lists.get(list), "abstractNumId");
    const abstract = id === undefined ? undefined : this.abstracts.get(id);
    if (id === undefined || !abstract || seen.includes(list)) {
      return undefined;
    }
    const linked = this.styles.get(val(abstract, "numStyleLink") ?? "");
    if (!linked) {
      return { abstract, id };
    }
    const through = val(kid(kid(linked, "pPr"), "numPr"), "numId");
    return through === undefined
      ? { abstract, id }
      : this.abstractOf(through, [...seen, list]);
  }

  /** A paragraph's list and how deep it is in it, its own or its style's. */
  private placeOf(properties: El | undefined) {
    const own = kid(properties, "numPr");
    let list = val(own, "numId");
    let depth = val(own, "ilvl");
    let style = val(properties, "pStyle") ?? this.defaultStyle;
    const seen = new Set<string>();
    while (list === undefined && style !== undefined && !seen.has(style)) {
      seen.add(style);
      const inherited = kid(kid(this.styles.get(style), "pPr"), "numPr");
      list = val(inherited, "numId");
      if (list !== undefined) {
        depth ??= val(inherited, "ilvl") ?? this.depthOfStyle(list, style);
      }
      style = val(this.styles.get(style), "basedOn");
    }
    return list === undefined || list === "0"
      ? undefined
      : { depth: Number(depth ?? 0), list };
  }

  private depthOfStyle(list: string, style: string): string | undefined {
    return attr(
      kids(this.abstractOf(list)?.abstract).find(
        (level) => level.name === "lvl" && val(level, "pStyle") === style,
      ),
      "ilvl",
    );
  }
}
