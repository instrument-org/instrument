import { COMPOUND_FILE } from "../document-text/kinds.ts";
import path from "node:path";

import { type PageRange, pagesIn } from "../pdf-pages/page-ranges.ts";
import {
  counted,
  inventory,
  listed,
  numbered,
  quoted,
  runs,
} from "./phrases.ts";
import { readExcel, rowsShown, whatIsIn } from "./excel.ts";
import { type OfficeKind, OfficePackage } from "./office-package.ts";
import { readPowerPoint } from "./powerpoint.ts";
import { type Asked, joined, linesFrom, type Piece } from "./shown-lines.ts";
import { headingsAfter, readWord } from "./word.ts";

export type OfficeJob = {
  asked: Asked;
  bytes: Uint8Array;
  /** The file as the agent names it. */
  filePath: string;
  /**
   * Puts what is said of a paragraph's words (highlighting, comments, tracked
   * changes) after them on their line, so a search finds a phrase one of those
   * starts or ends inside.
   */
  marksAfter?: boolean;
  /** What to say of LibreOffice where a drawing is worth having: that it is still to be downloaded, or nothing. */
  officeNote: string;
  /** The slides asked for, as typed and as numbers. */
  slides: undefined | { ranges: PageRange[]; typed: string };
};

export type OfficeAnswer =
  | {
      content: string;
      /** Whether anything asked for is left out of `content`. */
      isCut: boolean;
      state: "read";
      /** What the file is, what it has in all, and what is not in `content`. */
      summary: string;
    }
  /** Kept in the format its programs used before 2007, or OpenDocument's. */
  | { kind: OfficeKind; state: "older" }
  | { of: string; state: "none-there" }
  | { state: "locked" | "not-office" };

/** Characters of headings named for the part of a document left out. */
const HEADINGS_ROOM = 1500;

/** A Word, PowerPoint or Excel file as text. Throws where it is damaged. */
export function runOfficeJob(job: OfficeJob): OfficeAnswer {
  const bytes = Buffer.from(
    job.bytes.buffer,
    job.bytes.byteOffset,
    job.bytes.byteLength,
  );
  if (bytes.readUInt32BE(0) === COMPOUND_FILE) {
    return compoundFile(bytes);
  }
  const pkg = OfficePackage.open(bytes);
  const main = pkg.main();
  if (main === undefined) {
    return { state: "not-office" };
  }
  if (main === "opendocument") {
    const type = pkg.openDocumentType();
    return {
      kind: type.includes("spreadsheet")
        ? "excel"
        : type.includes("presentation")
          ? "powerpoint"
          : "word",
      state: "older",
    };
  }
  switch (main.kind) {
    case "excel": {
      return excel(job, pkg, main.part);
    }
    case "powerpoint": {
      return powerPoint(job, pkg, main.part);
    }
    case "word": {
      return word(job, pkg, main.part);
    }
  }
}

function compoundFile(bytes: Buffer): OfficeAnswer {
  const has = (stream: string) =>
    bytes.includes(Buffer.from(stream, "utf16le"));
  if (has("EncryptedPackage")) {
    return { state: "locked" };
  }
  const kind = has("WordDocument")
    ? "word"
    : has("PowerPoint Document")
      ? "powerpoint"
      : has("Workbook") || has("Book")
        ? "excel"
        : undefined;
  return kind ? { kind, state: "older" } : { state: "not-office" };
}

/** `lines 1-900 of 3,200`, or undefined where nothing is left out. */
function partShown(pieces: Piece[], total: number): string | undefined {
  const shown = pieces.filter(({ lines }) => lines.length > 0);
  return shown.reduce((count, { lines }) => count + lines.length, 0) >= total
    ? undefined
    : `${shown
        .map(({ from, lines }) =>
          lines.length === 1 ? `${from}` : `${from}-${from + lines.length - 1}`,
        )
        .join(", ")} of ${total.toLocaleString("en-US")}`;
}

