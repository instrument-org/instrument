// A Markdown file's front matter as text, taken apart into its fences and
// what they hold.

import { CLOSING_FENCE, OPENING_FENCE } from "@instrument-org/shared";

/** Front matter by its parts: the opening fence, what it holds, and the closing fence. */
const FENCES = new RegExp(
  `^(${OPENING_FENCE})([\\s\\S]*?)(\\r?\\n${CLOSING_FENCE}(?:\\r?\\n)?)$`,
);

/** Front matter taken apart: its fences, and what is between them. */
export function splitFences(fm: string) {
  const parts = FENCES.exec(fm);
  const inner = parts?.[2] ?? "";
  return {
    close: parts?.[3] ?? "\n---\n",
    inner,
    nl: inner.includes("\r\n") ? "\r\n" : "\n",
    open: parts?.[1] ?? "---\n",
  };
}
