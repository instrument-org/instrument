import { stripInlineMarkdown } from "@instrument-org/shared/strip-markdown";

/** A cell's words with the Markdown around them taken off, for labels and matching. */
export const plainTextOf = (markdown: string) =>
  stripInlineMarkdown(markdown).trim();
