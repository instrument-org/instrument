import {
  chartLines,
  diagramLines,
  outermost,
  pictureLabel,
} from "./drawings.ts";
import { type OfficePackage } from "./office-package.ts";
import { counted, table } from "./phrases.ts";
import { WordNumbering } from "./word-numbering.ts";
import {
  all,
  attr,
  type El,
  isOn,
  isTrue,
  kid,
  kids,
  relationId,
  words,
} from "./xml.ts";

/** Runs of a paragraph that look alike, or a note put among them. */
type Segment = {
  bold?: string;
  change?: string;
  hidden?: string;
  highlight?: string;
  /** Not the document's own words: a comment, a picture's place. */
  note?: true;
  strike?: string;
  text: string;
};
const MARKS = ["change", "hidden", "highlight", "strike", "bold"] as const;
type MarkName = (typeof MARKS)[number];

export type WordText = {
  /** Where each heading is, by line. */
  headings: { line: number; text: string }[];
  lines: string[];
  /** How many of each thing the whole file has. */
  seen: WordCounts;
};

type WordCounts = {
  charts: number;
  comments: number;
  deletions: number;
  diagrams: number;
  embedded: number;
  headersAndFooters: number;
  insertions: number;
  notes: number;
  pictures: number;
  /** Lines, arrows and shapes with no words in them. */
  shapes: number;
  tables: number;
  textBoxes: number;
};

/** A Word document as text, one line to a paragraph or a table's row. */
export function readWord(
  pkg: OfficePackage,
  main: string,
  { marksAfter = false }: { marksAfter?: boolean } = {},
): WordText {
  return new WordReader(pkg, main, marksAfter).read();
}

class WordReader {
  private readonly comments = new Map<string, string>();
  private readonly commentsPlaced = new Set<string>();
  private readonly notes = new Map<string, { label: string; text: string }>();
  private readonly notesPlaced: string[] = [];
  private readonly noteParts = new Map<string, Map<string, El>>();
  private readonly numbering: WordNumbering;
  private readonly styles: Map<string, El>;
  /** The part being read, whose links its pictures and charts go by. */
  private part: string;
  private readonly seen: WordCounts = {
    charts: 0,
    comments: 0,
    deletions: 0,
    diagrams: 0,
    embedded: 0,
    headersAndFooters: 0,
    insertions: 0,
    notes: 0,
    pictures: 0,
    shapes: 0,
    tables: 0,
    textBoxes: 0,
  };

  private readonly pkg: OfficePackage;
  private readonly main: string;
  private readonly marksAfter: boolean;

  constructor(pkg: OfficePackage, main: string, marksAfter: boolean) {
    this.pkg = pkg;
    this.main = main;
    this.marksAfter = marksAfter;
    this.part = main;
    const extra = (type: string, what: string) =>
      kids(pkg.extra(pkg.partOf(main, type), what))[0];
    this.styles = new Map(
      kids(extra("styles", "styles"))
        .filter(({ name }) => name === "style")
        .map((style) => [attr(style, "styleId") ?? "", style]),
    );
    this.numbering = new WordNumbering(
      this.styles,
      extra("numbering", "list numbers"),
    );
    const resolved = new Set(
      kids(extra("commentsExtended", "which comments are resolved"))
        .filter((el) => isTrue(attr(el, "done")))
        .map((el) => attr(el, "paraId")),
    );
    for (const comment of kids(extra("comments", "comments"))) {
      const paragraphs = all(comment, "p");
      this.comments.set(
        attr(comment, "id") ?? "",
        `${attr(comment, "author") || "someone"}${paragraphs.some((p) => resolved.has(attr(p, "paraId"))) ? ", resolved" : ""}: ${paragraphs
          .map((p) => all(p, "t").map(words).join(""))
          .filter((line) => line.trim() !== "")
          .join(" / ")}`,
      );
    }
    this.seen.comments = this.comments.size;
    for (const kind of ["footnote", "endnote"]) {
      this.noteParts.set(
        kind,
        new Map(
          kids(extra(`${kind}s`, `${kind}s`))
            // The lines Word rules above notes are kept among them.
            .filter((note) => (attr(note, "type") ?? "normal") === "normal")
            .map((note) => [attr(note, "id") ?? "", note]),
        ),
      );
    }
  }

