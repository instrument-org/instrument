import { execa } from "execa";
import fs from "node:fs/promises";

import { PRINTERS_COMMAND } from "../../model-text/commands/printers-command";

import {
  type Job,
  type Paper,
  parseJobs,
  parseJobStates,
  parseLpoptions,
  parseLpstat,
  parseOptionList,
  parsePpd,
  parseRequestId,
  type QueueOption,
  type QueueState,
  SIDES,
  type Sides,
  sidesOfDuplex,
} from "./cups";
import {
  cancelWindowsJob,
  describeWindowsPrinter,
  listWindowsPrinters,
  windowsPrintJobs,
} from "./windows";

/**
 * This computer's printers: as CUPS knows them on macOS, through the tools
 * macOS ships with it, and as Windows knows them, through PowerShell
 * (`windows.ts`). Each runs outside the agent's sandbox, as the app does.
 */

const onWindows = () => process.platform === "win32";

const TIMEOUT_MS = 15_000;

/**
 * Has CUPS's commands answer in English, which `cups.ts` reads, whatever
 * language the computer is in. On macOS they take their language from the
 * person's settings and read `LANG` only where `SOFTWARE` is set, to anything.
 */
const IN_ENGLISH = {
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
  SOFTWARE: "CUPS",
};

async function run(file: string, args: string[]): Promise<string> {
  const result = await execa(file, args, {
    env: IN_ENGLISH,
    reject: false,
    stdin: "ignore",
    timeout: TIMEOUT_MS,
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `${file} ${args.join(" ")} failed: ${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout;
}

export interface PrinterSummary extends QueueState {
  accepting: boolean;
  isDefault: boolean;
  label: string;
  location?: string;
  /** What the printer says about itself, where its list says it (Windows). */
  reasons?: string[];
}

/** Every printer, the default first. */
export async function listPrinters(): Promise<PrinterSummary[]> {
  if (onWindows()) {
    return listWindowsPrinters();
  }
  const listed = parseLpstat(
    await run("/usr/bin/lpstat", ["-p", "-d"]).catch(() => ""),
  );
  const printers = await Promise.all(
    listed.queues.map(async (queue) => {
      const attributes = parseLpoptions(
        await run("/usr/bin/lpoptions", ["-p", queue.name]).catch(() => ""),
      );
      return {
        ...queue,
        accepting: attributes["printer-is-accepting-jobs"] !== "false",
        isDefault: queue.name === listed.defaultName,
        label: attributes["printer-info"] || queue.name,
        ...(attributes["printer-location"]
          ? { location: attributes["printer-location"] }
          : {}),
      };
    }),
  );
  return printers.toSorted((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

export interface PrinterDetail extends PrinterSummary {
  color?: boolean;
  /** The paper a job gets when it names none. */
  defaultPaper?: string;
  /** Two-sided printing a job gets when it names none. */
  defaultSides?: Sides;
  options: Record<string, QueueOption>;
  papers: Paper[];
  /** What the printer says about itself, such as being out of paper. */
  reasons: string[];
  sides: Sides[];
}

/** One printer's settings, paper sizes and printable areas; the default when `name` is absent. */
export async function describePrinter(name?: string): Promise<PrinterDetail> {
  const printers = await listPrinters();
  const printer = name
    ? printers.find((each) => each.name === name || each.label === name)
    : printers.find((each) => each.isDefault);
  if (!printer) {
    throw new Error(
      name
        ? `no printer named "${name}". ${PRINTERS_COMMAND.name} list names them.`
        : `no default printer. ${PRINTERS_COMMAND.name} list names them; pass --printer.`,
    );
  }
  if (onWindows()) {
    return {
      ...printer,
      ...(await describeWindowsPrinter(printer.name)),
      options: {},
      reasons: printer.reasons ?? [],
    };
  }
  const [attributesText, optionsText, ppdText] = await Promise.all([
    run("/usr/bin/lpoptions", ["-p", printer.name]).catch(() => ""),
    run("/usr/bin/lpoptions", ["-p", printer.name, "-l"]).catch(() => ""),
    fs.readFile(`/etc/cups/ppd/${printer.name}.ppd`, "latin1").catch(() => ""),
  ]);
  const attributes = parseLpoptions(attributesText);
  const options = parseOptionList(optionsText);
  const ppd = parsePpd(ppdText);
  const duplex = options.Duplex;
  const reasons = (attributes["printer-state-reasons"] ?? "")
    .split(",")
    .map((reason) => reason.trim())
    .filter((reason) => reason && reason !== "none");
  const defaultSides = sidesOfDuplex(duplex?.current ?? ppd.defaults.Duplex);
  const color =
    ppd.colorDevice ??
    (options.ColorModel
      ? options.ColorModel.choices.some((choice) =>
          /rgb|cmyk|color/i.test(choice),
        )
      : undefined);
  const defaultPaper = options.PageSize?.current ?? ppd.defaults.PageSize;
  return {
    ...printer,
    ...(color === undefined ? {} : { color }),
    ...(defaultPaper ? { defaultPaper } : {}),
    ...(defaultSides ? { defaultSides } : {}),
    options,
    papers: ppd.papers,
    reasons,
    sides: duplex
      ? duplex.choices.map(sidesOfDuplex).filter((sides) => sides !== undefined)
      : ["one"],
  };
}

/** Jobs still to print, then the last few that finished, for one printer or all. */
export async function printJobs(name?: string): Promise<Job[]> {
  if (onWindows()) {
    const jobs = await windowsPrintJobs(name);
    return [
      ...jobs.filter((job) => job.state === "waiting"),
      ...jobs
        .filter((job) => job.state === "completed")
        .toSorted((a, b) => jobNumber(b.id) - jobNumber(a.id))
        .slice(0, 5),
    ];
  }
  const scope = name ? [name] : [];
  const [waiting, done] = await Promise.all([
    run("/usr/bin/lpstat", ["-W", "not-completed", "-o", ...scope]).catch(
      () => "",
    ),
    run("/usr/bin/lpstat", ["-W", "completed", "-o", ...scope]).catch(() => ""),
  ]);
  return [
    ...parseJobs(waiting, "waiting"),
    ...parseJobs(done, "completed")
      .toSorted((a, b) => jobNumber(b.id) - jobNumber(a.id))
      .slice(0, 5),
  ];
}

/**
 * How each finished job on a printer ended, by job id: `completed`,
 * `canceled` or `aborted`. `lpstat` lists all three as completed alike.
 */
export async function finishedJobStates(
  name: string,
): Promise<Map<string, string>> {
  if (onWindows()) {
    return new Map(
      (await windowsPrintJobs(name)).flatMap((job) =>
        job.ended ? [[job.id, job.ended]] : [],
      ),
    );
  }
  const text = await run("/usr/bin/ipptool", [
    "-tv",
    `ipp://localhost/printers/${name}`,
    "get-completed-jobs.test",
  ]);
  return parseJobStates(text, name);
}

