import { type CommandContext, defineCommand } from "just-bash";
import nodePath from "node:path";
import { z } from "zod";

import {
  DOCUMENTS_COMMAND,
  DOCUMENTS_USAGE,
  textOnceNote,
} from "../../model-text/commands/documents-command";
import {
  DOCUMENT_KINDS,
  extensionOf,
  OLDER_KINDS,
} from "../document-text/kinds";
import { readDocuments, type ReadDocument } from "../document-text/pool";
import { counted, listed, quoted } from "../office-text/phrases";
import { RG_DISK_PATH } from "../ripgrep";
import {
  type CloudFileChecks,
  filePresence,
  keptByNameOnly,
} from "../workspace-files";
import {
  hostPathOf,
  reachedPath,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import { recordError } from "./command-runs";
// oxlint-disable-next-line studio/native-command-helper -- searches text the app read, never the command's own stdin
import { execShim } from "./exec-shim";
import { currentShellOutputSink } from "./output-sink";

/** The largest file read, whose bytes are all in memory at once. */
const MAX_FILE_BYTES = 256 * 1024 * 1024;
/** Text searched at once, so a folder of any size fits in memory. */
const BATCH_CHARACTERS = 32 * 1024 * 1024;
/** The most ripgrep may answer about one batch. */
const MAX_ANSWER_BYTES = 256 * 1024 * 1024;
/** Matches shown per file unless `-m` says otherwise. */
const SHOWN_PER_FILE = 5;
/** Characters of a long line shown on each side of its match. */
const AROUND_MATCH = 120;
/** Names given of the files not looked inside, per reason. */
const NAMES_SHOWN = 5;
const PROGRESS_EVERY_MS = 5000;
/** A search that took this long says how to read the files only once. */
const SLOW_SEARCH_MS = 15_000;

/** From the file's own stats: the app's checks are not to be had in the shell's process. */
const CLOUD_CHECKS: CloudFileChecks = {
  cloudServiceOf: () => undefined,
  isDataless: (_file, stats) => keptByNameOnly(stats),
};

class UsageError extends Error {}

interface Options {
  context: number;
  flags: string[];
  globs: string[];
  namesOnly: boolean;
  out: string | undefined;
  perFile: number;
  positional: string[];
}

function parseArgs(args: string[], sub: "search" | "text"): Options {
  const options: Options = {
    context: 0,
    flags: [],
    globs: [],
    namesOnly: false,
    out: undefined,
    perFile: SHOWN_PER_FILE,
    positional: [],
  };
  const known = sub === "search" ? /^-(?:[iFwnSlH]+|[Cmge].*)$/ : /^-g.*$/;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    const value = (attached: string) => {
      const given = attached || args[++at];
      if (given === undefined) {
        throw new UsageError(`${arg} needs a value`);
      }
      return given;
    };
    const count = (attached: string) => {
      const given = Number(value(attached));
      if (!Number.isInteger(given) || given < 0) {
        throw new UsageError(`${arg} takes a whole number`);
      }
      return given;
    };
    if (arg === "--") {
      options.positional.push(...args.slice(at + 1));
      break;
    }
    if (sub === "text" && (arg === "--out" || arg.startsWith("--out="))) {
      options.out = value(arg.slice("--out=".length));
    } else if (!arg.startsWith("-") || arg === "-") {
      options.positional.push(arg);
    } else if (!known.test(arg)) {
      throw new UsageError(`unknown option ${arg}`);
    } else if (arg.startsWith("-g")) {
      options.globs.push(value(arg.slice(2)));
    } else if (arg.startsWith("-C")) {
      options.context = count(arg.slice(2));
    } else if (arg.startsWith("-m")) {
      options.perFile = count(arg.slice(2)) || Infinity;
    } else if (arg.startsWith("-e")) {
      options.positional.unshift(value(arg.slice(2)));
    } else {
      // `-n` and `-H` ask for what is always given.
      options.namesOnly ||= arg.includes("l");
      options.flags.push(
        ...["F", "S", "i", "w"].filter((flag) => arg.includes(flag)),
      );
    }
  }
  return options;
}

