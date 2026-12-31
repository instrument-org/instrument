import { z } from "zod";

/** A page OpenAI's hosted search found, with the parts of it that matched. */
export interface SearchPage {
  text: string;
  title?: string;
  url: string;
}

const SearchFinishedSchema = z.object({
  item: z.object({
    results: z.array(z.unknown()),
    type: z.literal("web_search_call"),
  }),
  type: z.literal("response.output_item.done"),
});

const PageSchema = z.object({
  snippet: z.string(),
  title: z.string().nullish(),
  url: z.string(),
});

// ChatGPT's own reference to a result, `cite` and the result's number between
// private-use characters, which means nothing outside ChatGPT.
const CITATION_MARKER = /\u{E200}[^\u{E201}]*\u{E201}/gu;

// The length the search cut the text to, which it writes ahead of the text.
const WORD_LIMIT = /^\s*\[wordlim: \d+\]\s*/;

// When the page was published and last read, ahead of the text on its line.
const DATES = /^((?:Published: [^;\n]+; )?Crawled: [^;\n]+);\s*/;

/**
 * The pages a finished search found, read from one event of a Responses API
 * stream that asked for `web_search_call.results`. Undefined for every other
 * event, and for a search that finished without saying what it found; a search
 * that found nothing is an empty list. The AI SDK leaves the results out of
 * the parts it makes of the stream, so this reads the event itself.
 *
 * A page's text opens with when OpenAI last read it ("Crawled: today"), which
 * stays, on its own line, as the only date most of these pages have.
 */
export function searchPagesIn(event: unknown): SearchPage[] | undefined {
  const finished = SearchFinishedSchema.safeParse(event);
  if (!finished.success) {
    return undefined;
  }
  return finished.data.item.results.flatMap((result) => {
    const page = PageSchema.safeParse(result);
    if (!page.success) {
      return [];
    }
    const { snippet, title, url } = page.data;
    return [
      {
        text: snippet
          .replace(CITATION_MARKER, "")
          .replace(WORD_LIMIT, "")
          .replace(DATES, "$1\n\n")
          .trim(),
        ...(title ? { title } : {}),
        url,
      },
    ];
  });
}
