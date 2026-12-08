import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";
import { type Box, type Paper, type Sides } from "../printing/cups";
import { fitToPrintableArea, pageSizes } from "../printing/fit-printable-area";
import {
  describePrinter,
  listPrinters,
  type PrinterDetail,
  printJobs,
  sendToPrinter,
} from "../printing/printers";
import { workDir } from "../work-dir";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { type CapabilityContext, defineCapability, type Where } from "./define";

const NAME = PRINTERS_COMMAND.name;

/** Where the commands are: macOS, with the app behind the workspace. */
const WHERE: Where = {
  available: () => printingBridge() !== undefined,
  platforms: ["darwin"],
};

/** Pictures of the pages, at a size a model reads a label's text at. */
const PREVIEW_DPI = 100;

/** Points per inch, for saying margins as a person measures them. */
const POINTS = 72;

/** Half a millimeter, the slack a page size or a margin is compared with. */
const SLACK = 1.42;

const PrinterField = z
  .string()
  .optional()
  .meta({
    description: `The printer's name, as ${NAME} list gives it; the default printer when left out.`,
  });

/** What a job is set to, shared by preview and print so the two send the same pages. */
const JobFields = {
  copies: z.coerce.number().int().min(1).max(100).default(1).meta({
    description: "Copies of each page.",
  }),
  file: z.string({ error: "which file? A PDF or an HTML page." }).meta({
    description: "The PDF or HTML page to print.",
  }),
  fit: z.enum(["printable-area", "none"]).optional().meta({
    description:
      "printable-area cuts each page to what the printer can print, so it prints at true size; none sends the page whole and the printer shrinks it to fit. printable-area when the printer says what that is and the page is its paper's size.",
  }),
  pages: z
    .string()
    .regex(/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/, "--pages takes 1, 1-3 or 1,3-4.")
    .optional()
    .meta({
      description: "Which pages, as 1, 1-3 or 1,3-4; all when left out.",
    }),
  paper: z.string().optional().meta({
    description:
      "The paper, as the printer names it (Letter, A4); the printer's default when left out.",
  }),
  printer: PrinterField,
  sides: z.enum(["one", "long", "short"]).optional().meta({
    description:
      "one-sided, or two-sided flipped on the long or short edge; the printer's default when left out.",
  }),
};

const JobInput = z.object(JobFields);
type JobOptions = z.output<typeof JobInput>;

