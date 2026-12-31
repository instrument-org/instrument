import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type PrintAskRecord } from "../../schemas/ask";
import { type PrintSettings } from "../../schemas/print-settings";
import { type PageFiles } from "../../types";
import { openedHostPath } from "../host-path";
import { sessionLayout } from "../session-layout";
import { shellPath } from "../shell-path";
import { pageFiles } from "../permissions/page-files";
import { reachedPath } from "../workspace-fs-layout";
import { workDir, writeOwnWorkFile } from "../work-dir";
import { withPageOfPdf } from "../pictures/page-of-pdf";
import {
  leftOutOfPage,
  type PreparedJob,
  prepare,
  type PrintFile,
  requirePrinting,
  settingsLine,
} from "./prepare";
import { type WorkspacePrinting } from "./workspace-printing";
import {
  cancelJob,
  finishedJobStates,
  printJobs,
  sendToPrinter,
} from "./printers";
import { newestWindowsJob, windowsJobId } from "./windows";

/**
 * What the print card's Print does on the computer that asked: sends the
 * job with the settings the card shows, then follows it until the printer
 * is done with it.
 */

/** How often a job is looked at while it prints. */
export const JOB_LOOK_MS = 2000;

/** The jobs the person canceled from a card, by ask, so the card's ending says so. */
const canceled = new Set<string>();

/** The settings the card changed, in the card's words, against what the agent asked. */
export function changedOnCard(
  asked: PrintSettings,
  sent: PrintSettings,
  printerLabel: string,
): string[] {
  const changed: string[] = [];
  if (sent.printer !== asked.printer) {
    changed.push(`printer ${printerLabel}`);
  }
  if ((sent.pages ?? "") !== (asked.pages ?? "")) {
    changed.push(sent.pages ? `pages ${sent.pages}` : "all pages");
  }
  if (sent.copies !== asked.copies) {
    changed.push(`${sent.copies} ${sent.copies === 1 ? "copy" : "copies"}`);
  }
  if (sent.sides !== asked.sides && sent.sides !== undefined) {
    changed.push(sent.sides === "one" ? "one-sided" : "two-sided");
  }
  return changed;
}

/** The PDF a print card sends, beside the agent's previews in the chat's work folder. */
export function cardPdfPath(chatId: ChatId, askId: string): string {
  return path.join(workDir(chatId), "print-preview", `card-${askId}.pdf`);
}

/**
 * The print card's file where it really is now, held to the rules of the
 * session that asked for it, with the folders those rules are of. Read again for each picture, PDF and job,
 * outside every sandbox: a link put at the file since the card opened is
 * followed only where the chat may read. Throws a refusal.
 */
export async function reachedPrintFile(
  chatId: ChatId,
  ask: Pick<PrintAskRecord, "askers" | "file">,
): Promise<PrintFile> {
  const layout = await sessionLayout({
    chatId,
    sessionId: ask.askers[0]?.sessionId,
  });
  const reached = reachedPath(layout, shellPath(ask.file), "read");
  if ("refusal" in reached) {
    throw new Error(`${ask.file}: Permission denied`);
  }
  return { file: reached.hostPath, layout };
}

/**
 * Makes the file's PDF with `settings` and sends it, answering the job and
 * its settings as one line.
 */