  read(): WordText {
    const lines: string[] = [];
    const headings: WordText["headings"] = [];
    const add = (block: string) => {
      lines.push(...block.split("\n"));
    };
    for (const text of this.around("header")) {
      add(`[page header: ${text}]`);
    }
    this.part = this.main;
    this.pkg.xml(this.main, {
      of: "body",
      take: (el) => {
        for (const block of this.block(el)) {
          if (block.heading) {
            headings.push({ line: lines.length + 1, text: block.text });
          }
          add(block.text);
        }
      },
    });
    for (const key of this.notesPlaced) {
      const note = this.notes.get(key);
      if (note) {
        add(`${note.label}: ${note.text}`);
      }
    }
    for (const text of this.around("footer")) {
      add(`[page footer: ${text}]`);
    }
    const loose = [...this.comments].filter(
      ([id]) => !this.commentsPlaced.has(id),
    );
    for (const [, comment] of loose) {
      add(`[comment with no place in the text, by ${comment}]`);
    }
    return { headings, lines, seen: this.seen };
  }

  /** What its headers or footers say, each once. */
  private around(kind: "footer" | "header"): string[] {
    const found = new Set<string>();
    for (const { target, type } of this.pkg.relations(this.main)) {
      if (type !== kind) {
        continue;
      }
      this.part = target;
      const text = this.blocks(
        kids(this.pkg.extra(target, `a page ${kind}`))[0],
      ).join("\n");
      if (text) {
        found.add(text);
      }
    }
    this.seen.headersAndFooters += found.size;
    return [...found];
  }

  private blocks(el: El | undefined): string[] {
    return kids(el).flatMap((child) =>
      this.block(child).map(({ text }) => text),
    );
  }

  private block(el: El): { heading?: true; text: string }[] {
    switch (el.name) {
      case "customXml":
      case "del":
      case "ins":
      case "moveFrom":
      case "moveTo":
      case "sdt":
      case "sdtContent":
      case "smartTag": {
        return kids(el).flatMap((child) => this.block(child));
      }
      case "p": {
        return this.paragraph(el);
      }
      case "tbl": {
        this.seen.tables += 1;
        const rows = this.tableRows(el);
        return rows.length > 0 ? [{ text: table(rows).join("\n") }] : [];
      }
      default: {
        return [];
      }
    }
  }

  private paragraph(el: El): { heading?: true; text: string }[] {
    const properties = kid(el, "pPr");
    const level = this.headingLevel(attr(kid(properties, "pStyle"), "val"));
    const segments: Segment[] = [];
    const apart: string[] = [];
    const label = this.numbering.label(properties);
    this.inline(el, segments, apart, new Map(), undefined);
    const marked = this.marked(segments, level > 0).trim();
    const text =
      this.marksAfter && marked !== "" ? wordsThenMarks(segments) : marked;
    if (text === "") {
      return apart.map((block) => ({ text: block }));
    }
    return [
      {
        ...(level > 0 && { heading: true }),
        text: [
          level > 0 ? "#".repeat(level) : undefined,
          label && `${level > 0 ? "" : "  ".repeat(label.depth)}${label.text}`,
          text,
        ]
          .filter((piece) => piece !== undefined)
          .join(" "),
      },
      ...apart.map((block) => ({ text: block })),
    ];
  }

