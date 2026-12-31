import { type HistoryAction } from "@instrument-org/workspace/actions";

import { downloadsBetween } from "./download-list";
import { getHistoryStore } from "./history-store";

type Range = { limit: number; since: number; until: number };

/** How close two openings of one page or file are to read as one, as the action log takes a repeated line. */
export const REPEAT_WINDOW_MS = 60_000;

/** What makes two rows the same opening: the page, or the file and the app it opened in. */
function sameness(action: HistoryAction): string {
  switch (action.kind) {
    case "page": {
      return `page ${action.url}`;
    }
    case "open-with": {
      return `open-with ${action.path} ${action.app ?? ""}`;
    }
    case "download":
    case "file": {
      return `${action.kind} ${action.path}`;
    }
  }
}

/**
 * The history without its repeats, newest first in and out: a page or file
 * opened again within a minute of a later opening of it kept is that later
 * one. Whether a row stays depends only on the rows after it, so a longer
 * read keeps the same rows a shorter one did and a page boundary never moves.
 */
function withoutRepeats(
  newestFirst: readonly HistoryAction[],
): HistoryAction[] {
  const kept = new Map<string, number>();
  return newestFirst.filter((action) => {
    const key = sameness(action);
    const at = Date.parse(action.at);
    const later = kept.get(key);
    if (later !== undefined && later - at < REPEAT_WINDOW_MS) {
      return false;
    }
    kept.set(key, at);
    return true;
  });
}

/**
 * What the person did that the browser keeps, as Activity reads it
 * (`PersonData.readPersonHistory`): the pages and file opens
 * `history.db` keeps and the downloads the download list keeps, from `since`
 * to `until`, newest first and without repeats, `limit` of them when there
 * are that many: they are read further back each time their repeats leave
 * them short.
 */
export function personHistory(range: Range): HistoryAction[] {
  for (let limit = range.limit; ; limit *= 2) {
    const read = readHistory({ ...range, limit });
    const rows = withoutRepeats(read);
    if (rows.length >= range.limit || read.length < limit) {
      return rows.slice(0, range.limit);
    }
  }
}

/** The newest `limit` rows of the two together, repeats and all. */
function readHistory(range: Range): HistoryAction[] {
  const merged = [
    ...getHistoryStore().personHistory(range),
    ...downloadsBetween(range),
  ].toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return merged.slice(0, range.limit);
}
