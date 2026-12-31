import { execa } from "execa";
import { z } from "zod";

import { powershellLiteral } from "../permissions/run-as-admin";
import { windowsPowerShell } from "../windows-system-program";
import { type Job, type Paper, type QueueState, type Sides } from "./cups";

/**
 * This computer's printers as Windows knows them, read through the
 * PowerShell and .NET Windows ships with: `Get-Printer` for the queues and
 * their state, .NET's `PrinterSettings` for paper sizes, two-sided printing
 * and the part of each paper the printer prints on, and `Get-PrintJob` for
 * jobs. Parsing is kept apart from running PowerShell so it is tested on
 * recorded output. Printing itself is Electron's, in the app.
 */

const TIMEOUT_MS = 20_000;

/** .NET measures paper in hundredths of an inch; the commands speak points. */
const POINTS_PER_HUNDREDTH = 0.72;

/** PowerShell's `-EncodedCommand` form of a script: UTF-16LE in base64. */
function encoded(script: string): string {
  return Buffer.from(script, "utf16le").toString("base64");
}

/** Runs a script whose output is JSON, written as UTF-8 so a printer's name in any language survives. */
async function runScript(script: string): Promise<string> {
  const result = await execa(
    windowsPowerShell(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encoded(
        `[Console]::OutputEncoding = [Text.Encoding]::UTF8\n$ErrorActionPreference = 'Stop'\n${script}`,
      ),
    ],
    { reject: false, stdin: "ignore", timeout: TIMEOUT_MS, windowsHide: true },
  );
  if (result.exitCode !== 0) {
    throw new Error(
      `PowerShell failed: ${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout;
}

/** ConvertTo-Json writes a lone item as an object rather than a list of one, and nothing as nothing. */
function listOf(json: string): unknown[] {
  const text = json.trim();
  if (!text) {
    return [];
  }
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

const ListedSchema = z.object({
  isDefault: z.boolean(),
  location: z.string().nullish(),
  name: z.string(),
  port: z.string().nullish(),
  status: z.string().nullish(),
});

/**
 * Printers that ask where to save a file (Microsoft Print to PDF, the XPS
 * writer), fax, or hand the page to an app (OneNote): none puts the page on
 * paper, and a silent print to one that asks waits on a dialog.
 */
function putsOnPaper(port: string | null | undefined): boolean {
  return !/^(?:PORTPROMPT:|SHRFAX:)$|OneNote/i.test(port ?? "");
}

/**
 * `Get-Printer`'s status in the words the `printers` commands use: its
 * state, and what it reports past that in IPP's words (`media-empty`), the
 * words the print card reads on macOS too.
 */
export function windowsStatus(status: string | null | undefined): {
  reasons: string[];
  state: QueueState["state"];
} {
  const flags = (status ?? "")
    .split(",")
    .map((flag) => flag.trim())
    .filter((flag) => flag && flag !== "Normal");
  const reasons = flags.flatMap((flag) => {
    const reason = REASONS[flag];
    return reason === undefined ? [] : [reason];
  });
  // An error comes with what to fix (out of paper), which the reasons say;
  // the job waits and prints once it is fixed, as a stopped queue's would not.
  const state = flags.some((flag) =>
    ["NotAvailable", "Offline", "Paused"].includes(flag),
  )
    ? "stopped"
    : flags.some((flag) => ["Busy", "Printing", "Processing"].includes(flag))
      ? "printing"
      : "idle";
  return { reasons, state };
}

const REASONS: Record<string, string> = {
  DoorOpen: "door-open",
  NoToner: "toner-empty",
  Offline: "offline-report",
  OutputBinFull: "output-area-full",
  PaperJam: "media-jam",
  PaperOut: "media-empty",
  PaperProblem: "media-needed",
  TonerLow: "toner-low",
  UserIntervention: "other",
};

/** A printer as the list gives it, in the shape `listPrinters` answers. */
export interface WindowsPrinterSummary extends QueueState {
  accepting: boolean;
  isDefault: boolean;
  label: string;
  location?: string;
  reasons: string[];
}

/** The script's list of printers, the ones that print on paper. */
export function parseWindowsPrinters(json: string): WindowsPrinterSummary[] {
  return ListedSchema.array()
    .parse(listOf(json))
    .filter((printer) => putsOnPaper(printer.port))
    .map((printer) => {
      const { reasons, state } = windowsStatus(printer.status);
      return {
        accepting: true,
        isDefault: printer.isDefault,
        label: printer.name,
        ...(printer.location ? { location: printer.location } : {}),
        name: printer.name,
        reasons,
        state,
      };
    });
}

const LIST_SCRIPT = String.raw`Add-Type -AssemblyName System.Drawing
$default = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
ConvertTo-Json -Compress @(Get-Printer | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; status = [string]$_.PrinterStatus; port = $_.PortName; location = $_.Location; isDefault = ($_.Name -eq $default) }
})`;

/** Every printer that prints on paper, the default first. */
export async function listWindowsPrinters(): Promise<WindowsPrinterSummary[]> {
  return parseWindowsPrinters(await runScript(LIST_SCRIPT)).toSorted(
    (a, b) => Number(b.isDefault) - Number(a.isDefault),
  );
}

const ShownSchema = z.object({
  canDuplex: z.boolean(),
  defaultPaper: z.string().nullish(),
  duplex: z.string().nullish(),
  papers: z.array(
    z.object({
      h: z.number(),
      height: z.number(),
      name: z.string(),
      w: z.number(),
      width: z.number(),
      x: z.number(),
      y: z.number(),
    }),
  ),
  supportsColor: z.boolean(),
});

/** What `describePrinter` adds to a listed printer, read from .NET. */
export interface WindowsPrinterSettings {
  /** What the driver claims, which a generic driver can get wrong. */
  color: boolean;
  defaultPaper?: string;
  defaultSides?: Sides;
  papers: Paper[];
  sides: Sides[];
}

/** The two-sided setting `Get-PrintConfiguration` names, in the commands' words. */
function sidesOfDuplexingMode(mode: string | null | undefined) {
  switch (mode) {
    case "OneSided":
      return "one";
    case "TwoSidedLongEdge":
      return "long";
    case "TwoSidedShortEdge":
      return "short";
    case undefined:
    case null:
    default:
      return undefined;
  }
}

/**
 * The script's settings for one printer: each paper in points, with the
 * part it prints on as a box from the paper's lower left corner, as a PPD
 * names it on macOS.
 */
export function parseWindowsPrinter(json: string): WindowsPrinterSettings {
  const shown = ShownSchema.parse(JSON.parse(json));
  const defaultSides = sidesOfDuplexingMode(shown.duplex);
  return {
    color: shown.supportsColor,
    ...(shown.defaultPaper ? { defaultPaper: shown.defaultPaper } : {}),
    ...(defaultSides ? { defaultSides } : {}),
    papers: shown.papers.map((paper) => {
      const width = paper.width * POINTS_PER_HUNDREDTH;
      const height = paper.height * POINTS_PER_HUNDREDTH;
      return {
        height,
        name: paper.name,
        ...(paper.w > 0 && paper.h > 0
          ? {
              printable: {
                bottom: height - (paper.y + paper.h) * POINTS_PER_HUNDREDTH,
                left: paper.x * POINTS_PER_HUNDREDTH,
                right: (paper.x + paper.w) * POINTS_PER_HUNDREDTH,
                top: height - paper.y * POINTS_PER_HUNDREDTH,
              },
            }
          : {}),
        width,
      };
    }),
    sides: shown.canDuplex ? ["one", "long", "short"] : ["one"],
  };
}

function showScript(name: string): string {
  return String.raw`Add-Type -AssemblyName System.Drawing
$name = ${powershellLiteral(name)}
$s = New-Object System.Drawing.Printing.PrinterSettings
$s.PrinterName = $name
if (-not $s.IsValid) { throw "no printer named $name" }
$papers = foreach ($size in $s.PaperSizes) {
  $page = New-Object System.Drawing.Printing.PageSettings($s)
  $page.PaperSize = $size
  $a = $page.PrintableArea
  [pscustomobject]@{ name = $size.PaperName; width = $size.Width; height = $size.Height; x = $a.X; y = $a.Y; w = $a.Width; h = $a.Height }
}
$duplex = $null
try { $duplex = [string](Get-PrintConfiguration -PrinterName $name).DuplexingMode } catch {}
[pscustomobject]@{ canDuplex = $s.CanDuplex; supportsColor = $s.SupportsColor; defaultPaper = $s.DefaultPageSettings.PaperSize.PaperName; duplex = $duplex; papers = @($papers) } | ConvertTo-Json -Compress -Depth 4`;
}

/** One printer's paper sizes, printable areas and two-sided printing. */
export async function describeWindowsPrinter(
  name: string,
): Promise<WindowsPrinterSettings> {
  return parseWindowsPrinter(await runScript(showScript(name)));
}

const JobSchema = z.object({
  id: z.number(),
  printer: z.string(),
  status: z.string().nullish(),
  submitted: z.string().nullish(),
});

/** How a job Windows still lists ended, in IPP's words; undefined while it is still to print. */
function endOf(status: string | null | undefined): string | undefined {
  const flags = (status ?? "").split(",").map((flag) => flag.trim());
  if (flags.includes("Deleted") || flags.includes("Deleting")) {
    return "canceled";
  }
  if (flags.includes("Complete") || flags.includes("Printed")) {
    return "completed";
  }
  return undefined;
}

/** A job's id as the commands name it: the printer, then Windows' number for it there. */
export function windowsJobId(printer: string, id: number): string {
  return `${printer}-${id}`;
}

/** The script's jobs, each still to print or ended, with how it ended. */
export function parseWindowsJobs(
  json: string,
): (Job & { ended?: string; submitted?: number })[] {
  return JobSchema.array()
    .parse(listOf(json))
    .map((job) => {
      const ended = endOf(job.status);
      const submitted = job.submitted ? Date.parse(job.submitted) : Number.NaN;
      return {
        at: job.submitted ?? "",
        bytes: 0,
        ...(ended ? { ended } : {}),
        id: windowsJobId(job.printer, job.id),
        state: ended ? "completed" : "waiting",
        ...(Number.isNaN(submitted) ? {} : { submitted }),
      };
    });
}

function jobsScript(name?: string): string {
  return String.raw`$jobs = foreach ($printer in @(${name ? powershellLiteral(name) : "Get-Printer | ForEach-Object { $_.Name }"})) {
  Get-PrintJob -PrinterName $printer -ErrorAction SilentlyContinue | ForEach-Object {
    [pscustomobject]@{ id = $_.Id; printer = $printer; status = [string]$_.JobStatus; submitted = $_.SubmittedTime.ToUniversalTime().ToString('o') }
  }
}
ConvertTo-Json -Compress @($jobs)`;
}

/** Jobs Windows still lists for one printer or all: those to print, and those it keeps once printed. */
export async function windowsPrintJobs(name?: string) {
  return parseWindowsJobs(await runScript(jobsScript(name)));
}

/** The newest job sent to `printer` at or after `since`, by its id; undefined when Windows lists none. */
export async function newestWindowsJob(
  printer: string,
  since: number,
): Promise<string | undefined> {
  const jobs = (await windowsPrintJobs(printer)).filter(
    (job) => job.submitted !== undefined && job.submitted >= since,
  );
  return jobs.toSorted((a, b) => (b.submitted ?? 0) - (a.submitted ?? 0))[0]
    ?.id;
}

/** Cancels a job by the id the commands name it with. */
export async function cancelWindowsJob(job: string): Promise<void> {
  const match = /^(.*)-(\d+)$/.exec(job);
  if (!match) {
    throw new Error(`no print job ${job}`);
  }
  const [, printer = "", id = ""] = match;
  await runScript(
    `Remove-PrintJob -PrinterName ${powershellLiteral(printer)} -ID ${Number(id)}`,
  );
}
