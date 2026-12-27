import path from "node:path";

import { formatBytes } from "../format-bytes";
import { downloadedOffice, ownOffice } from "../office/install";
import { COMPOUND_FILE } from "../document-text/kinds";
import { officeArtifact } from "../office/manifest";
import { type PageRange } from "../pdf-pages/page-ranges";
import { runInWorker, type WorkerFactory } from "../run-in-worker";
import { estimatedTokensOf } from "../tool-result-clearing";
import { quoted } from "./phrases";
import { type OfficeAnswer, type OfficeJob } from "./read-office";
import { type OfficeWorkerMessage } from "./worker";

/** The most characters one read of an Office file gives, as of a PDF. */
const MAX_TEXT = 60_000;
/** The least, where a chat is all but full. */
const LEAST_TEXT = 1500;
/** What a read of an Office file asks room for. */
export const OFFICE_READ_TOKENS = Math.ceil(estimatedTokensOf(MAX_TEXT));

/** Longest a file may take, some way past a workbook of a million rows. */
const TIMEOUT_MS = 30_000;
/** Memory for a worker, so one file cannot use up what the app has. */
const WORKER_MEMORY_MB = 1024;

/** What each kind of file is converted to, to be read here. */
const KINDS = {
  excel: { name: "Excel", to: "xlsx" },
  powerpoint: { name: "PowerPoint", to: "pptx" },
  word: { name: "Word", to: "docx" },
} as const;

const EXTENSIONS =
  /\.(?:doc|docm|docx|dotm|dotx|odp|ods|odt|potm|potx|ppsm|ppsx|ppt|pptm|pptx|rtf|xls|xlsm|xlsx|xltm|xltx)$/i;

/**
 * Whether a file is one to read here: by its first bytes, where its name says
 * Office or says nothing. A file named so that holds plain text (a CSV or web
 * page saved as `.xls`) is text.
 */
export function isOfficeFile(filePath: string, head: Buffer): boolean {
  if (head.length < 4) {
    return false;
  }
  const named = EXTENSIONS.test(filePath);
  if (head.toString("latin1", 0, 5) === "{\\rtf") {
    return named;
  }
  const container =
    head.readUInt32BE(0) === COMPOUND_FILE ||
    head.toString("latin1", 0, 4) === "PK\u0003\u0004";
  return container && (named || !/\.[^./\\]+$/.test(filePath));
}

let start: undefined | WorkerFactory;

/** Reads Office files in a worker from now on. */
export function setOfficeTextWorkerFactory(next: undefined | WorkerFactory) {
  start = next;
}

/** Off this thread once a host gave a worker, and here otherwise (tests, scripts). */
async function runJob(
  job: OfficeJob,
  signal: AbortSignal,
): Promise<OfficeAnswer> {
  if (!start) {
    const { runOfficeJob } = await import("./read-office");
    return runOfficeJob(job);
  }
  const last = await runInWorker<OfficeWorkerMessage>({
    doing: "Reading it",
    name: "office-text",
    resourceLimits: { maxOldGenerationSizeMb: WORKER_MEMORY_MB },
    signal,
    start,
    timeoutMs: TIMEOUT_MS,
    workerData: job,
  });
  if (last.kind === "error") {
    throw new Error(last.error);
  }
  return last.answer;
}

/** That LibreOffice is still to be downloaded, for beside a command that needs it. */
async function officeNote(): Promise<string> {
  if (downloadedOffice() ?? (await ownOffice())) {
    return "";
  }
  const artifact = officeArtifact();
  return artifact
    ? ` (LibreOffice, which does it, is not on this computer yet: its first use downloads about ${formatBytes(artifact.bytes)} and takes a while)`
    : " (which needs LibreOffice, and there is none for this computer to download)";
}

/**
 * An Office file's text for the agent, within `room` tokens, or a sentence
 * saying why there is none and what to do next.
 */
export async function readOfficeFile({
  bytes,
  filePath,
  limit,
  offset,
  room,
  signal,
  slides,
}: {
  bytes: Buffer;
  filePath: string;
  limit: number | undefined;
  offset: number | undefined;
  room: number;
  signal: AbortSignal;
  slides: undefined | { ranges: PageRange[]; typed: string };
}): Promise<{ content: string; summary: string } | { refused: string }> {
  const textRoom = Math.max(
    LEAST_TEXT,
    Math.min(MAX_TEXT, Math.floor(room / estimatedTokensOf(1))),
  );
  const note = await officeNote();
  let answer: OfficeAnswer;
  try {
    answer =
      bytes.toString("latin1", 0, 5) === "{\\rtf"
        ? { kind: "word", state: "older" }
        : await runJob(
            {
              asked: {
                // A model that fills these in on every call means the start.
                limit: limit !== undefined && limit > 0 ? limit : undefined,
                offset: offset !== undefined && offset > 1 ? offset : undefined,
                room: textRoom,
              },
              bytes,
              filePath,
              officeNote: note,
              slides,
            },
            signal,
          );
  } catch (error) {
    signal.throwIfAborted();
    return {
      refused: `\`${filePath}\` could not be read: ${error instanceof Error ? error.message : String(error)}. It may be damaged, or too large to read here: try it once in \`python\` (python-docx, python-pptx or openpyxl), and if that fails too, tell the user it needs to be sent or downloaded again.`,
    };
  }
  switch (answer.state) {
    case "locked": {
      return {
        refused: `\`${filePath}\` is locked with a password, so nothing in it can be read. Ask the user for a copy saved without one, or for the password: \`python\` with msoffcrypto-tool (from \`pip\`) unlocks a copy with it.`,
      };
    }
    case "none-there": {
      return { refused: `\`${filePath}\` has ${answer.of}.` };
    }
    case "not-office": {
      return {
        refused: `\`${filePath}\` is not a Word, PowerPoint or Excel file, whatever its name says. \`file ${quoted(filePath)}\` tells what it is, and \`unzip -l ${quoted(filePath)}\` lists what is in it if it is a ZIP.`,
      };
    }
    case "older": {
      const { name, to } = KINDS[answer.kind];
      return {
        refused: `\`${filePath}\` is in a format this tool does not open: an older ${name} one, RTF or OpenDocument. Run \`office convert ${quoted(filePath)} --to ${to} --out converted\` in your work folder${note} and read \`./converted/${path.parse(filePath).name}.${to}\`.`,
      };
    }
    case "read": {
      return {
        content: answer.content,
        summary:
          textRoom < MAX_TEXT && answer.isCut
            ? `${answer.summary} Less is shown than usual, to fit the room left in this chat.`
            : answer.summary,
      };
    }
  }
}
