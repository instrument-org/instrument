import {
  chartLines,
  diagramLines,
  drawnText,
  isHiddenDrawing,
  outermost,
  pictureLabel,
} from "./drawings.ts";
import { type OfficePackage } from "./office-package.ts";
import { numbered, runs, table } from "./phrases.ts";
import { all, attr, type El, kid, kids, relationId, words } from "./xml.ts";

type Slide = {
  hidden: boolean;
  lines: string[];
  number: number;
  /** Lines and arrows whose ends are on no shape, so only a drawing tells what they join. */
  looseLines: number;
  notes: boolean;
};

export type DeckText = {
  /** Lines for the words slides show from their layouts and masters. */
  behind: string[];
  seen: DeckCounts;
  slides: Slide[];
};

type DeckCounts = {
  charts: number;
  comments: number;
  diagrams: number;
  media: number;
  pictures: number;
  tables: number;
};

/** A deck as text, slide by slide in the order it presents them. */
export function readPowerPoint(
  pkg: OfficePackage,
  main: string,
  { marksAfter = false }: { marksAfter?: boolean } = {},
): DeckText {
  return new DeckReader(pkg, main, marksAfter).read();
}

class DeckReader {
  private readonly authors = new Map<string, string>();
  /** Words a slide shows from its layout or master, and the slides that show them. */
  private readonly behind = new Map<string, number[]>();
  private readonly behindParts = new Map<
    string,
    { hides: boolean; text: string }
  >();
  /** The slide or notes being read, whose links its words go by. */
  private part = "";
  private readonly seen: DeckCounts = {
    charts: 0,
    comments: 0,
    diagrams: 0,
    media: 0,
    pictures: 0,
    tables: 0,
  };
  private size = { height: Infinity, width: Infinity };

  private readonly pkg: OfficePackage;
  private readonly main: string;
  private readonly marksAfter: boolean;

  constructor(pkg: OfficePackage, main: string, marksAfter: boolean) {
    this.pkg = pkg;
    this.main = main;
    this.marksAfter = marksAfter;
  }

  read(): DeckText {
    const deck = kids(this.pkg.xml(this.main))[0];
    const size = kid(deck, "sldSz");
    if (size) {
      this.size = {
        height: Number(attr(size, "cy")),
        width: Number(attr(size, "cx")),
      };
    }
    // Comments' writers, as PowerPoint kept them until 2021 and as it does since.
    for (const type of ["commentAuthors", "authors"]) {
      const list = this.pkg.extra(
        this.pkg.partOf(this.main, type),
        "who wrote the comments",
      );
      for (const author of kids(kids(list)[0])) {
        this.authors.set(
          attr(author, "id") ?? "",
          attr(author, "name") ?? "someone",
        );
      }
    }
    const slides = kids(kid(deck, "sldIdLst")).map((entry, index) =>
      this.slide(
        this.pkg.related(this.main, relationId(entry))?.target,
        index + 1,
      ),
    );
    const behind = [...this.behind].map(
      ([text, numbers]) =>
        `[shown on ${numbers.length === slides.length ? "every slide" : numbered("slide", runs(numbers))} from its layout: ${text}]`,
    );
    return { behind, seen: this.seen, slides };
  }