  /** 1 to 9 for a heading, by its style's name or the outline level it or a style it builds on has. */
  private headingLevel(styleId: string | undefined): number {
    const seen = new Set<string>();
    for (
      let id = styleId;
      id !== undefined && !seen.has(id);
      id = attr(kid(this.styles.get(id), "basedOn"), "val")
    ) {
      seen.add(id);
      const style = this.styles.get(id);
      const name = attr(kid(style, "name"), "val")?.toLowerCase() ?? "";
      const named = /^heading (\d)$/.exec(name)?.[1];
      const outline = attr(kid(kid(style, "pPr"), "outlineLvl"), "val");
      if (name === "title") {
        return 1;
      }
      if (named !== undefined) {
        return Number(named);
      }
      if (outline !== undefined) {
        return Number(outline) < 9 ? Number(outline) + 1 : 0;
      }
    }
    return 0;
  }

  /** `segments` as text, runs that look alike under one mark. */
  private marked(
    segments: Segment[],
    plain: boolean,
    marks: readonly MarkName[] = MARKS,
  ): string {
    const [mark, ...rest] = marks;
    if (mark === undefined) {
      return segments.map(({ text }) => text).join("");
    }
    const groups: Segment[][] = [];
    for (const segment of segments) {
      const last = groups.at(-1);
      if (last && last[0]?.[mark] === segment[mark]) {
        last.push(segment);
      } else {
        groups.push([segment]);
      }
    }
    return groups
      .map((group) => {
        const text = this.marked(group, plain, rest);
        const value = group[0]?.[mark];
        if (value === undefined || text.trim() === "") {
          return text;
        }
        switch (mark) {
          case "bold": {
            return plain
              ? text
              : text.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1**$2**$3");
          }
          case "change": {
            this.seen[
              value.startsWith("inserted") ? "insertions" : "deletions"
            ] += 1;
            return `[${value}: ${text}]`;
          }
          case "strike": {
            return text.replace(/^(\s*)([\s\S]*?)(\s*)$/, "$1~~$2~~$3");
          }
          case "hidden":
          case "highlight": {
            return `[${value}: ${text}]`;
          }
        }
      })
      .join("");
  }

  /** Adds what a paragraph says to `segments`, and what stands apart from it (boxes, charts) to `apart`. */
  private inline(
    el: El,
    segments: Segment[],
    apart: string[],
    open: Map<string, number>,
    change: string | undefined,
  ) {
    const note = (text: string) => {
      segments.push({ note: true, text });
    };
    for (const child of kids(el)) {
      switch (child.name) {
        case "commentRangeEnd": {
          this.comment(attr(child, "id") ?? "", segments, open);
          break;
        }
        case "commentRangeStart": {
          open.set(attr(child, "id") ?? "", segments.length);
          break;
        }
        case "del":
        case "ins":
        case "moveFrom":
        case "moveTo": {
          const how = {
            del: "deleted",
            ins: "inserted",
            moveFrom: "deleted here, moved elsewhere,",
            moveTo: "inserted here, moved from elsewhere,",
          }[child.name];
          this.inline(
            child,
            segments,
            apart,
            open,
            `${change ? `${change}, then ` : ""}${how} by ${attr(child, "author") || "someone"}`,
          );
          break;
        }
        case "hyperlink": {
          const link = relationId(child);
          const target = link && this.pkg.related(this.part, link)?.target;
          const from = segments.length;
          this.inline(child, segments, apart, open, change);
          const shown = segments
            .slice(from)
            .map(({ text }) => text)
            .join("");
          if (target && shown !== target) {
            note(` (${target})`);
          }
          break;
        }
        case "oMath":
        case "oMathPara": {
          segments.push({ change, text: mathText(child) });
          break;
        }
        case "pPr":
        case "rPr": {
          break;
        }
        case "r": {
          this.run(child, segments, apart, change);
          for (const reference of kids(child)) {
            if (reference.name === "commentReference") {
              this.comment(attr(reference, "id") ?? "", segments, open);
            }
          }
          break;
        }
        default: {
          this.inline(child, segments, apart, open, change);
        }
      }
    }
  }