/** What a file has that text does not show, and how to see it. */
function notShown(
  { filePath, officeNote }: OfficeJob,
  pkg: OfficePackage,
  {
    media,
    note = "",
    page,
    pictures,
    things,
  }: {
    /** The folder of the file its pictures are in. */
    media: string;
    /** What to know of the pages it draws. */
    note?: string;
    /** The one page worth drawing, where there is only one. */
    page?: number;
    pictures: number;
    /** What else only shows when drawn. */
    things: (string | undefined)[];
  },
): string {
  const others = things.filter((thing) => thing !== undefined);
  if (pictures === 0 && others.length === 0) {
    return "";
  }
  const what = [
    ...(pictures > 0
      ? [`what ${counted(pictures, "picture shows", "pictures show")}`]
      : []),
    ...others,
  ];
  const picture = [...pkg.names].find((name) => name.startsWith(`${media}/`));
  const drawn = path.parse(filePath).name;
  // Each command goes with the path to read after it, relative to the folder
  // commands start in, since an agent that picks its own folder guesses wrong
  // at its full path.
  return [
    `Not in this text: ${listed(what, "conjunction")}.`,
    pictures > 0
      ? `To look at ${pictures === 1 ? "the" : "a"} picture, run \`unzip -o ${quoted(filePath)} '${media}/*' -d pictures\` in your work folder and read \`./pictures/${picture ?? `${media}/image1.png`}\`.`
      : "",
    `To see it all drawn, run \`office render ${quoted(filePath)}${page === undefined ? "" : ` --pages ${page}`} --out drawn\`${officeNote} there and read \`./drawn/${drawn}-pages/page-${page ?? 1}.png\`${page === undefined ? " and on" : ""}.${note}`,
  ]
    .filter(Boolean)
    .join(" ");
}

const slidesNamed = (numbers: number[]) => numbered("slide", runs(numbers));

/** `Line 2 is not here.` */
const linesNotHere = (from: number, to: number) =>
  from === to
    ? `Line ${from} is not here.`
    : `Lines ${from}-${to} are not here.`;

const summaryOf = (parts: (string | undefined)[]) =>
  parts.filter(Boolean).join(" ");

const unread = ({ names, problems }: OfficePackage) =>
  summaryOf([
    problems.length > 0
      ? `Could not be read, so not here: ${[...new Set(problems)].join("; ")}.`
      : "",
    [...names].some((name) => name.endsWith("vbaProject.bin"))
      ? "It has macros, which are not here."
      : "",
  ]);

const PAGES_IGNORED =
  "`pages` picks a PDF's pages or a deck's slides, so it did nothing here.";

function word(job: OfficeJob, pkg: OfficePackage, main: string): OfficeAnswer {
  const { asked, filePath } = job;
  const text = readWord(pkg, main, { marksAfter: job.marksAfter });
  const { lines, seen } = text;
  const total = lines.length;
  const offset = asked.offset ?? 1;
  if (offset > Math.max(1, total)) {
    return { of: counted(total, "line"), state: "none-there" };
  }
  const piece = linesFrom((line) => lines[line - 1], {
    from: offset,
    limit: asked.limit,
    room: asked.room,
    to: total,
  });
  const part = partShown([piece], total);
  return {
    content: joined([piece], total, (from, to) =>
      to < offset
        ? `[${linesNotHere(from, to)}]`
        : `[${linesNotHere(from, to)} To read on, pass \`offset\` ${from}.${headingsAfter(text, from, HEADINGS_ROOM)}]`,
    ),
    isCut: part !== undefined,
    state: "read",
    summary: summaryOf([
      `Word file: \`${filePath}\`, ${part ? `lines ${part}` : "its whole text"}.`,
      inventory([
        { count: seen.insertions, one: "tracked insertion" },
        { count: seen.deletions, one: "tracked deletion" },
        { count: seen.comments, one: "comment" },
        { count: seen.textBoxes, many: "text boxes", one: "text box" },
        { count: seen.notes, one: "footnote or endnote", many: "footnotes" },
        { count: seen.tables, one: "table" },
        {
          count: seen.charts + seen.diagrams,
          one: "chart or diagram",
          many: "charts or diagrams",
        },
        { count: seen.pictures, one: "picture" },
      ]),
      part
        ? "Don't take what is not here as read: go on with `offset`, or search the whole of it in `python` (python-docx)."
        : "",
      notShown(job, pkg, {
        media: "word/media",
        pictures: seen.pictures,
        things: [
          seen.shapes > 0
            ? `${counted(seen.shapes, "drawn line or shape", "drawn lines and shapes")}`
            : undefined,
        ],
      }),
      job.slides ? PAGES_IGNORED : "",
      unread(pkg),
    ]),
  };
}

