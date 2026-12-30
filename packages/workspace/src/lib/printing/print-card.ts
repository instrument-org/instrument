import { type ChatId } from "../../schemas/chat-id";
import { type PrintSettings } from "../../schemas/print-settings";
import { writeOwnWorkFile } from "../work-dir";
import { cardPdfPath } from "./print-job";
import { type WorkspacePrinting } from "./workspace-printing";
import { pagePicturesOf, prepare, type PrintFile, sizeName } from "./prepare";
import { describePrinter, listPrinters } from "./printers";

/**
 * What the print card shows of a job before Print: a picture of each page
 * as it goes to the printer, the printer's state and what it can do, and
 * the printers to choose from.
 */

/** Pictures small enough for the card's strip, sharp enough to tell pages apart. */
const CARD_DPI = 40;

/** The most pages the card draws; past it the strip says how many more. */
const CARD_PAGE_LIMIT = 60;

/** A page picture for the card, with the page's size. */
export interface CardPage {
  /** A `data:` URL of the PNG. */
  picture: string;
  size: string;
}

/**
 * The card's pictures of `file` as it prints on `settings.printer` with its
 * paper and fit (which page and copy settings leave unchanged), and that
 * printer's state.
 */
export async function printCardPreview(
  file: PrintFile,
  settings: Pick<PrintSettings, "fit" | "paper" | "printer">,
  printing: undefined | WorkspacePrinting,
): Promise<{
  pageCount: number;
  pages: CardPage[];
  printer: {
    accepting: boolean;
    label: string;
    name: string;
    reasons: string[];
    sides: string[];
    state: string;
  };
}> {
  const prepared = await prepare({ ...settings, copies: 1 }, file, printing);
  const pictures = await pagePicturesOf(prepared.pdf, CARD_DPI);
  const { printer } = prepared;
  return {
    pageCount: pictures.length,
    pages: pictures.slice(0, CARD_PAGE_LIMIT).map((page) => ({
      picture: `data:image/png;base64,${Buffer.from(page.png).toString("base64")}`,
      size: sizeName(page),
    })),
    printer: {
      accepting: printer.accepting,
      label: printer.label,
      name: printer.name,
      reasons: printer.reasons,
      sides: printer.sides,
      state: printer.state,
    },
  };
}

/** Every printer on this computer for the card's menu, the default first, with its state. */
export async function printersForCard(): Promise<
  {
    accepting: boolean;
    isDefault: boolean;
    label: string;
    name: string;
    state: string;
  }[]
> {
  return (await listPrinters()).map((printer) => ({
    accepting: printer.accepting,
    isDefault: printer.isDefault,
    label: printer.label,
    name: printer.name,
    state: printer.state,
  }));
}

/** What a printer reports about itself now, for a card whose job is printing. */
export async function printerNow(name: string): Promise<{
  accepting: boolean;
  label: string;
  reasons: string[];
  state: string;
}> {
  const printer = await describePrinter(name);
  return {
    accepting: printer.accepting,
    label: printer.label,
    reasons: printer.reasons,
    state: printer.state,
  };
}

/** Writes the PDF the card would send, for the system Print dialog, answering its path. */
export async function printCardPdf(
  chatId: ChatId,
  askId: string,
  file: PrintFile,
  settings: PrintSettings,
  printing: undefined | WorkspacePrinting,
): Promise<string> {
  const prepared = await prepare(settings, file, printing);
  const pdf = cardPdfPath(chatId, askId);
  await writeOwnWorkFile(pdf, prepared.pdf);
  return pdf;
}
