/**
 * What CUPS says about this computer's printers, read from the command-line
 * tools macOS ships (`lpstat`, `lpoptions`) and a queue's PPD, and put into
 * the one vocabulary the `printers` commands speak. Parsing is kept apart
 * from running the tools so it is tested on recorded output.
 */

/** A printer queue as `lpstat -p` lists it. */
export interface QueueState {
  name: string;
  state: "idle" | "printing" | "stopped" | "unknown";
  /** What `lpstat` says past the state, such as why it is stopped. */
  detail?: string;
}

/** `lpstat -p -d`: every queue's state, and which is the default. */
export function parseLpstat(text: string): {
  defaultName?: string;
  queues: QueueState[];
} {
  const queues: QueueState[] = [];
  let defaultName: string | undefined;
  let last: QueueState | undefined;
  for (const line of text.split("\n")) {
    const printer = /^printer (\S+) (.*)$/.exec(line);
    if (printer) {
      const [, name = "", said = ""] = printer;
      last = {
        name,
        state: said.startsWith("disabled")
          ? "stopped"
          : said.startsWith("is idle")
            ? "idle"
            : said.startsWith("now printing")
              ? "printing"
              : "unknown",
      };
      queues.push(last);
      continue;
    }
    const fallback = /^system default destination: (\S+)/.exec(line);
    if (fallback) {
      defaultName = fallback[1];
      continue;
    }
    // A stopped queue's reason comes on the indented line under it.
    if (last && /^\s+\S/.test(line) && !last.detail) {
      last.detail = line.trim();
    }
  }
  return { defaultName, queues };
}

/** `lpoptions -p <queue>`: its attributes, `key=value` with quoted values. */
export function parseLpoptions(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of text.matchAll(/(\S+?)=('(?:[^']*)'|"(?:[^"]*)"|\S*)/g)) {
    const [, key = "", raw = ""] = match;
    out[key] = raw.replace(/^['"]|['"]$/g, "");
  }
  return out;
}

/** One choice a queue offers, from `lpoptions -p <queue> -l`. */
export interface QueueOption {
  choices: string[];
  current: string;
  label: string;
}

/** `lpoptions -p <queue> -l`: each option's choices, the default starred. */
export function parseOptionList(text: string): Record<string, QueueOption> {
  const out: Record<string, QueueOption> = {};
  for (const line of text.split("\n")) {
    const match = /^([^/:]+)\/([^:]*): (.*)$/.exec(line.trim());
    if (!match) continue;
    const [, key = "", label = "", rest = ""] = match;
    const words = rest.split(/\s+/).filter(Boolean);
    const starred = words.find((word) => word.startsWith("*"));
    out[key] = {
      choices: words.map((word) => word.replace(/^\*/, "")),
      current: (starred ?? words[0] ?? "").replace(/^\*/, ""),
      label,
    };
  }
  return out;
}

/** A rectangle in points from the page's lower left corner, as PostScript and PDF name one. */
export interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** One paper size a queue's PPD names: its size and the part the printer can print on. */
export interface Paper {
  height: number;
  name: string;
  printable?: Box;
  width: number;
}

/** A PPD's paper sizes and printable areas, and the defaults it starts jobs with. */
export function parsePpd(text: string): {
  colorDevice?: boolean;
  defaults: Record<string, string>;
  papers: Paper[];
} {
  const sizes = new Map<string, { height: number; width: number }>();
  const areas = new Map<string, Box>();
  const defaults: Record<string, string> = {};
  let colorDevice: boolean | undefined;
  for (const line of text.split("\n")) {
    const dimension =
      /^\*PaperDimension ([^/:]+)[^:]*: "([\d.]+) ([\d.]+)"/.exec(line);
    if (dimension) {
      const [, name = "", width = "", height = ""] = dimension;
      sizes.set(name, { height: Number(height), width: Number(width) });
      continue;
    }
    const area =
      /^\*ImageableArea ([^/:]+)[^:]*: "([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/.exec(
        line,
      );
    if (area) {
      const [, name = "", left = "", bottom = "", right = "", top = ""] = area;
      areas.set(name, {
        bottom: Number(bottom),
        left: Number(left),
        right: Number(right),
        top: Number(top),
      });
      continue;
    }
    const preset = /^\*Default(\w+): (\S+)/.exec(line);
    if (preset) {
      const [, key = "", value = ""] = preset;
      defaults[key] = value;
      continue;
    }
    const color = /^\*ColorDevice: (True|False)/.exec(line);
    if (color) colorDevice = color[1] === "True";
  }
  const papers = [...sizes].map(([name, size]) => {
    const printable = areas.get(name);
    return { name, ...size, ...(printable ? { printable } : {}) };
  });
  return {
    ...(colorDevice === undefined ? {} : { colorDevice }),
    defaults,
    papers,
  };
}

/** A job as `lpstat -W <which> -o` lists it. */
export interface Job {
  id: string;
  /** When it was sent, as `lpstat` prints it. */
  at: string;
  bytes: number;
  state: "completed" | "waiting";
}

/** `lpstat -W completed|not-completed -o`: one line per job. */
export function parseJobs(text: string, state: Job["state"]): Job[] {
  return text
    .split("\n")
    .map((line) => /^(\S+)\s+\S+\s+(\d+)\s+(.+)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map(([, id = "", bytes = "", at = ""]) => ({
      at: at.trim(),
      bytes: Number(bytes),
      id,
      state,
    }));
}

/**
 * How each finished job on a queue ended (`completed`, `canceled` or
 * `aborted`), by job id as `lp` names it, from `ipptool`'s
 * get-completed-jobs: `job-id` and `job-state` lines in turn.
 */
export function parseJobStates(
  text: string,
  queue: string,
): Map<string, string> {
  const states = new Map<string, string>();
  let id: string | undefined;
  for (const line of text.split("\n")) {
    const job = /^\s*job-id \(integer\) = (\d+)/.exec(line)?.[1];
    if (job) {
      id = `${queue}-${job}`;
      continue;
    }
    const state = /^\s*job-state \(enum\) = (\S+)/.exec(line)?.[1];
    if (state && id) {
      states.set(id, state);
      id = undefined;
    }
  }
  return states;
}

/** `lp`'s answer: the job it made, as `request id is <queue>-<n> (1 file(s))`. */
export function parseRequestId(text: string): string | undefined {
  return /request id is (\S+)/.exec(text)?.[1];
}

/** Two-sided printing in the words the commands take, and CUPS's for each. */
export const SIDES = {
  long: "two-sided-long-edge",
  one: "one-sided",
  short: "two-sided-short-edge",
} as const;
export type Sides = keyof typeof SIDES;

/** The two-sided setting a PPD's `Duplex` option names, in the commands' words. */
export function sidesOfDuplex(choice: string | undefined): Sides | undefined {
  switch (choice) {
    case "None":
      return "one";
    case "DuplexNoTumble":
      return "long";
    case "DuplexTumble":
      return "short";
    case undefined:
    default:
      return undefined;
  }
}