/** The PDF a job sends, built the same way for a preview and a print. */
interface PreparedJob {
  fitted: boolean;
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
function printingBridge() {
  if (!hasWorkspaceConfig()) {
    return undefined;
  }
  const config = getWorkspaceConfig();
  return "printing" in config ? config.printing : undefined;
}

function printing() {
  const bridge = printingBridge();
  if (!bridge) {
    throw new Error(`${NAME} needs the app.`);
  }
  return bridge;
}

function inches(points: number): string {
  return `${(points / POINTS).toFixed(2)} in`;
}

function sizeName(size: { height: number; width: number }): string {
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

async function prepare(
  options: JobOptions,
  ctx: CapabilityContext,
): Promise<PreparedJob> {
  const file = await ctx.readableFile(options.file);
  const extension = path.extname(file).toLowerCase();
  const source =
    extension === ".pdf"
      ? new Uint8Array(await fs.readFile(file))
      : extension === ".html" || extension === ".htm"
        ? await printing().pdfOfPage(file)
        : undefined;
  if (!source) {
    throw new Error(
      `${options.file}: ${NAME} prints a PDF or an HTML page. Make one from it first.`,
    );
  }
  const printer = await describePrinter(options.printer);
  const notes: string[] = [];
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
  const wantsFit =
    options.fit ?? (allPaperSized && area ? "printable-area" : "none");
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
  } else if (paper?.printable && wantsFit === "none") {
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
    ...(margins ? { margins } : {}),
    notes,
    ...(paper ? { paper } : {}),
    pdf,
    printer,
    sizes,
  };
}

/** The pages a `--pages` range picks, 1-based, out of `count`. */
function pickedPages(pages: string | undefined, count: number): Set<number> {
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

/** The folder a chat's print previews go in, in its work folder. */
function previewFolder(ctx: CapabilityContext): string {
  return path.join(workDir(ctx.chatId), "print-preview");
}

function settingsLine(prepared: PreparedJob, options: JobOptions): string {
  const sides = options.sides ?? prepared.printer.defaultSides ?? "one";
  return [
    prepared.printer.label,
    prepared.paper?.name ?? "paper unknown",
    `${options.copies} ${options.copies === 1 ? "copy" : "copies"}`,
    sides === "one" ? "one-sided" : `two-sided (${sides} edge)`,
    prepared.fitted ? "true size" : "scaled to fit",
  ].join(" · ");
}

const PrinterLine = z.object({
  default: z.boolean(),
  label: z.string(),
  location: z.string().optional(),
  name: z.string(),
  state: z.string(),
});

export const printersList = defineCapability({
  input: z.object({}),
  name: "printers.list",
  output: z.array(PrinterLine),
  async run() {
    return (await listPrinters()).map((printer) => ({
      default: printer.isDefault,
      label: printer.label,
      ...(printer.location ? { location: printer.location } : {}),
      name: printer.name,
      state: printer.accepting
        ? printer.state
        : `${printer.state}, not accepting jobs`,
    }));
  },
  summary: "This computer's printers, the default first, with their state.",
  surfaces: { cli: { help: "", words: ["printers", "list"] }, script: {} },
  text: (printers) =>
    printers.length === 0
      ? "No printers are set up on this computer."
      : printers
          .map(
            (printer) =>
              `${printer.name}  ${printer.label}${printer.default ? "  default" : ""} · ${printer.state}${printer.location ? `\n  ${printer.location}` : ""}`,
          )
          .join("\n"),
  where: WHERE,
});

const ShownPrinter = z.object({
  color: z.boolean().optional(),
  defaultPaper: z.string().optional(),
  defaultSides: z.string().optional(),
  label: z.string(),
  name: z.string(),
  papers: z.array(
    z.object({
      margins: z
        .object({
          bottom: z.number(),
          left: z.number(),
          right: z.number(),
          top: z.number(),
        })
        .optional(),
      name: z.string(),
      size: z.string(),
    }),
  ),
  reasons: z.array(z.string()),
  sides: z.array(z.string()),
  state: z.string(),
});

export const printersShow = defineCapability({
  input: z.object({ printer: PrinterField }),
  name: "printers.show",
  output: ShownPrinter,
  async run({ printer }) {
    const shown = await describePrinter(printer);
    return {
      ...(shown.color === undefined ? {} : { color: shown.color }),
      ...(shown.defaultPaper ? { defaultPaper: shown.defaultPaper } : {}),
      ...(shown.defaultSides ? { defaultSides: shown.defaultSides } : {}),
      label: shown.label,
      name: shown.name,
      papers: shown.papers.map((paper) => ({
        ...(paper.printable
          ? {
              margins: {
                bottom: paper.printable.bottom,
                left: paper.printable.left,
                right: paper.width - paper.printable.right,
                top: paper.height - paper.printable.top,
              },
            }
          : {}),
        name: paper.name,
        size: sizeName(paper),
      })),
      reasons: shown.reasons,
      sides: shown.sides,
      state: shown.accepting
        ? shown.state
        : `${shown.state}, not accepting jobs`,
    };
  },
  summary:
    "One printer: its state, color, two-sided printing, paper sizes, and the margins on each paper it can't print in.",
  surfaces: {
    cli: { help: "", positional: ["printer"], words: ["printers", "show"] },
    script: { positional: ["printer"] },
  },
  text: (printer) =>
    [
      `${printer.label} (${printer.name})`,
      `state:    ${printer.state}${printer.reasons.length > 0 ? ` (${printer.reasons.join(", ")})` : ""}`,
      `color:    ${printer.color === undefined ? "unknown" : printer.color ? "color" : "black and white only"}`,
      `2-sided:  ${printer.sides
        .map((sides) =>
          sides === printer.defaultSides ? `${sides} (default)` : sides,
        )
        .join(" | ")}`,
      printer.papers.length === 0 ? "paper:    unknown" : "paper:",
      ...printer.papers.map(
        (paper) =>
          `  ${paper.name}${paper.name === printer.defaultPaper ? " (default)" : ""}  ${paper.size}${paper.margins ? `, unprintable margins ${inches(paper.margins.left)} left, ${inches(paper.margins.top)} top, ${inches(paper.margins.right)} right, ${inches(paper.margins.bottom)} bottom` : ""}`,
      ),
    ].join("\n"),
  where: WHERE,
});

const Previewed = z.object({
  notes: z.array(z.string()),
  pages: z.array(
    z.object({
      picture: z.string(),
      prints: z.boolean(),
      size: z.string(),
    }),
  ),
  pdf: z.string(),
  settings: z.string(),
});

export const printersPreview = defineCapability({
  input: JobInput,
  name: "printers.preview",
  output: Previewed,
  async run(options, ctx) {
    const prepared = await prepare(options, ctx);
    const pictures = await printing().pagePictures(prepared.pdf, PREVIEW_DPI);
    const folder = previewFolder(ctx);
    await fs.rm(folder, { force: true, recursive: true });
    await fs.mkdir(folder, { recursive: true });
    const base = path.basename(options.file).replace(/\.[^.]+$/, "");
    const pdf = path.join(folder, `${base}.pdf`);
    await fs.writeFile(pdf, prepared.pdf);
    const picked = pickedPages(options.pages, pictures.length);
    const notes = [...prepared.notes];
    if (
      pictures.some((page) => page.color) &&
      prepared.printer.color === false
    ) {
      notes.push(
        `the pages have color; ${prepared.printer.label} prints it in gray.`,
      );
    }
    if (!prepared.fitted && prepared.margins && prepared.paper) {
      const { margins, paper } = prepared;
      const clipped = pictures.findIndex(
        (page) =>
          page.ink !== undefined &&
          (page.ink.left < margins.left - SLACK ||
            page.ink.top < margins.top - SLACK ||
            page.ink.right > paper.width - margins.right + SLACK ||
            page.ink.bottom > paper.height - margins.bottom + SLACK),
      );
      if (clipped >= 0) {
        notes.push(
          `page ${clipped + 1} has something in the margins ${prepared.printer.label} can't print in; scaled to fit, it still prints, smaller.`,
        );
      }
    }
    const pages = await Promise.all(
      pictures.map(async (page, index) => {
        const picture = path.join(folder, `page-${index + 1}.png`);
        await fs.writeFile(picture, page.png);
        return {
          picture: path.relative(workDir(ctx.chatId), picture),
          prints: picked.has(index + 1),
          size: sizeName(page),
        };
      }),
    );
    if (prepared.fitted && prepared.margins) {
      const { margins } = prepared;
      const cut = pictures.findIndex(
        (page) =>
          page.ink !== undefined &&
          (page.ink.left < -SLACK ||
            page.ink.top < -SLACK ||
            page.ink.right > page.width + SLACK ||
            page.ink.bottom > page.height + SLACK),
      );
      // The pictures are of the cut pages, so ink past them is not drawn; a
      // page whose drawing reaches its edge lost something to the cut.
      const reaches = pictures.findIndex(
        (page) =>
          page.ink !== undefined &&
          (page.ink.left <= 0.5 ||
            page.ink.top <= 0.5 ||
            page.ink.right >= page.width - 0.5 ||
            page.ink.bottom >= page.height - 0.5),
      );
      if (cut >= 0 || reaches >= 0) {
        notes.push(
          `page ${(cut >= 0 ? cut : reaches) + 1} reaches into the ${inches(Math.min(margins.left, margins.top))} margin the printer can't print in; what is there won't print.`,
        );
      }
    }
    return {
      notes,
      pages,
      pdf: path.relative(workDir(ctx.chatId), pdf),
      settings: settingsLine(prepared, options),
    };
  },
  summary:
    "What a print would send, without printing: the settings, a picture of every page as it goes to the printer, and notes on what would come out differently from the file. Read the pictures before printing.",
  surfaces: {
    cli: { help: "", positional: ["file"], words: ["printers", "preview"] },
    script: { positional: ["file"] },
  },
  text: (preview) =>
    [
      `printing: ${preview.settings}`,
      `pages:    ${preview.pages.filter((page) => page.prints).length} of ${preview.pages.length}`,
      ...preview.pages.map(
        (page, index) =>
          `  ${index + 1}  ${page.picture}  ${page.size}${page.prints ? "" : "  (not printed)"}`,
      ),
      `pdf sent: ${preview.pdf}`,
      ...(preview.notes.length > 0
        ? ["notes:", ...preview.notes.map((note) => `  ${note}`)]
        : []),
    ].join("\n"),
  where: WHERE,
});

export const printersPrint = defineCapability({
  input: JobInput,
  name: "printers.print",
  output: z.object({
    job: z.string(),
    notes: z.array(z.string()),
    settings: z.string(),
  }),
  async run(options, ctx) {
    const prepared = await prepare(options, ctx);
    const folder = previewFolder(ctx);
    await fs.mkdir(folder, { recursive: true });
    const pdf = path.join(folder, "printed.pdf");
    await fs.writeFile(pdf, prepared.pdf);
    const job = await sendToPrinter(pdf, {
      copies: options.copies,
      ...(options.pages ? { pages: options.pages } : {}),
      ...(prepared.paper ? { paper: prepared.paper.name } : {}),
      printer: prepared.printer.name,
      ...(options.sides ? { sides: options.sides satisfies Sides } : {}),
    });
    return {
      job,
      notes: prepared.notes,
      settings: settingsLine(prepared, options),
    };
  },
  summary:
    "Prints a PDF or HTML page with the same settings preview takes, and answers the job; preview it first. Only when the user asked for paper.",
  surfaces: {
    cli: { help: "", positional: ["file"], words: ["printers", "print"] },
    script: { positional: ["file"] },
  },
  text: (printed) =>
    [
      `sent: ${printed.job} · ${printed.settings}`,
      ...printed.notes.map((note) => `  ${note}`),
      `${NAME} jobs says when it has printed.`,
    ].join("\n"),
  where: {
    ...WHERE,
    roleRefusal:
      "only the chat prints. Say in your report what to print and with which settings.",
    roles: ["chat"],
  },
});

export const printersJobs = defineCapability({
  input: z.object({ printer: PrinterField }),
  name: "printers.jobs",
  output: z.array(
    z.object({ at: z.string(), id: z.string(), state: z.string() }),
  ),
  async run({ printer }) {
    return (await printJobs(printer)).map((job) => ({
      at: job.at,
      id: job.id,
      state: job.state === "waiting" ? "waiting to print" : "printed",
    }));
  },
  summary:
    "Jobs waiting to print, then the last ones that printed, for one printer or all.",
  surfaces: {
    cli: { help: "", positional: ["printer"], words: ["printers", "jobs"] },
    script: { positional: ["printer"] },
  },
  text: (jobs) =>
    jobs.length === 0
      ? "No print jobs."
      : jobs.map((job) => `${job.id}  ${job.state}  ${job.at}`).join("\n"),
  where: WHERE,
});