/**
 * Finds words inside many documents at once, or gives their text. The files
 * are listed by the shell's own `rg` and read through the shell's own
 * filesystem, so what the chat may not read is refused here as anywhere.
 */
export function createDocumentsCommand(layout: WorkspaceFsLayout) {
  return defineCommand(DOCUMENTS_COMMAND.name, async (args, ctx) => {
    const [sub, ...rest] = args;
    if (sub === undefined || ["--help", "-h", "help"].includes(sub)) {
      return {
        exitCode: sub === undefined ? 2 : 0,
        stderr: "",
        stdout: DOCUMENTS_USAGE,
      };
    }
    try {
      if (sub !== "search" && sub !== "text") {
        throw new UsageError(`unknown subcommand ${sub}`);
      }
      const options = parseArgs(rest, sub);
      return await (sub === "search"
        ? search({ ctx, layout }, options)
        : text({ ctx, layout }, options));
    } catch (error) {
      ctx.signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      recordError(message);
      return {
        exitCode: 2,
        stderr: `documents: ${message}\n${error instanceof UsageError ? DOCUMENTS_USAGE : ""}`,
        stdout: "",
      };
    }
  });
}

/** One call's shell, and the folders the chat reaches. */
interface Shell {
  ctx: CommandContext;
  layout: WorkspaceFsLayout;
}

/** What the files not looked inside have in common, by reason. */
type PassedOver = Map<string, string[]>;

const REASONS: Record<
  Exclude<ReadDocument["state"], "read">,
  [string, string]
> = {
  locked: ["locked with a password", ""],
  "no-text": [
    "with no text, such as scans",
    "`darkline ocr <file>...` reads a scanned PDF",
  ],
  older: [
    "in an older format",
    "`office convert <file> --to docx`, `xlsx` or `pptx` makes one that can be read",
  ],
  "too-slow": ["that took too long to read", ""],
  unreadable: ["that could not be read and may be damaged", ""],
};

/** The documents under `paths`, as they were named, and what was not listed. */
async function documentsUnder(
  ctx: CommandContext,
  paths: string[],
  globs: string[],
) {
  if (!ctx.exec) {
    throw new Error("cannot list files here");
  }
  const wanted =
    globs.length > 0
      ? globs.map((glob) => `-g ${quoted(glob)}`)
      : [...Object.keys(DOCUMENT_KINDS), ...OLDER_KINDS].map(
          (extension) => `--iglob '*.${extension}'`,
        );
  const listing = await ctx.exec(
    `rg --files --sort path ${wanted.join(" ")} -- ${paths.map(quoted).join(" ")}`,
    { cwd: ctx.cwd },
  );
  // 1 is nothing found, and 2 beside a listing is a folder it could not enter.
  if (listing.exitCode > 1 && listing.stdout === "") {
    throw new Error(
      listing.stderr.trim().replace(/^rg: /, "") ||
        "the files could not be listed",
    );
  }
  const files: string[] = [];
  const passedOver: PassedOver = new Map();
  for (const file of listing.stdout.split("\n")) {
    const extension = extensionOf(file);
    if (Object.hasOwn(DOCUMENT_KINDS, extension)) {
      files.push(file);
    } else if (OLDER_KINDS.some((older) => older === extension)) {
      passOver(passedOver, "older", file);
    }
  }
  return { files, passedOver, stderr: listing.stderr };
}

function passOver(
  passedOver: PassedOver,
  why: keyof typeof REASONS | (string & {}),
  file: string,
) {
  passedOver.set(why, [...(passedOver.get(why) ?? []), file]);
}

