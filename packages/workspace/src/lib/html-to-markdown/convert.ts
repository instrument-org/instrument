import { runInWorker, type WorkerFactory } from "../run-in-worker";
import { type ConvertedPage } from "./html-markdown";
import { type HtmlToMarkdownAnswer } from "./worker";

/** Longest a page may take to convert before the worker is stopped. */
const HTML_TO_MARKDOWN_TIMEOUT_MS = 15_000;

let factory: undefined | WorkerFactory;

/** Converts pages in a worker from now on. */
export function setHtmlToMarkdownWorkerFactory(next: WorkerFactory): void {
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
): Promise<ConvertedPage> {
  if (!factory) {
    // Loaded with the first page converted rather than with the app.
    const { convertPage } = await import("./html-markdown");
    return convertPage(html);
  }
  const answer = await runInWorker<HtmlToMarkdownAnswer>({
    doing: "Converting the page",
    name: "html-to-markdown",
    signal,
    start: factory,
    timeoutMs,
    workerData: html,
  });
  if (!answer.ok) {
    throw answer.error;
  }
  return answer.page;
}
