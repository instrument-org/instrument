import { instrumentLinkOf } from "@instrument-org/shared";
import { LINK_LABEL } from "@instrument-org/shared/link-label";

// A Markdown link, the form the composer writes a named project in:
// `[Reading](instrument://project/<id>)`. The address is checked by the
// app's own link parser, so only a link to a project counts.
const MARKDOWN_LINK = new RegExp(
  String.raw`\[${LINK_LABEL}\]\(([^)\s]+)\)`,
  "g",
);

/** The ids of the projects a message names, each once, in the order it names them. */
export function projectMentionIds(text: string): string[] {
  const ids = new Set<string>();
  for (const [, href] of text.matchAll(MARKDOWN_LINK)) {
    const link = href === undefined ? undefined : instrumentLinkOf(href);
    if (link?.kind === "project") {
      ids.add(link.name);
    }
  }
  return [...ids];
}