/** Reads every file, handing on those with text, in whatever order they finish. */
async function readAll(
  { ctx, layout }: Shell,
  files: string[],
  passedOver: PassedOver,
  take: (file: string, text: string) => Promise<void>,
) {
  const sink = currentShellOutputSink();
  const taken: Promise<void>[] = [];
  let done = 0;
  let saidAt = Date.now();
  await readDocuments({
    bytesOf: async (at) => {
      const file = files[at] ?? "";
      const resolved = ctx.fs.resolvePath(ctx.cwd, file);
      const reached = reachedPath(layout, resolved, "read");
      if ("refusal" in reached) {
        passOver(passedOver, "that may not be read", file);
        return undefined;
      }
      try {
        const presence = await filePresence(reached.hostPath, CLOUD_CHECKS);
        // Reading one would download it, a whole folder's worth at a time.
        if (presence.kind === "in-cloud") {
          passOver(
            passedOver,
            "kept in the cloud and not on this computer",
            file,
          );
          return undefined;
        }
        if (presence.kind === "here" && presence.stats.size > MAX_FILE_BYTES) {
          passOver(passedOver, "over 256 MB", file);
          return undefined;
        }
        return { bytes: await ctx.fs.readFileBuffer(resolved), filePath: file };
      } catch (error) {
        const code =
          error instanceof Error && "code" in error ? error.code : error;
        passOver(
          passedOver,
          `that could not be opened (${String(code)})`,
          file,
        );
        return undefined;
      }
    },
    count: files.length,
    signal: ctx.signal,
    take: (at, read) => {
      const file = files[at] ?? "";
      done++;
      if (Date.now() - saidAt > PROGRESS_EVERY_MS) {
        saidAt = Date.now();
        void sink?.(`Read ${done} of ${files.length} documents…\n`);
      }
      if (read.state === "read") {
        taken.push(take(file, read.text));
      } else {
        passOver(passedOver, read.state, file);
      }
    },
  });
  await Promise.all(taken);
}

/** What was not looked inside and why, a line per reason. */
function passedOverLines(passedOver: PassedOver): string {
  return [...passedOver]
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([why, files]) => {
      const [said, then] = Object.hasOwn(REASONS, why)
        ? // Just checked to be one of its keys.
          REASONS[why as keyof typeof REASONS]
        : [why, ""];
      const names = files.toSorted().slice(0, NAMES_SHOWN).map(quoted);
      const more = files.length - names.length;
      return `Not searched: ${counted(files.length, "file")} ${said} (${names.join(", ")}${more > 0 ? `, and ${more} more` : ""})${then && `; ${then}`}.\n`;
    })
    .join("");
}

/** `96 Word, 53 Excel and 2 PDF files`. */
export function kindsOf(files: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const file of files) {
    const extension = extensionOf(file);
    const kind = Object.entries(DOCUMENT_KINDS).find(
      ([key]) => key === extension,
    )?.[1];
    const name = kind ?? "older Office";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return `${listed(
    [...counts]
      .toSorted(([a, m], [b, n]) => n - m || (a < b ? -1 : 1))
      .map(([kind, n]) => `${n.toLocaleString("en-US")} ${kind}`),
    "conjunction",
  )} ${files.length === 1 ? "file" : "files"}`;
}

async function text(shell: Shell, options: Options) {
  const { ctx } = shell;
  if (options.positional.length === 0) {
    throw new UsageError("name a folder or file");
  }
  const { files, passedOver, stderr } = await documentsUnder(
    ctx,
    options.positional,
    options.globs,
  );
  const outDir =
    options.out === undefined
      ? undefined
      : ctx.fs.resolvePath(ctx.cwd, options.out);
  const texts = new Map<string, string>();
  let written = 0;
  await readAll(shell, files, passedOver, async (file, content) => {
    if (outDir === undefined) {
      texts.set(file, content);
      return;
    }
    // Under the folder whatever the file was named by: `/a/b.pdf` is `a/b.pdf.txt`.
    const inside = nodePath.posix
      .normalize(file.replace(/^[a-z]:/i, ""))
      .replace(/^(?:\.\.?\/|\/)+/, "");
    const target = nodePath.posix.join(outDir, `${inside}.txt`);
    await ctx.fs.mkdir(nodePath.posix.dirname(target), { recursive: true });
    await ctx.fs.writeFile(target, `${content}\n`);
    written++;
  });
  const said = passedOverLines(passedOver).replaceAll(
    "Not searched:",
    "No text from",
  );
  const found = outDir === undefined ? texts.size : written;
  return {
    exitCode: found > 0 ? 0 : 1,
    stderr: `${stderr}${said}${files.length === 0 && passedOver.size === 0 ? "No documents there.\n" : ""}`,
    stdout:
      outDir === undefined
        ? files
            .filter((file) => texts.has(file))
            .map((file) => `=== ${file} ===\n${texts.get(file) ?? ""}\n`)
            .join("\n")
        : `Wrote the text of ${counted(written, "document")} to ${options.out ?? ""}, each at its own path with .txt added.\n`,
  };
}

