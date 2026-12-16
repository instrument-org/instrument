import { type Worker, type WorkerOptions } from "node:worker_threads";

import { type HtmlToMarkdownAnswer } from "./worker";

/**
 * Starts the conversion worker. The host supplies it because only the host
 * knows where the worker's code is: Studio's build emits it as its own chunk.
 */
export type HtmlToMarkdownWorkerFactory = (options: WorkerOptions) => Worker;

/** Longest a page may take to convert before the worker is stopped. */
const HTML_TO_MARKDOWN_TIMEOUT_MS = 15_000;

let factory: HtmlToMarkdownWorkerFactory | undefined;

/** Converts pages in a worker from now on. */
export function setHtmlToMarkdownWorkerFactory(
  next: HtmlToMarkdownWorkerFactory,
): void {
  factory = next;
}

/**
 * The page as Markdown. With a worker factory set, the conversion runs off
 * this thread and is stopped after `timeoutMs` or when `signal` aborts, which
 * rejects; without one (tests, scripts) it runs here.
 */
export async function htmlToMarkdown(
  html: string,
  {
    signal,
    timeoutMs = HTML_TO_MARKDOWN_TIMEOUT_MS,
  }: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<string> {
  if (!factory) {
    // Loaded with the first page converted rather than with the app.
    const { NodeHtmlMarkdown } = await import("node-html-markdown");
    return NodeHtmlMarkdown.translate(html);
  }
  const answer = await inWorker(factory, html, timeoutMs, signal);
  if (!answer.ok) {
    throw new Error(answer.error);
  }
  return answer.markdown;
}

function inWorker(
  start: HtmlToMarkdownWorkerFactory,
  html: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<HtmlToMarkdownAnswer> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = start({ name: "html-to-markdown", workerData: html });
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.removeAllListeners();
      // An error after this one has nowhere to go.
      worker.on("error", () => {});
      void worker.terminate();
      settle();
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(
          new Error(
            `Converting the page took longer than ${(timeoutMs / 1000).toString()} s`,
          ),
        );
      });
    }, timeoutMs);
    const onAbort = () => {
      finish(() => {
        const reason: unknown = signal?.reason;
        reject(
          reason instanceof Error
            ? reason
            : new Error("Conversion was canceled"),
        );
      });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.once("message", (answer: HtmlToMarkdownAnswer) => {
      finish(() => {
        resolve(answer);
      });
    });
    worker.once("error", (error: unknown) => {
      finish(() => {
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
    worker.once("exit", (code) => {
      finish(() => {
        reject(
          new Error(
            `The conversion worker ended with ${code.toString()} before answering`,
          ),
        );
      });
    });
  });
}
