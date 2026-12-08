import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type PrintSettings } from "../../schemas/print-settings";
import { workDir } from "../work-dir";
import { prepare, settingsLine } from "./prepare";
import { cancelJob, printJobs, sendToPrinter } from "./printers";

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
 * Makes the file's PDF with `settings` and sends it, answering the job and
 * its settings as one line.
 */
export async function sendPrint(
  chatId: ChatId,
  askId: string,
  file: string,
  settings: PrintSettings,
): Promise<{ id: string; line: string; printerLabel: string }> {
  const prepared = await prepare(settings, file);
  const pdf = cardPdfPath(chatId, askId);
  await fs.mkdir(path.dirname(pdf), { recursive: true });
  await fs.writeFile(pdf, prepared.pdf);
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
 * Waits until the printer is done with a job: printed, or canceled from the
 * card. `wait` is the pause between looks, which tests replace.
 */
export async function jobDone(
  askId: string,
  job: string,
  printer: string,
  wait: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, JOB_LOOK_MS)),
): Promise<"canceled" | "printed"> {
  for (;;) {
    const jobs = await printJobs(printer);
    const waiting = jobs.some(
      (each) => each.id === job && each.state === "waiting",
    );
    if (!waiting) {
      const wasCanceled = canceled.delete(askId);
      return wasCanceled ? "canceled" : "printed";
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
