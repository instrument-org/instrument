import { z } from "zod";

import { type PageCheck } from "./agent-browser-checks";

/**
 * What the current tab has to print: `none` for a tab no page was opened in,
 * `error` for the browser's own page over one that failed to load. A page
 * written into a blank tab by a script counts as one, and so does whatever
 * holds a frame commands are pointed at.
 */
const SCRIPT = `(() => {
  if (window.top !== window) return "page";
  if (location.protocol === "chrome-error:") return "error";
  const body = document.body;
  return location.href === "about:blank" && !body?.childElementCount && !body?.textContent.trim() ? "none" : "page";
})()`;

/**
 * Run ahead of `pdf`, which the CLI answers with a check mark whatever the
 * tab shows: a blank sheet, or the browser's error page.
 */
export const PAGE_TO_PRINT: PageCheck<"error" | "none" | "page"> = {
  answer: z
    .object({ result: z.enum(["error", "none", "page"]) })
    .transform(({ result }) => result),
  args: ["--json", "eval", SCRIPT],
  request: { action: "evaluate", script: SCRIPT },
};

/** How long that may take; a page that does not answer is printed as it is. */
export const PAGE_TO_PRINT_TIMEOUT_MS = 2000;

/** Why `pdf` saves nothing, by what the tab shows. */
export const PDF_REFUSALS = {
  error:
    "agent-browser: no PDF saved: the page did not load, and the tab shows the browser's error page.\n",
  none: "agent-browser: no PDF saved: no page is open. Open the page first.\n",
};
