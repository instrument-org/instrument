/**
 * Answers that were one page of several and whose next page the bash call never
 * asked for. The call's own result says so rather than the command's output,
 * since an agent often pipes an answer through jq, which drops both the field
 * that says there is more and anything on stderr.
 */

/** The fields services name the next page with, each empty or absent on the last. */
const NEXT_PAGE_FIELDS = new Set([
  "@odata.nextLink",
  "next_cursor",
  "next_page",
  "next_page_token",
  "next_page_url",
  "nextCursor",
  "nextLink",
  "nextPage",
  "nextPageToken",
]);

/** The fields services say with that there is another page. */
const MORE_FIELDS = new Set([
  "has_more",
  "has_next_page",
  "hasMore",
  "hasNextPage",
]);

/** The names of what a request for another page changes, and nothing else. */
const PAGING_NAME = /after|before|cursor|latest|offset|page|skip|start|token/i;

interface UnreadPage {
  line: string;
  request: Map<string, string>;
}

const unread = new WeakMap<string[], UnreadPage[]>();

/**
 * Adds to a bash call's `lines` that this answer has more pages, and takes
 * back what an earlier one added when this request is for its next page.
 */
export function noteUnreadPages(
  lines: string[],
  {
    body,
    sent,
    url,
  }: {
    body: unknown;
    /** The request's own body. */ sent: unknown;
    url: string;
  },
): void {
  const request = requestFields(url, sent);
  const pages = unread.get(lines) ?? [];
  const read = pages.filter((page) => isAnotherPage(page.request, request));
  for (const { line } of read) {
    const at = lines.indexOf(line);
    if (at !== -1) {
      lines.splice(at, 1);
    }
  }
  const left = pages.filter((page) => !read.includes(page));
  const field = nextPageField(body);
  if (field !== undefined) {
    const line = `[One page of several: ${url} has more, by its \`${field}\`. Read the rest before you say what is or is not there]`;
    lines.push(line);
    left.push({ line, request });
  }
  unread.set(lines, left);
}

/** The field of an answer that says another page follows. Rows are not looked into, since a row's fields are not the page's. */
function nextPageField(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return undefined;
  }
  const entries = Object.entries(body);
  const named = entries.find(
    ([name, value]) =>
      (NEXT_PAGE_FIELDS.has(name) && Boolean(value)) ||
      (MORE_FIELDS.has(name) && value === true),
  );
  if (named) {
    return named[0];
  }
  for (const [, value] of entries) {
    const inner = nextPageField(value);
    if (inner !== undefined) {
      return inner;
    }
  }
  return undefined;
}

/** A request as its named values: the address, each query parameter, and each value in a JSON body. */
function requestFields(url: string, sent: unknown): Map<string, string> {
  const { origin, pathname, searchParams } = new URL(url);
  const fields = new Map([["", `${origin}${pathname}`], ...searchParams]);
  const walk = (value: unknown, name: string) => {
    if (typeof value === "object" && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        walk(inner, `${name}.${key}`);
      }
    } else if (value !== undefined) {
      fields.set(name, JSON.stringify(value));
    }
  };
  walk(sent, "body");
  return fields;
}

/** Whether two requests ask for the same thing but for the page. */
function isAnotherPage(
  one: Map<string, string>,
  other: Map<string, string>,
): boolean {
  const changed = [...new Set([...one.keys(), ...other.keys()])].filter(
    (name) => one.get(name) !== other.get(name),
  );
  return (
    changed.length > 0 &&
    changed.every((name) => PAGING_NAME.test(name.split(".").at(-1) ?? ""))
  );
}