function powerPoint(
  job: OfficeJob,
  pkg: OfficePackage,
  main: string,
): OfficeAnswer {
  const { asked, filePath } = job;
  const { behind, seen, slides } = readPowerPoint(pkg, main, {
    marksAfter: job.marksAfter,
  });
  const lines = [...slides.flatMap((slide) => slide.lines), ...behind];
  const total = lines.length;
  const starts: number[] = [];
  let next = 1;
  for (const slide of slides) {
    starts.push(next);
    next += slide.lines.length;
  }
  const count = slides.length;
  const wanted = job.slides
    ? pagesIn(job.slides.ranges, count)
    : slides.map(({ number }) => number);
  if (job.slides && wanted.length === 0) {
    return {
      of: `${counted(count, "slide")}, and no slide ${job.slides.typed}`,
      state: "none-there",
    };
  }
  const offset = asked.offset ?? 1;
  if (offset > Math.max(1, total)) {
    return { of: counted(total, "line"), state: "none-there" };
  }
  // The slides asked for as runs of lines, and what their layouts say after them.
  const pieces: Piece[] = [];
  let left = asked.room;
  let linesLeft = asked.limit ?? Infinity;
  const spans = [
    ...wanted.map((number) => [
      starts[number - 1] ?? 1,
      (starts[number] ?? next) - 1,
    ]),
    ...(behind.length > 0 ? [[next, total]] : []),
  ];
  let cutAt: number | undefined;
  for (const [start = 1, end = total] of spans) {
    const from = Math.max(start, offset);
    if (from > end) {
      continue;
    }
    const slideCost = lines
      .slice(from - 1, end)
      .reduce((cost, line) => cost + line.length + 1, 0);
    // A slide is shown whole or not at all, unless it is the first.
    if (cutAt !== undefined || (pieces.length > 0 && slideCost > left)) {
      cutAt ??= from;
      break;
    }
    const piece = linesFrom((line) => lines[line - 1], {
      from,
      limit: linesLeft,
      room: left,
      to: end,
    });
    pieces.push(piece);
    left -= slideCost;
    linesLeft -= piece.lines.length;
    if (from + piece.lines.length <= end) {
      cutAt = from + piece.lines.length;
    } else if (linesLeft <= 0 && end < total) {
      cutAt = end + 1;
    }
  }
  const slideAt = (line: number) =>
    starts.findLastIndex((start) => start <= line) + 1;
  const firstLeftOut = cutAt ?? Infinity;
  const leftOut = wanted.filter(
    (number) => (starts[number] ?? next) - 1 >= firstLeftOut,
  );
  const shownSlides = wanted.filter(
    (number) =>
      !leftOut.includes(number) && (starts[number] ?? next) - 1 >= offset,
  );
  const cutMidSlide =
    cutAt !== undefined && cutAt < next && !starts.includes(cutAt)
      ? slideAt(cutAt)
      : undefined;
  const wholeLeftOut = leftOut.filter((number) => number !== cutMidSlide);
  const hidden = slides.filter((slide) => slide.hidden);
  const loose = slides.filter((slide) => slide.looseLines > 0);
  return {
    content: joined(pieces, total, (from) =>
      from === cutAt && leftOut.length > 0
        ? `[Not here: ${listed(
            [
              ...(cutMidSlide ? [`the rest of slide ${cutMidSlide}`] : []),
              ...(wholeLeftOut.length > 0 ? [slidesNamed(wholeLeftOut)] : []),
            ],
            "conjunction",
          )}. To read on, pass \`offset\` ${cutAt}, or \`pages\` with the slides you want.]`
        : undefined,
    ),
    isCut: cutAt !== undefined,
    state: "read",
    summary: summaryOf([
      `PowerPoint file: \`${filePath}\`, ${
        shownSlides.length === count
          ? count === 1
            ? "its one slide"
            : `all ${count} slides`
          : `${listed(
              [
                ...(cutMidSlide ? [`part of slide ${cutMidSlide}`] : []),
                ...(shownSlides.length > 0 ? [slidesNamed(shownSlides)] : []),
              ],
              "conjunction",
            )} of ${count}`
      }.`,
      inventory([
        {
          count: slides.filter(({ notes }) => notes).length,
          detail: runs(
            slides.filter(({ notes }) => notes).map(({ number }) => number),
          ),
          many: "slides with speaker notes",
          one: "slide with speaker notes",
        },
        {
          count: hidden.length,
          detail: runs(hidden.map(({ number }) => number)),
          one: "hidden slide",
        },
        { count: seen.comments, one: "comment" },
        { count: seen.tables, one: "table" },
        {
          count: seen.charts + seen.diagrams,
          many: "charts or diagrams",
          one: "chart or diagram",
        },
        { count: seen.pictures, one: "picture" },
      ]),
      cutAt === undefined
        ? ""
        : "Don't take what is not here as read: go on with `offset` or `pages`, or search the whole of it in `python` (python-pptx).",
      notShown(job, pkg, {
        media: "ppt/media",
        ...(hidden.length > 0 && {
          note: " Hidden slides are not drawn, so its pages are numbered without them.",
        }),
        ...(loose.length === 1 &&
          !loose[0]?.hidden &&
          seen.pictures + seen.media === 0 && {
            page: slides
              .slice(0, loose[0]?.number)
              .filter((slide) => !slide.hidden).length,
          }),
        pictures: seen.pictures,
        things: [
          seen.media > 0
            ? counted(seen.media, "video or sound", "videos or sounds")
            : undefined,
          loose.length > 0
            ? `the lines between shapes on ${slidesNamed(loose.map(({ number }) => number))}`
            : undefined,
        ],
      }),
      unread(pkg),
    ]),
  };
}