/** The spaces of a pattern take a line break too, since a PDF's text breaks where its lines do. */
export function acrossLines(pattern: string, isPlain: boolean): string {
  const regex = isPlain
    ? pattern.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)
    : pattern;
  let out = "";
  let inClass = false;
  for (let at = 0; at < regex.length; at++) {
    const letter = regex[at] ?? "";
    if (letter === "\\") {
      out += letter + (regex[++at] ?? "");
      continue;
    }
    inClass = letter === "[" || (inClass && letter !== "]");
    // A repeated space (` *`) already says how many.
    out +=
      letter === " " && !inClass && !/[*+?{]/.test(regex[at + 1] ?? "")
        ? String.raw`\s+`
        : letter;
  }
  return out;
}

const MatchSchema = z.object({
  data: z.object({
    line_number: z.number(),
    lines: z.object({ text: z.string().optional() }),
    submatches: z.array(z.object({ end: z.number(), start: z.number() })),
  }),
  type: z.literal("match"),
});

/** A line of a document with a match in it, and where in the line it is. */
interface Found {
  at: number;
  /** How many more lines the match goes on for. */
  extra: number;
  line: number;
}

/** Runs the pattern over the texts in one go, by the lines each takes up. */
async function matchesIn(
  documents: { file: string; lines: string[] }[],
  pattern: string,
  flags: string[],
  { cwd, signal }: { cwd: string; signal: AbortSignal | undefined },
): Promise<Map<string, Found[]>> {
  const result = await execShim(
    RG_DISK_PATH,
    [
      "--no-config",
      "--json",
      "--text",
      "--multiline",
      ...flags.map((flag) => `-${flag}`),
      "-e",
      pattern,
      "-",
    ],
    {
      cancelSignal: signal,
      cwd,
      input: documents.map(({ lines }) => `${lines.join("\n")}\n`).join(""),
      maxBuffer: { stdout: MAX_ANSWER_BYTES },
    },
  );
  if (result.isMaxBuffer) {
    throw new Error(
      "far too many matches: use a longer pattern, or fewer files with -g",
    );
  }
  if ((result.exitCode ?? 2) > 1) {
    throw new Error(String(result.stderr).trim() || "the search did not run");
  }
  const found = new Map<string, Found[]>();
  const starts: number[] = [];
  let total = 0;
  for (const { lines } of documents) {
    starts.push(total);
    total += lines.length;
  }
  let of = 0;
  for (const said of String(result.stdout).split("\n")) {
    if (!said.startsWith('{"type":"match"')) {
      continue;
    }
    const match = MatchSchema.safeParse(JSON.parse(said));
    if (!match.success) {
      continue;
    }
    const { line_number: first, lines, submatches } = match.data.data;
    const bytes = Buffer.from(lines.text ?? "", "utf8");
    // Matches are in order, so each document is passed once.
    for (const { end, start } of submatches) {
      const before = bytes.toString("utf8", 0, start);
      const down = before.split("\n").length - 1;
      const line = first - 1 + down;
      while ((starts[of + 1] ?? Infinity) <= line) {
        of++;
      }
      const document = documents[of];
      if (!document) {
        break;
      }
      const inFile = found.get(document.file) ?? [];
      found.set(document.file, inFile);
      const here = line - (starts[of] ?? 0);
      if (inFile.at(-1)?.line !== here) {
        inFile.push({
          at: before.length - (before.lastIndexOf("\n") + 1),
          extra: bytes.toString("utf8", start, end).split("\n").length - 1,
          line: here,
        });
      }
    }
  }
  return found;
}