  private slide(part: string | undefined, number: number): Slide {
    const doc = kids(this.pkg.extra(part, `slide ${number}`))[0];
    if (part === undefined || !doc) {
      this.pkg.problems.push(`slide ${number}`);
      return {
        hidden: false,
        lines: [`--- Slide ${number} ---`, "[This slide could not be read.]"],
        looseLines: 0,
        notes: false,
        number,
      };
    }
    this.part = part;
    const hidden = ["0", "false"].includes(attr(doc, "show") ?? "1");
    const tree = kid(kid(doc, "cSld"), "spTree");
    const names = new Map(
      all(tree, "cNvPr").map((el) => [attr(el, "id") ?? "", el]),
    );
    const said = new Map(
      all(tree, "sp").map((sp) => [
        attr(kid(kid(sp, "nvSpPr"), "cNvPr"), "id") ?? "",
        drawnText(kid(sp, "txBody")).replaceAll("\n", " / "),
      ]),
    );
    const blocks: string[] = [];
    const joins: string[] = [];
    let looseLines = 0;
    const visit = (el: El, where: string) => {
      const properties = kid(
        kids(el).find(({ name }) => name.startsWith("nv")),
        "cNvPr",
      );
      const place =
        where ||
        (isHiddenDrawing(properties)
          ? "hidden from view: "
          : this.isOffSlide(el)
            ? "off the edge of the slide: "
            : "");
      const add = (text: string) => {
        blocks.push(place ? `[${place}${text}]` : text);
      };
      switch (el.name) {
        case "cxnSp": {
          const ends = kid(kid(el, "nvCxnSpPr"), "cNvCxnSpPr");
          const [from, to] = ["stCxn", "endCxn"].map((end) => {
            const id = attr(kid(ends, end), "id") ?? "";
            return said.get(id) || attr(names.get(id), "name");
          });
          if (from && to) {
            joins.push(`"${from}" to "${to}"`);
          } else {
            looseLines += 1;
          }
          break;
        }
        case "graphicFrame": {
          for (const tbl of all(el, "tbl")) {
            this.seen.tables += 1;
            add(table(this.tableRows(tbl)).join("\n"));
          }
          for (const chart of all(el, "chart")) {
            const target = this.pkg.related(part, relationId(chart))?.target;
            if (target) {
              this.seen.charts += 1;
              add(chartLines(this.pkg, target, "figures").join("\n"));
            }
          }
          for (const diagram of all(el, "relIds")) {
            const target = this.pkg.related(
              part,
              relationId(diagram, "dm"),
            )?.target;
            const lines = target ? diagramLines(this.pkg, target) : [];
            if (lines.length > 0) {
              this.seen.diagrams += 1;
              add(lines.join("\n"));
            }
          }
          const [object] = all(el, "oleObj");
          if (object) {
            add(
              `[embedded file ${this.pkg.related(part, relationId(object))?.target ?? ""}: ${attr(object, "progId") ?? ""}]`,
            );
          }
          break;
        }
        case "pic": {
          const [media] = ["videoFile", "audioFile"].flatMap((name) =>
            all(el, name),
          );
          if (media) {
            this.seen.media += 1;
            add(
              `[${media.name === "videoFile" ? "video" : "audio"} ${this.pkg.related(part, relationId(media, "link"))?.target ?? ""}]`,
            );
            break;
          }
          const [blip] = all(el, "blip");
          this.seen.pictures += 1;
          add(
            pictureLabel(
              blip &&
                this.pkg.related(
                  part,
                  relationId(blip, "embed") ?? relationId(blip, "link"),
                )?.target,
              attr(properties, "descr"),
            ),
          );
          break;
        }
        case "sp": {
          const kind = attr(all(kid(el, "nvSpPr"), "ph")[0], "type");
          const text = this.paragraphs(kid(el, "txBody"));
          if (text) {
            add(
              kind === "title" || kind === "ctrTitle"
                ? `# ${text.replaceAll("\n", " / ")}`
                : text,
            );
          }
          // A picture used to fill a shape shows as one does.
          for (const blip of all(kid(el, "spPr"), "blip")) {
            this.seen.pictures += 1;
            add(
              pictureLabel(
                this.pkg.related(part, relationId(blip, "embed"))?.target,
                attr(properties, "descr"),
              ),
            );
          }
          break;
        }
        default: {
          for (const child of kids(el)) {
            visit(child, place);
          }
        }
      }
    };
    for (const child of kids(tree)) {
      visit(child, "");
    }
    if (joins.length > 0) {
      blocks.push(`[lines join: ${joins.join("; ")}]`);
    }
    if (looseLines > 0) {
      blocks.push(
        `[${looseLines === 1 ? "a line or arrow whose ends are" : `${looseLines} lines or arrows whose ends are`} not tied to anything in the file: only the drawn slide shows what they join]`,
      );
    }
    const relations = this.pkg.relations(part);
    const notesPart = this.pkg.partOf(part, "notesSlide");
    this.part = notesPart ?? part;
    const notes = all(
      this.pkg.extra(notesPart, `the speaker notes of slide ${number}`),
      "sp",
    )
      .filter((sp) => attr(all(sp, "ph")[0], "type") === "body")
      .map((sp) => this.paragraphs(kid(sp, "txBody")))
      .filter(Boolean)
      .join("\n");
    for (const { target, type } of relations) {
      if (type === "comments") {
        for (const comment of all(
          this.pkg.extra(target, `comments on slide ${number}`),
          "cm",
        )) {
          this.seen.comments += 1;
          blocks.push(this.comment(comment));
        }
      }
    }
    if (notes) {
      blocks.push(`[speaker notes: ${notes}]`);
    }
    this.noteBehind(part, doc, number);
    return {
      hidden,
      lines: [
        `--- Slide ${number}${hidden ? ", hidden when presenting" : ""} ---`,
        ...(blocks.length > 0 ? blocks.join("\n").split("\n") : ["[No text.]"]),
      ],
      looseLines,
      notes: notes !== "",
      number,
    };
  }