  private comment(id: string, segments: Segment[], open: Map<string, number>) {
    const comment = this.comments.get(id);
    if (comment === undefined || this.commentsPlaced.has(id)) {
      return;
    }
    this.commentsPlaced.add(id);
    const from = open.get(id);
    const on =
      from === undefined
        ? ""
        : segments
            .slice(from)
            .flatMap(({ note, text }) => (note ? [] : [text]))
            .join("")
            .trim();
    segments.push({
      note: true,
      text: ` [comment${on ? ` on "${on}"` : ""} by ${comment}]`,
    });
  }

  private run(
    el: El,
    segments: Segment[],
    apart: string[],
    change: string | undefined,
  ) {
    let text = "";
    const notes: string[] = [];
    for (const child of kids(el)) {
      switch (child.name) {
        case "AlternateContent":
        case "drawing":
        case "object":
        case "pict": {
          text += this.drawing(child, apart);
          break;
        }
        case "br":
        case "cr": {
          text += "\n";
          break;
        }
        case "delText":
        case "t": {
          text += words(child);
          break;
        }
        case "endnoteReference":
        case "footnoteReference": {
          notes.push(
            this.noteLabel(
              child.name.replace("Reference", ""),
              attr(child, "id") ?? "",
            ),
          );
          break;
        }
        case "fldChar": {
          const box = kid(kid(child, "ffData"), "checkBox");
          if (box) {
            text += isOn(kid(box, "checked") ?? kid(box, "default"))
              ? "[x] "
              : "[ ] ";
          }
          break;
        }
        case "noBreakHyphen": {
          text += "-";
          break;
        }
        case "ptab":
        case "tab": {
          text += "\t";
          break;
        }
        case "ruby": {
          const above = words(kid(child, "rt"));
          text += `${words(kid(child, "rubyBase"))}${above && `(${above})`}`;
          break;
        }
        case "sym": {
          text += `[${attr(child, "font") ?? ""} symbol ${attr(child, "char") ?? ""}]`;
          break;
        }
      }
    }
    if (text !== "") {
      segments.push({ ...this.looks(kid(el, "rPr")), change, text });
    }
    for (const label of notes) {
      segments.push({ change, note: true, text: label });
    }
  }

  /** What a run's formatting says of its words, its own or its character style's. */
  private looks(properties: El | undefined): Omit<Segment, "text"> {
    const style = kid(
      this.styles.get(attr(kid(properties, "rStyle"), "val") ?? ""),
      "rPr",
    );
    const own = (name: string) => kid(properties, name) ?? kid(style, name);
    // Programs other than Word keep a highlight as shading.
    const shade = attr(own("shd"), "fill");
    const highlight =
      attr(own("highlight"), "val") ??
      (shade && !/^(?:auto|f{6})$/i.test(shade) ? `#${shade}` : "none");
    return {
      ...(isOn(own("b")) && { bold: "bold" }),
      ...(isOn(own("vanish")) && { hidden: "hidden text" }),
      ...(highlight !== "none" && { highlight: `highlighted ${highlight}` }),
      ...((isOn(own("strike")) || isOn(own("dstrike"))) && {
        strike: "strike",
      }),
    };
  }

  /** `[^1]` for a footnote and `[^e1]` for an endnote, counted as Word counts them. */
  private noteLabel(kind: string, id: string): string {
    const key = `${kind} ${id}`;
    const known = this.notes.get(key);
    if (known) {
      return known.label;
    }
    const note = this.noteParts.get(kind)?.get(id);
    const nth =
      this.notesPlaced.filter((each) => each.startsWith(kind)).length + 1;
    const label = `[^${kind === "endnote" ? "e" : ""}${nth}]`;
    const made = { label, text: "(its text is missing from the file)" };
    this.notes.set(key, made);
    this.notesPlaced.push(key);
    this.seen.notes += 1;
    if (note) {
      const { part } = this;
      this.part = this.pkg.partOf(this.main, `${kind}s`) ?? part;
      made.text = this.blocks(note).join(" / ");
      this.part = part;
    }
    return label;
  }

