import path from "node:path";
import { z } from "zod";

import { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";
import { ABOVE_REPLY_BOX } from "../screen-words";
import { recordPrint } from "../chat/asks";
import {
  inches,
  leftOutOfPage,
  pagePicturesOf,
  pickedPages,
  prepare,
  type PrintFile,
  settingsLine,
  shrinksWholePages,
  sizeName,
  SLACK,
} from "../printing/prepare";
import { describePrinter, listPrinters, printJobs } from "../printing/printers";
import { recordRaisedAsk } from "../shell-commands/raised-asks";
import { emptyOwnWorkFolder, workDir, writeOwnWorkFile } from "../work-dir";
import { type CapabilityContext, defineCapability, type Where } from "./define";

const NAME = PRINTERS_COMMAND.name;

/** Where the commands are: macOS and Windows, with the app behind the workspace. */
const WHERE: Where = {
  available: ({ printing }) => printing !== undefined,
  platforms: ["darwin", "win32"],
};

/** Pictures of the pages, at a size a model reads a label's text at. */
const PREVIEW_DPI = 100;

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

/** The file a call names to print, with the folders whose rules it was held to. */
async function printFile(
  ctx: CapabilityContext,
  named: string,
): Promise<PrintFile> {
  const file = await ctx.readableFile(named);
  if (ctx.layout === undefined) {
    throw new Error(`${named}: no folder rules here to print a page by.`);
  }
  return { file, layout: ctx.layout };
}

/** The folder a chat's print previews go in, in its work folder. */
function previewFolder(ctx: CapabilityContext): string {
  return path.join(workDir(ctx.chatId), "print-preview");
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
    const prepared = await prepare(
      options,
      await printFile(ctx, options.file),
      ctx.services.printing,
    );
    const pictures = await pagePicturesOf(prepared.pdf, PREVIEW_DPI);
    const folder = previewFolder(ctx);
    await emptyOwnWorkFolder(folder);
    const base = path.basename(options.file).replace(/\.[^.]+$/, "");
    const pdf = path.join(folder, `${base}.pdf`);
    await writeOwnWorkFile(pdf, prepared.pdf);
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
          shrinksWholePages()
            ? `page ${clipped + 1} has something in the margins ${prepared.printer.label} can't print in; scaled to fit, it still prints, smaller.`
            : `page ${clipped + 1} has something in the margins ${prepared.printer.label} can't print in (${inches(Math.min(margins.left, margins.top))} from the edge); what is there won't print.`,
        );
      }
    }
    const pages = await Promise.all(
      pictures.map(async (page, index) => {
        const picture = path.join(folder, `page-${index + 1}.png`);
        await writeOwnWorkFile(picture, page.png);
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
  output: z.string(),
  async run(options, ctx) {
    const source = await printFile(ctx, options.file);
    // Made now, so a file that can't print says so to the agent rather than on the card.
    const prepared = await prepare(options, source, ctx.services.printing);
    // On Windows the page itself prints, and doesn't with a file missing.
    if (process.platform === "win32" && prepared.leftOut.length > 0) {
      throw new Error(leftOutOfPage(prepared.leftOut));
    }
    const askId = await recordPrint(ctx.asker, {
      file: source.file,
      pageCount: prepared.sizes.length,
      settings: {
        copies: options.copies,
        ...(options.fit ? { fit: options.fit } : {}),
        ...(options.pages ? { pages: options.pages } : {}),
        ...(prepared.paper ? { paper: prepared.paper.name } : {}),
        printer: prepared.printer.name,
        ...(options.sides ? { sides: options.sides } : {}),
      },
    });
    recordRaisedAsk(askId);
    return [
      `Nothing printed yet. The user now sees a print card ${ABOVE_REPLY_BOX} with a picture of each page and these settings: ${settingsLine(prepared, options)}. They can change them there, then Print or Don't print. Your turn ends here; their answer wakes you with what printed.`,
      ...prepared.notes.map((note) => `  ${note}`),
    ].join("\n");
  },
  summary:
    "Puts up a card for the user to print a PDF or HTML page with the same settings preview takes; preview it first. The user presses Print on the card, your turn ends, and their answer wakes you. Only when the user asked for paper.",
  surfaces: {
    cli: { help: "", positional: ["file"], words: ["printers", "print"] },
  },
  text: (said) => said,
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