  /** Whether a shape is wholly outside what the slide shows. */
  private isOffSlide(el: El): boolean {
    const place =
      kid(kid(el, "spPr"), "xfrm") ??
      kid(kid(el, "grpSpPr"), "xfrm") ??
      kid(el, "xfrm");
    const at = kid(place, "off");
    const size = kid(place, "ext");
    if (!at || !size) {
      return false;
    }
    const [x, y, width, height] = [
      attr(at, "x"),
      attr(at, "y"),
      attr(size, "cx"),
      attr(size, "cy"),
    ].map(Number);
    return (
      x !== undefined &&
      y !== undefined &&
      width !== undefined &&
      height !== undefined &&
      (x >= this.size.width ||
        y >= this.size.height ||
        x + width <= 0 ||
        y + height <= 0) &&
      width + height > 0
    );
  }

  /** A shape's words, a line to a paragraph, with what is crossed out or highlighted said. */
  private paragraphs(el: El | undefined): string {
    return all(el, "p")
      .map((p) => {
        const depth = Number(attr(kid(p, "pPr"), "lvl") ?? 0);
        const after: string[] = [];
        const text = kids(p)
          .map((run) => {
            if (run.name === "br") {
              return "\n";
            }
            if (run.name === "m" || run.name === "oMath") {
              return all(run, "t").map(words).join("");
            }
            const said = words(kid(run, "t"));
            const properties = kid(run, "rPr");
            const color = attr(
              all(kid(properties, "highlight"), "srgbClr")[0],
              "val",
            );
            const struck = !["noStrike", undefined].includes(
              attr(properties, "strike"),
            );
            const link = kid(properties, "hlinkClick");
            const address =
              link && this.pkg.related(this.part, relationId(link));
            if (this.marksAfter) {
              if (struck && said.trim()) {
                after.push(` [struck through: ${said}]`);
              }
              if (color && said.trim()) {
                after.push(` [highlighted #${color}: ${said}]`);
              }
              if (address?.external && address.target !== said) {
                after.push(` (${address.target})`);
              }
              return said;
            }
            const marked = [
              struck && said.trim() ? `~~${said}~~` : said,
              address?.external && address.target !== said
                ? ` (${address.target})`
                : "",
            ].join("");
            return color && said.trim()
              ? `[highlighted #${color}: ${marked}]`
              : marked;
          })
          .join("");
        return text.trim() === ""
          ? ""
          : `${"  ".repeat(depth)}${text}${after.join("")}`;
      })
      .filter(Boolean)
      .join("\n");
  }

  private tableRows(tbl: El): string[][] {
    return kids(tbl)
      .filter(({ name }) => name === "tr")
      .map((row) =>
        kids(row)
          .filter(({ name }) => name === "tc")
          .map((cell) =>
            attr(cell, "hMerge") === "1"
              ? "(merged)"
              : attr(cell, "vMerge") === "1"
                ? "(merged with the cell above)"
                : this.paragraphs(kid(cell, "txBody")),
          ),
      );
  }

  /** A comment as PowerPoint kept them until 2021, or one of now with its replies. */
  private comment(el: El): string {
    const who = (each: El) =>
      this.authors.get(attr(each, "authorId") ?? "") ?? "someone";
    const said = (each: El) =>
      `${who(each)}: ${(kid(each, "text") ? words(kid(each, "text")) : drawnText(kid(each, "txBody"))).replaceAll("\n", " / ")}`;
    const replies = kids(kid(el, "replyLst")).map(
      (reply) => `; reply by ${said(reply)}`,
    );
    return `[comment${attr(el, "status") === "resolved" ? ", resolved," : ""} by ${said(el)}${replies.join("")}]`;
  }

  /** Notes the words slides show from their layout and master, such as a printed footer. A placeholder's there are a prompt no slide shows. */
  private noteBehind(slide: string, doc: El, number: number) {
    const hides = (el: El | undefined) =>
      ["0", "false"].includes(attr(el, "showMasterSp") ?? "1");
    const layout = this.pkg.partOf(slide, "slideLayout");
    if (!layout || hides(doc)) {
      return;
    }
    const read = (part: string) => {
      const known = this.behindParts.get(part);
      if (known) {
        return known;
      }
      const root = kids(this.pkg.extra(part, "a slide layout"))[0];
      this.part = part;
      const text = outermost(root, "sp")
        .filter((sp) => all(kid(sp, "nvSpPr"), "ph").length === 0)
        .map((sp) => this.paragraphs(kid(sp, "txBody")))
        .filter(Boolean)
        .join(" / ")
        .replaceAll("\n", " / ");
      const made = { hides: hides(root), text };
      this.behindParts.set(part, made);
      return made;
    };
    const master = read(layout).hides
      ? undefined
      : this.pkg.partOf(layout, "slideMaster");
    for (const part of [layout, master]) {
      const text = part && read(part).text;
      if (text) {
        this.behind.set(text, [...(this.behind.get(text) ?? []), number]);
      }
    }
  }
}
