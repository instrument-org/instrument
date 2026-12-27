import { createRequire } from "node:module";

import { runInWorker, type WorkerFactory } from "../run-in-worker";
import { type PageRange, pagesIn } from "./page-ranges";
import {
  type PdfAnswer,
  type PdfJob,
  type PdfPage,
  type PdfProgress,
} from "./pdfium";
import { type PdfWorkerData, type PdfWorkerMessage } from "./worker";

/** Longest one page may take, starting PDFium and opening the file included. */
const PAGE_TIMEOUT_MS = 5000;

let host:
  | undefined
  | { pageTimeoutMs?: number; start: WorkerFactory; wasmPath: string };

/**
 * Reads PDFs in a worker from now on, with the PDFium at `wasmPath`: Studio
 * ships one copy, beside the app rather than in this package.
 */
export function setPdfWorker(next: NonNullable<typeof host>) {
  host = next;
}

/**
 * One job done with one PDF, off this thread once `setPdfWorker` was called
 * and here otherwise (tests, scripts). Rejects when a page runs too long,
 * `signal` aborts or PDFium fails.
 */
async function runJob(
  job: PdfJob,
  say: (progress: PdfProgress) => void,
  signal: AbortSignal | undefined,
): Promise<PdfAnswer> {
  if (!host) {
    const { runPdfJob } = await import("./pdfium");
    return runPdfJob(
      job,
      createRequire(import.meta.url).resolve("@embedpdf/pdfium/pdfium.wasm"),
      say,
    );
  }
  const last = await runInWorker<PdfWorkerMessage>({
    doing: "Reading the PDF",
    name: "pdf-pages",
    onProgress: (message) => {
      // The worker posts nothing else.
      const said = message as PdfWorkerMessage;
      if (said.kind === "progress") {
        say(said.progress);
        return true;
      }
      return false;
    },
    signal,
    start: host.start,
    timeoutMs: host.pageTimeoutMs ?? PAGE_TIMEOUT_MS,
    workerData: { job, wasmPath: host.wasmPath } satisfies PdfWorkerData,
  });
  if (last.kind !== "answer") {
    throw new Error(
      last.kind === "error" ? last.error : "Reading the PDF ended early",
    );
  }
  return last.answer;
}

type PagesOf<Kind extends PdfPage["kind"]> = Extract<PdfPage, { kind: Kind }>[];

export type PdfPages<Kind extends PdfPage["kind"]> =
  | {
      /** Pages that failed or never finished. */
      failed: number[];
      pageCount: number;
      pages: PagesOf<Kind>;
      state: "done";
    }
  | { state: "locked" | "unreadable" };

/** The text of `ranges`, stopping past `textLimit` characters or at `stopAt`. */
export function pdfText(options: {
  pdf: Uint8Array;
  ranges: PageRange[];
  signal?: AbortSignal;
  stopAt?: number;
  textLimit?: number;
}): Promise<PdfPages<"text">> {
  return throughPages("text", options, (rest, soFar) => ({
    ...rest,
    kind: "text",
    textLimit:
      (options.textLimit ?? Infinity) -
      soFar.reduce((total, { text }) => total + text.length, 0),
  }));
}

/** `ranges` drawn, `scale` times the size a model is shown a page at. */
export function pdfPictures(options: {
  pdf: Uint8Array;
  ranges: PageRange[];
  scale?: number;
  signal?: AbortSignal;
  stopAt?: number;
}): Promise<PdfPages<"drawn">> {
  return throughPages("drawn", options, (rest) => ({
    ...rest,
    kind: "draw",
    scale: options.scale ?? 1,
  }));
}

/**
 * Goes through pages, taking the job up again after one that fails or never
 * finishes, so a bad page costs itself alone. Rejects where the file fails
 * before any page does.
 */
async function throughPages<Kind extends PdfPage["kind"]>(
  kind: Kind,
  {
    pdf,
    ranges,
    signal,
    stopAt = Infinity,
  }: {
    pdf: Uint8Array;
    ranges: PageRange[];
    signal?: AbortSignal;
    stopAt?: number;
  },
  jobFor: (
    rest: {
      pdf: Uint8Array;
      ranges: PageRange[];
      skip: number;
      stopAt: number;
    },
    soFar: PagesOf<Kind>,
  ) => PdfJob,
): Promise<PdfPages<Kind>> {
  const pages: PagesOf<Kind> = [];
  const failed: number[] = [];
  let pageCount: number | undefined;
  for (;;) {
    const skip = pages.length + failed.length;
    try {
      const answer = await runJob(
        jobFor({ pdf, ranges, skip, stopAt }, pages),
        (progress) => {
          if (progress.kind === "opened") {
            pageCount = progress.pageCount;
          } else if (progress.kind === kind) {
            // The kind just checked is the one `Kind` names.
            pages.push(progress as PagesOf<Kind>[number]);
          }
        },
        signal,
      );
      if (answer.state !== "done") {
        return { state: answer.state };
      }
      break;
    } catch (error) {
      signal?.throwIfAborted();
      const bad =
        pageCount === undefined
          ? undefined
          : pagesIn(ranges, pageCount)[pages.length + failed.length];
      if (bad === undefined) {
        throw error;
      }
      failed.push(bad);
      if (Date.now() > stopAt) {
        break;
      }
    }
  }
  return { failed, pageCount: pageCount ?? 0, pages, state: "done" };
}