  /** A drawing's place in the line, with what it says set `apart`. */
  private drawing(el: El, apart: string[]): string {
    const described = attr(all(el, "docPr")[0], "descr");
    const boxes = outermost(el, "txbxContent");
    for (const box of boxes) {
      const text = this.blocks(box).join("\n");
      if (text) {
        this.seen.textBoxes += 1;
        apart.push(`[text box: ${text}]`);
      }
    }
    for (const path of outermost(el, "textpath", "txbxContent")) {
      apart.push(`[watermark: ${attr(path, "string") ?? ""}]`);
    }
    const named = (id: string | undefined) =>
      this.pkg.related(this.part, id)?.target;
    let drawn = 0;
    for (const chart of outermost(el, "chart", "txbxContent")) {
      const part = named(relationId(chart));
      if (part) {
        this.seen.charts += 1;
        drawn += 1;
        apart.push(chartLines(this.pkg, part, "figures").join("\n"));
      }
    }
    for (const diagram of outermost(el, "relIds", "txbxContent")) {
      const part = named(relationId(diagram, "dm"));
      const lines = part ? diagramLines(this.pkg, part) : [];
      if (lines.length > 0) {
        this.seen.diagrams += 1;
        drawn += 1;
        apart.push(lines.join("\n"));
      }
    }
    const embedded = outermost(el, "OLEObject", "txbxContent").map((object) => {
      this.seen.embedded += 1;
      return `[embedded file ${named(relationId(object)) ?? ""}: ${attr(object, "ProgID") ?? ""}]`;
    });
    const pictures =
      embedded.length > 0
        ? []
        : [
            ...outermost(el, "blip", "txbxContent").map(
              (blip) => relationId(blip, "embed") ?? relationId(blip, "link"),
            ),
            ...outermost(el, "imagedata", "txbxContent").map((image) =>
              relationId(image),
            ),
          ].map((id) => pictureLabel(named(id), described));
    this.seen.pictures += pictures.length;
    if (
      drawn + boxes.length + embedded.length + pictures.length === 0 &&
      outermost(el, "textpath").length === 0
    ) {
      this.seen.shapes += Math.max(1, all(el, "wsp").length);
    }
    return [...embedded, ...pictures].join("");
  }

  private tableRows(el: El): string[][] {
    const rows: string[][] = [];
    const rowsOf = (container: El): El[] =>
      kids(container).flatMap((child) =>
        child.name === "tr"
          ? [child]
          : ["customXml", "sdt", "sdtContent"].includes(child.name)
            ? rowsOf(child)
            : [],
      );
    const cellsOf = (row: El): El[] =>
      kids(row).flatMap((child) =>
        child.name === "tc"
          ? [child]
          : ["customXml", "sdt", "sdtContent"].includes(child.name)
            ? cellsOf(child)
            : [],
      );
    for (const row of rowsOf(el)) {
      const properties = kid(row, "trPr");
      const cells: string[] = Array.from(
        {
          length: Math.min(
            Number(attr(kid(properties, "gridBefore"), "val") ?? 0),
            100,
          ),
        },
        () => "",
      );
      for (const cell of cellsOf(row)) {
        const own = kid(cell, "tcPr");
        const merge = kid(own, "vMerge");
        const fill = attr(kid(own, "shd"), "fill");
        const text =
          merge && attr(merge, "val") !== "restart"
            ? "(merged with the cell above)"
            : this.blocks(cell).join(" / ");
        cells.push(
          fill && !/^(?:auto|f{6})$/i.test(fill) && text
            ? `[shaded #${fill}: ${text}]`
            : text,
        );
        const span = Math.min(
          Number(attr(kid(own, "gridSpan"), "val") ?? 1),
          100,
        );
        for (let i = 1; i < span; i++) {
          cells.push("(merged)");
        }
      }
      for (const [name, how] of [
        ["ins", "inserted"],
        ["del", "deleted"],
      ] as const) {
        const changed = kid(properties, name);
        if (changed) {
          this.seen[name === "ins" ? "insertions" : "deletions"] += 1;
          cells[0] = `[row ${how} by ${attr(changed, "author") || "someone"}] ${cells[0] ?? ""}`;
        }
      }
      rows.push(cells);
    }
    return rows;
  }
}