/** The page, slide, sheet or chapter a line is on. */
function placeOf(lines: string[], line: number): string {
  for (let at = line; at >= 0; at--) {
    const heading = /^--- (.+) ---$/.exec(lines[at] ?? "")?.[1];
    if (heading !== undefined) {
      return heading.replace(/, rows .*$/, "");
    }
  }
  return `line ${line + 1}`;
}

/** A line, or the part of a long one around its match. */
function shownLine(line: string, at: number): string {
  if (line.length <= AROUND_MATCH * 2) {
    return line.trim();
  }
  const from = Math.max(0, at - AROUND_MATCH);
  const to = Math.min(line.length, at + AROUND_MATCH);
  return `${from > 0 ? "…" : ""}${line.slice(from, to).trim()}${to < line.length ? "…" : ""}`;
}

function report(lines: string[], found: Found[], options: Options): string {
  const shown = found.slice(0, options.perFile);
  const out = shown.map(({ at, extra, line }) => {
    const matched = lines.slice(line, line + extra + 1).join(" ");
    const around = (from: number, to: number) =>
      lines
        .slice(Math.max(0, from), to)
        .map((each) => `      ${shownLine(each, 0)}\n`)
        .join("");
    const after = line + extra + 1;
    return `${around(line - options.context, line)}  ${placeOf(lines, line)}: ${shownLine(matched, at)}\n${around(after, after + options.context)}`;
  });
  const more = found.length - shown.length;
  return `${out.join("")}${more > 0 ? `  (${counted(more, "more line")} here; -m 0 shows every one)\n` : ""}`;
}

async function search(shell: Shell, options: Options) {
  const { ctx } = shell;
  const [pattern, ...paths] = options.positional;
  if (pattern === undefined || pattern === "") {
    throw new UsageError("give a pattern to search for");
  }
  const { files, passedOver, stderr } = await documentsUnder(
    ctx,
    paths.length > 0 ? paths : ["."],
    options.globs,
  );
  const regex = acrossLines(pattern, options.flags.includes("F"));
  const flags = options.flags.filter((flag) => flag !== "F");
  const ran = { cwd: hostPathOf(ctx.cwd), signal: ctx.signal };
  // Refuses a pattern that is no regex before reading anything for it.
  await matchesIn([{ file: "", lines: [""] }], regex, flags, ran);

  const startedAt = Date.now();
  const reports = new Map<string, string>();
  const searched: string[] = [];
  let batch: { file: string; lines: string[] }[] = [];
  let characters = 0;
  const searchBatch = async () => {
    const documents = batch;
    batch = [];
    characters = 0;
    const found = await matchesIn(documents, regex, flags, ran);
    for (const { file, lines } of documents) {
      const inFile = found.get(file);
      if (inFile) {
        reports.set(
          file,
          options.namesOnly ? "" : report(lines, inFile, options),
        );
      }
    }
  };
  await readAll(shell, files, passedOver, async (file, content) => {
    searched.push(file);
    batch.push({ file, lines: content.split("\n") });
    characters += content.length;
    if (characters > BATCH_CHARACTERS) {
      await searchBatch();
    }
  });
  if (batch.length > 0) {
    await searchBatch();
  }
  const took = Date.now() - startedAt;
  const summary =
    searched.length === 0
      ? `No documents ${passedOver.size > 0 ? "could be searched" : "there"}.\n`
      : `${reports.size === 0 ? "No match" : counted(reports.size, "file has a match", "files have a match")} in ${kindsOf(searched)}. Plain text files are left to rg.\n`;
  return {
    exitCode: reports.size > 0 ? 0 : 1,
    stderr: `${stderr}${summary}${passedOverLines(passedOver)}${took > SLOW_SEARCH_MS ? textOnceNote(Math.round(took / 1000)) : ""}`,
    stdout: files
      .filter((file) => reports.has(file))
      .map((file) => `${file}\n${reports.get(file) ?? ""}`)
      .join(""),
  };
}