export async function sendPrint(
  chatId: ChatId,
  askId: string,
  source: PrintFile,
  settings: PrintSettings,
  printing: undefined | WorkspacePrinting,
): Promise<{ id: string; line: string; printerLabel: string }> {
  const { file, layout } = source;
  const prepared = await prepare(settings, source, printing);
  const pdf = cardPdfPath(chatId, askId);
  await writeOwnWorkFile(pdf, prepared.pdf);
  if (process.platform === "win32") {
    return {
      id: /\.html?$/i.test(file)
        ? await sendOnWindows(
            file,
            pageFiles(layout.rules),
            prepared,
            settings,
            printing,
          )
        : await withPageOfPdf(prepared.pdf, path.basename(pdf), (page) =>
            sendOnWindows(
              page,
              {
                mayNotRead: [],
                mayRead: [openedHostPath(path.dirname(page))],
              },
              prepared,
              settings,
              printing,
            ),
          ),
      line: settingsLine(prepared, settings),
      printerLabel: prepared.printer.label,
    };
  }
  const id = await sendToPrinter(pdf, {
    copies: settings.copies,
    ...(settings.pages ? { pages: settings.pages } : {}),
    ...(prepared.paper ? { paper: prepared.paper.name } : {}),
    printer: prepared.printer.name,
    ...(settings.sides ? { sides: settings.sides } : {}),
  });
  return {
    id,
    line: settingsLine(prepared, settings),
    printerLabel: prepared.printer.label,
  };
}

/**
 * Prints on Windows through Electron's own print, which lays each page on
 * the paper at its size, answering the job Windows lists for it. A page is
 * printed from its HTML file and a PDF from a page of its pages' pictures
 * (`withPageOfPdf`). A job Windows no longer lists by the time it is looked for has gone to
 * the printer whole, so it is named by when it went, and reads as printed.
 */
async function sendOnWindows(
  source: string,
  files: PageFiles,
  prepared: PreparedJob,
  settings: PrintSettings,
  printing: undefined | WorkspacePrinting,
): Promise<string> {
  const since = Date.now() - JOB_CLOCK_SLACK_MS;
  const { leftOut } = await requirePrinting(printing).printSilently({
    copies: settings.copies,
    file: source,
    files,
    ...(settings.pages ? { pages: settings.pages } : {}),
    ...(prepared.paper
      ? {
          paper: {
            height: prepared.paper.height,
            width: prepared.paper.width,
          },
        }
      : {}),
    printer: prepared.printer.name,
    ...(settings.sides ? { sides: settings.sides } : {}),
  });
  if (leftOut.length > 0) {
    throw new Error(leftOutOfPage(leftOut));
  }
  return (
    (await newestWindowsJob(prepared.printer.name, since).catch(
      () => undefined,
    )) ?? windowsJobId(prepared.printer.name, since)
  );
}

/** How far a job's time on Windows' clock may sit before the app's, read through PowerShell. */
const JOB_CLOCK_SLACK_MS = 2000;

/** How a job the printer is done with ended. */
export interface JobEnd {
  message?: string;
  result: "canceled" | "failed" | "printed";
}

/**
 * Waits until the printer is done with a job, then reads how CUPS ended it:
 * printed, canceled (from the card or anywhere else), or aborted, which
 * printed nothing whole. A job whose ending CUPS no longer reports reads as
 * printed. A look that fails, as one starting PowerShell on a busy computer
 * does, says nothing of the job, so it is looked for again. `wait` is the
 * pause between looks, which tests replace.
 */
export async function jobDone(
  askId: string,
  job: string,
  printer: string,
  wait: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, JOB_LOOK_MS)),
): Promise<JobEnd> {
  for (;;) {
    const jobs = await printJobs(printer).catch(() => undefined);
    const waiting = jobs?.some(
      (each) => each.id === job && each.state === "waiting",
    );
    if (waiting === false) {
      const fromCard = canceled.delete(askId);
      const ended = (
        await finishedJobStates(printer).catch(() => new Map<string, string>())
      ).get(job);
      if (fromCard || ended === "canceled") {
        return { result: "canceled" };
      }
      if (ended === "aborted") {
        return {
          message: "the printer stopped the job before it finished",
          result: "failed",
        };
      }
      return { result: "printed" };
    }
    await wait();
  }
}

/** Cancels a card's job while it prints; the card closes once the printer lets it go. */
export async function cancelPrint(askId: string, job: string): Promise<void> {
  canceled.add(askId);
  try {
    await cancelJob(job);
  } catch (error) {
    canceled.delete(askId);
    throw error;
  }
}
