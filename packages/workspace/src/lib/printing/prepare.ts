import path from "node:path";

import { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";
import { pdfiumWasmPath } from "../pictures/pdfium-wasm";
import { runPictureJob } from "../pictures/run-job";
import { readReachedFile } from "../reached-fs";
import { pageFiles } from "../permissions/page-files";
import { shellPath } from "../shell-path";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import {
  type ReachedPath,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import { type Box, type Paper, type Sides } from "./cups";
import { fitToPrintableArea, pageSizes } from "./fit-printable-area";
import { describePrinter, type PrinterDetail } from "./printers";

/**
 * The PDF a print sends, made the same way for `instrument printers
 * preview`, the print card's pictures and the job Print sends: the file as
 * Chromium prints it, cut to what the printer prints on when its pages are
 * the paper's size and the system would shrink them, so it prints at true
 * size.
 */

const NAME = PRINTERS_COMMAND.name;

/** Points per inch, for saying margins as a person measures them. */
const POINTS = 72;

/** Half a millimeter, the slack a page size or a margin is compared with. */
export const SLACK = 1.42;

/** What a job is set to; the printer's default printer, paper and sides where absent. */
export interface JobSettings {
  copies: number;
  fit?: "printable-area" | "none";
  pages?: string;
  paper?: string;
  printer?: string;
  sides?: Sides;
}

/** A file to print, and the folders of the chat that asked, whose rules say what its page may load. */
export interface PrintFile {
  file: ReachedPath;
  layout: Pick<WorkspaceFsLayout, "rules">;
}

/** The PDF a job sends, built the same way for a preview and a print. */
export interface PreparedJob {
  fitted: boolean;
  /** The files the page asked for that the chat may not read, which are not on it. */
  leftOut: string[];
  /** Whether its pages print at their size: cut to fit on macOS, as they are on Windows. */
  trueSize: boolean;
  margins?: Box;
  notes: string[];
  paper?: Paper;
  pdf: Uint8Array;
  printer: PrinterDetail;
  /** The page sizes of the file as given, before any cut. */
  sizes: { height: number; width: number }[];
}

/**
 * The app's side of printing, where the config has it: the bash worker's
 * config leaves it out (the `instrument` command runs on the main thread,
 * where it is), and reading a key the worker's config lacks throws.
 */
export function printingBridge() {
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const config = getWorkspaceConfig();
  return "printing" in config ? config.printing : undefined;
}

/**
 * Each page of a PDF as a PNG at `dpi`, with its size in points, whether
 * anything on it is in color, and the box around everything drawn on it
 * (`pagePictures`), drawn by PDFium in the picture worker.
 */
export function pagePicturesOf(pdf: Uint8Array, dpi: number) {
  return runPictureJob("pages", { dpi, pdf, wasmPath: pdfiumWasmPath() });
}

export function printing() {
  const bridge = printingBridge();
  if (!bridge) {
    throw new Error(`${NAME} needs the app.`);
  }
  return bridge;
}

/**
 * Whether the system shrinks a whole page into the part of the paper the
 * printer prints on, which cutting the page to that part undoes: CUPS on
 * macOS does. Electron's own print on Windows lays a page on the paper at
 * its size and loses only what falls in the margins, so nothing is cut.
 */
export function shrinksWholePages(): boolean {
  return process.platform !== "win32";
}

export function inches(points: number): string {
  return `${(points / POINTS).toFixed(2)} in`;
}

export function sizeName(size: { height: number; width: number }): string {
  return `${inches(size.width)} × ${inches(size.height)}`;
}

function sameSize(
  a: { height: number; width: number },
  b: { height: number; width: number },
): boolean {
  return (
    Math.abs(a.width - b.width) <= SLACK &&
    Math.abs(a.height - b.height) <= SLACK
  );
}

export async function prepare(
  options: JobSettings,
  { file, layout }: PrintFile,
): Promise<PreparedJob> {
  const extension = path.extname(file).toLowerCase();
  const { leftOut, pdf: source } =
    extension === ".pdf"
      ? { leftOut: [], pdf: new Uint8Array(await readReachedFile(file)) }
      : extension === ".html" || extension === ".htm"
        ? await printing().pdfOfPage(file, pageFiles(layout.rules))
        : { leftOut: [], pdf: undefined };
  if (!source) {
    throw new Error(
      `${file}: ${NAME} prints a PDF or an HTML page. Make one from it first.`,
    );
  }
  const printer = await describePrinter(options.printer);
  const notes: string[] = [];
  if (leftOut.length > 0) {
    notes.push(
      `left out of the page, as files you can't read: ${leftOut.map((each) => JSON.stringify(shellPath(each))).join(", ")}. Ask for their folder, or use copies you can read.`,
    );
  }
  const paperName = options.paper ?? printer.defaultPaper;
  const paper =
    printer.papers.find(
      (each) => each.name.toLowerCase() === paperName?.toLowerCase(),
    ) ?? (options.paper ? undefined : printer.papers[0]);
  if (options.paper && !paper && printer.papers.length > 0) {
    throw new Error(
      `${printer.label} has no paper named ${options.paper}; it has ${printer.papers.map((each) => each.name).join(", ")}.`,
    );
  }
  const sizes = pageSizes(source);
  const allPaperSized =
    paper !== undefined &&
    sizes.length > 0 &&
    sizes.every((size) => sameSize(size, paper));
  if (paper && sizes.length > 0 && !allPaperSized) {
    const odd = sizes.find((size) => !sameSize(size, paper));
    if (odd) {
      notes.push(
        `a page is ${sizeName(odd)}, not ${paper.name} (${sizeName(paper)}): the printer scales it to fit, so nothing on it prints at true size.`,
      );
    }
  }
  const area = paper?.printable;
  const wantsFit = shrinksWholePages()
    ? (options.fit ?? (allPaperSized && area ? "printable-area" : "none"))
    : "none";
  let pdf = source;
  let fitted = false;
  if (wantsFit === "printable-area") {
    if (area) {
      try {
        pdf = fitToPrintableArea(source, area);
        fitted = true;
      } catch (error) {
        notes.push(
          `couldn't cut the pages to the printable area (${error instanceof Error ? error.message : String(error)}), so the printer shrinks them slightly to fit.`,
        );
      }
    } else {
      notes.push(
        `${printer.label} doesn't say what part of the paper it prints on, so the page goes whole and the printer may shrink it slightly.`,
      );
    }
  }
  const margins =
    paper?.printable === undefined
      ? undefined
      : {
          bottom: paper.printable.bottom,
          left: paper.printable.left,
          right: paper.width - paper.printable.right,
          top: paper.height - paper.printable.top,
        };
  if (fitted && margins) {
    notes.push(
      `pages cut to what ${printer.label} prints on (${inches(margins.left)} left, ${inches(margins.top)} top, ${inches(margins.right)} right, ${inches(margins.bottom)} bottom), so they print at true size; anything in those margins doesn't print.`,
    );
  } else if (paper?.printable && wantsFit === "none" && shrinksWholePages()) {
    const scale = Math.min(
      (paper.printable.right - paper.printable.left) / paper.width,
      (paper.printable.top - paper.printable.bottom) / paper.height,
    );
    notes.push(
      `sent whole: ${printer.label} shrinks each page to about ${Math.round(scale * 1000) / 10}% to fit what it prints on.`,
    );
  }
  if (
    !options.sides &&
    printer.defaultSides &&
    printer.defaultSides !== "one"
  ) {
    notes.push(
      `${printer.label} prints two-sided unless told otherwise; --sides one prints one side only.`,
    );
  }
  if (
    options.sides &&
    options.sides !== "one" &&
    !printer.sides.includes(options.sides)
  ) {
    notes.push(`${printer.label} can't print two-sided.`);
  }
  if (printer.state === "stopped" || !printer.accepting) {
    notes.push(
      `${printer.label} is stopped${printer.detail ? `: ${printer.detail}` : ""}.`,
    );
  }
  if (printer.reasons.length > 0) {
    notes.push(`${printer.label} reports ${printer.reasons.join(", ")}.`);
  }
  return {
    fitted,
    leftOut,
    trueSize: fitted || (allPaperSized && !shrinksWholePages()),
    ...(margins ? { margins } : {}),
    notes,
    ...(paper ? { paper } : {}),
    pdf,
    printer,
    sizes,
  };
}

/** The pages a `--pages` range picks, 1-based, out of `count`. */
export function pickedPages(
  pages: string | undefined,
  count: number,
): Set<number> {
  if (!pages) {
    return new Set(Array.from({ length: count }, (_, index) => index + 1));
  }
  const picked = new Set<number>();
  for (const part of pages.split(",")) {
    const [from = 0, to = from] = part.split("-").map(Number);
    for (let page = from; page <= Math.min(to, count); page++) picked.add(page);
  }
  return picked;
}

/** Why a page asking for files its chat may not read did not go to the printer, as the agent and the card's note read it. */
export function leftOutOfPage(leftOut: readonly string[]): string {
  return `The page uses files this chat can’t open: ${leftOut.join(", ")}`;
}

/** A job's settings as one line, as the agent and the card's note read them. */
export function settingsLine(
  prepared: PreparedJob,
  options: Pick<JobSettings, "copies" | "sides">,
): string {
  const sides = options.sides ?? prepared.printer.defaultSides ?? "one";
  return [
    prepared.printer.label,
    prepared.paper?.name ?? "paper unknown",
    `${options.copies} ${options.copies === 1 ? "copy" : "copies"}`,
    sides === "one" ? "one-sided" : `two-sided (${sides} edge)`,
    prepared.trueSize ? "true size" : "scaled to fit",
  ].join(" · ");
}
