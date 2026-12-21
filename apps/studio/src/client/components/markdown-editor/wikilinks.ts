import { remarkWikilinks } from "@/client/lib/remark-wikilinks";
import { readWikilink, wikilinkHref } from "@/shared/wikilinks";
import { linkSchema } from "@milkdown/kit/preset/commonmark";
import { $remark } from "@milkdown/kit/utils";

/** Reads Obsidian's `[[Note]]` links as links (`remark-wikilinks.ts`). */
export const wikilinkSyntax = $remark("remarkWikilinks", () => remarkWikilinks);

/**
 * The link mark with the wikilink it was read from, as `wikilink`: written
 * back as that wikilink, with its words as the alias once they are changed,
 * for as long as it still names the note it was read as. Given another
 * address, it is written as any Markdown link.
 */
export const wikilinkMark = linkSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    attrs: { ...base.attrs, wikilink: { default: null } },
    parseMarkdown: {
      match: base.parseMarkdown.match,
      runner: (state, node, markType) => {
        state.openMark(markType, {
          href: typeof node.url === "string" ? node.url : "",
          title: typeof node.title === "string" ? node.title : null,
          wikilink: typeof node.wikilink === "string" ? node.wikilink : null,
        });
        state.next(node.children);
        state.closeMark(markType);
      },
    },
    toMarkdown: {
      match: base.toMarkdown.match,
      runner: (state, mark, node) => {
        const raw: unknown = mark.attrs.wikilink;
        const link = typeof raw === "string" ? readWikilink(raw) : undefined;
        if (
          typeof raw !== "string" ||
          !link ||
          wikilinkHref(link) !== mark.attrs.href
        ) {
          base.toMarkdown.runner(state, mark, node);
          return;
        }
        state.withMark(mark, "wikilink", undefined, { wikilink: raw });
      },
    },
  };
});
