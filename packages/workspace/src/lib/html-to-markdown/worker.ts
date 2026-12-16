import { NodeHtmlMarkdown } from "node-html-markdown";
import { parentPort, workerData } from "node:worker_threads";

/** What `htmlToMarkdown` hands the worker, and what the worker answers. */
export type HtmlToMarkdownAnswer =
  | { markdown: string; ok: true }
  | { error: string; ok: false };

// Converts one page and answers. A page with thousands of elements left open
// can take the converter seconds to minutes, which on main would freeze every
// window; here `htmlToMarkdown` stops the worker when it runs too long.
// Imports nothing of the app's, so a test starts it as it is. Outside a worker
// (a module importing it plainly) it does nothing.
if (parentPort) {
  let answer: HtmlToMarkdownAnswer;
  try {
    answer = {
      markdown: NodeHtmlMarkdown.translate(workerData as string),
      ok: true,
    };
  } catch (error) {
    answer = {
      error: error instanceof Error ? error.message : String(error),
      ok: false,
    };
  }
  parentPort.postMessage(answer);
}
