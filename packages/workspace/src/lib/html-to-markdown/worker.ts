import { parentPort, workerData } from "node:worker_threads";

// With its extension, since a test runs this file in Node from source.
import { convertHTMLToMarkdown } from "./html-markdown.ts";

/** What `htmlToMarkdown` hands the worker, and what the worker answers. */
export type HtmlToMarkdownAnswer =
  | { markdown: string; ok: true }
  | { error: Error; ok: false };

// Converts one page and answers. The converter reads a page in one pass, but
// a page it handles badly would hold the workspace host's thread, and every
// chat with it, if it ran there; here `htmlToMarkdown` stops the worker when
// it runs too long, well inside the host's 30 s budget
// (`HOST_UNANSWERED_PINGS_LIMIT`). Imports only the
// converter, so a test starts it as it is. Outside a worker (a module
// importing it plainly) it does nothing.
if (parentPort) {
  let answer: HtmlToMarkdownAnswer;
  try {
    answer = {
      markdown: convertHTMLToMarkdown(workerData as string),
      ok: true,
    };
  } catch (error) {
    answer = {
      error: error instanceof Error ? error : new Error(String(error)),
      ok: false,
    };
  }
  parentPort.postMessage(answer);
}