function excel(job: OfficeJob, pkg: OfficePackage, main: string): OfficeAnswer {
  const { asked, filePath } = job;
  const book = readExcel(pkg, main, asked);
  const { pieces, seen, sheets, total } = book;
  if ((asked.offset ?? 1) > Math.max(1, total)) {
    return { of: counted(total, "line"), state: "none-there" };
  }
  const isCut = partShown(pieces, total) !== undefined;
  const rows = rowsShown(book);
  const hidden = sheets.filter((sheet) => sheet.hidden);
  return {
    content: joined(pieces, total, (from, to) =>
      to < (asked.offset ?? 1)
        ? `[Not here: ${whatIsIn(sheets, from, to)}.]`
        : `[Not here: ${whatIsIn(sheets, from, to)}. To read on, pass \`offset\` ${from}.]`,
    ),
    isCut,
    state: "read",
    summary: summaryOf([
      `Excel file: \`${filePath}\`, ${
        isCut
          ? `${asked.offset === undefined ? "too long to show whole" : "part of it"}: ${rows.shown.toLocaleString("en-US")} of its ${rows.all.toLocaleString("en-US")} rows are below${asked.offset === undefined && sheets.length > 1 ? ", from the start of each sheet" : ""}`
          : `all of ${sheets.length === 1 ? "its one sheet" : `its ${sheets.length} sheets`}`
      }.`,
      isCut
        ? `${rows.shown < rows.all ? "Rows are missing below, so take" : "Some of what its cells have is missing below. Take"} no total, count, or "it isn't there" from this: work those out over the whole file in \`python\` (pandas, or openpyxl for formulas and colors).`
        : "",
      inventory([
        { count: seen.formulas, one: "formula" },
        { count: seen.comments, one: "comment" },
        {
          count: hidden.length,
          detail: hidden.map(({ name }) => `"${name}"`).join(", "),
          one: "hidden sheet",
        },
        { count: seen.hiddenRows, one: "hidden row" },
        { count: seen.hiddenColumns, one: "hidden column" },
        {
          count: seen.errors,
          many: "cells with an error",
          one: "cell with an error",
        },
        { count: seen.charts, one: "chart" },
        { count: seen.pictures, one: "picture" },
      ]),
      "Values are as the sheet shows them, rounded where it rounds.",
      seen.formulas > 0
        ? "To change a cell, load the `spreadsheet` skill first: the formulas keep their old results until `office recalc` works them out again."
        : "",
      seen.uncalculated > 0
        ? `${counted(seen.uncalculated, "formula has", "formulas have")} no saved result and ${seen.uncalculated === 1 ? "shows" : "show"} as "(not calculated)": for the results, run \`office recalc\` on a copy${job.officeNote} and read that.`
        : "",
      notShown(job, pkg, {
        media: "xl/media",
        pictures: seen.pictures,
        things: [],
      }),
      job.slides ? PAGES_IGNORED : "",
      unread(pkg),
    ]),
  };
}