/** The number CUPS ends a job id with, counting up across every queue. */
function jobNumber(id: string): number {
  return Number(/-(\d+)$/.exec(id)?.[1] ?? 0);
}

/** Sends a PDF to a printer with `lp`, answering the job it made. */
export async function sendToPrinter(
  pdfPath: string,
  options: {
    color?: "color" | "gray";
    copies: number;
    pages?: string;
    paper?: string;
    printer: string;
    sides?: Sides;
  },
): Promise<string> {
  const args = [
    "-d",
    options.printer,
    "-n",
    String(options.copies),
    ...(options.paper ? ["-o", `media=${options.paper}`] : []),
    ...(options.sides ? ["-o", `sides=${SIDES[options.sides]}`] : []),
    ...(options.pages ? ["-o", `page-ranges=${options.pages}`] : []),
    ...(options.color === "gray" ? ["-o", "print-color-mode=monochrome"] : []),
    "--",
    pdfPath,
  ];
  const said = await run("/usr/bin/lp", args);
  const id = parseRequestId(said);
  if (!id) {
    throw new Error(`lp printed no job: ${said.trim()}`);
  }
  return id;
}

/** Cancels a job by the id `lp` or Windows answered. */
export async function cancelJob(job: string): Promise<void> {
  if (onWindows()) {
    await cancelWindowsJob(job);
    return;
  }
  await run("/usr/bin/cancel", [job]);
}