/**
 * A paragraph as it reads with its changes accepted, then on the same line its
 * notes, its marks and how it read before the changes.
 */
function wordsThenMarks(segments: Segment[]): string {
  const said = (skip: RegExp) =>
    segments
      .map(({ change = "", hidden, note, text }) =>
        // A break keeps its place, so lines are numbered as `marked` has them.
        note || hidden || skip.test(change)
          ? note
            ? ""
            : text.replaceAll(/[^\n]/g, "")
          : text,
      )
      .join("")
      .trim();
  const now = said(/deleted/);
  const before = said(/inserted/);
  const after = segments.flatMap(({ note, text }) =>
    note ? [text.trim()] : [],
  );
  for (const mark of ["change", "hidden", "highlight", "strike"] as const) {
    let last: { text: string; value: string } | undefined;
    const groups: { text: string; value: string }[] = [];
    for (const segment of segments) {
      if (segment.note) {
        continue;
      }
      const value = segment[mark];
      if (value === undefined) {
        last = undefined;
      } else if (last?.value === value) {
        last.text += segment.text;
      } else {
        last = { text: segment.text, value };
        groups.push(last);
      }
    }
    after.push(
      ...groups
        .filter(({ text }) => text.trim() !== "")
        .map(
          ({ text, value }) =>
            `[${mark === "strike" ? "struck through" : value}: ${text}]`,
        ),
    );
  }
  if (now !== "" && before !== "" && before !== now) {
    after.push(`[before the tracked changes: ${before}]`);
  }
  return [now, ...after.map((each) => each.replaceAll("\n", " "))]
    .filter(Boolean)
    .join(" ");
}

/** An equation in one line, with a fraction's and a power's shape kept: `(a+b)/(2)`, `x^(2)`. */
function mathText(el: El): string {
  const part = (name: string) => mathText(kid(el, name) ?? EMPTY);
  switch (el.name) {
    case "f": {
      return `(${part("num")})/(${part("den")})`;
    }
    case "nary": {
      return `${attr(kid(kid(el, "naryPr"), "chr"), "val") ?? "∫"}_(${part("sub")})^(${part("sup")}) ${part("e")}`;
    }
    case "rad": {
      const degree = part("deg");
      return `√${degree ? `[${degree}]` : ""}(${part("e")})`;
    }
    case "sSub": {
      return `${part("e")}_(${part("sub")})`;
    }
    case "sSubSup": {
      return `${part("e")}_(${part("sub")})^(${part("sup")})`;
    }
    case "sSup": {
      return `${part("e")}^(${part("sup")})`;
    }
    case "t": {
      return words(el);
    }
    case "d": {
      return `(${kids(el)
        .filter(({ name }) => name === "e")
        .map(mathText)
        .join(", ")})`;
    }
    default: {
      return kids(el).map(mathText).join("");
    }
  }
}
const EMPTY: El = { attributes: {}, children: [], name: "" };

/** Headings past `line`, to say what is in the part left out. */
export function headingsAfter(
  { headings }: WordText,
  line: number,
  room: number,
): string {
  const later = headings.filter((heading) => heading.line >= line);
  const named: string[] = [];
  let left = room;
  for (const { line: at, text } of later) {
    const entry = `${text.replace(/^#+ /, "")} (line ${at})`;
    left -= entry.length;
    if (left < 0) {
      break;
    }
    named.push(entry);
  }
  return named.length === 0
    ? ""
    : ` Headings there: ${named.join("; ")}${named.length < later.length ? `; and ${counted(later.length - named.length, "more heading", "more headings")}` : ""}.`;
}
