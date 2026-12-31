import { displayLocale } from "@/client/lib/display-locale";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { isWindows } from "@/client/lib/utils";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How far back clearing reaches, in the order a browser's own dialog offers. */
export const TIME_RANGES = [
  {
    id: "hour",
    label: "Last hour",
    phrase: "from the last hour",
    spanMs: HOUR_MS,
  },
  {
    id: "day",
    label: "Last 24 hours",
    phrase: "from the last 24 hours",
    spanMs: DAY_MS,
  },
  {
    id: "week",
    label: "Last 7 days",
    phrase: "from the last 7 days",
    spanMs: 7 * DAY_MS,
  },
  {
    id: "fourWeeks",
    label: "Last 4 weeks",
    phrase: "from the last 4 weeks",
    spanMs: 28 * DAY_MS,
  },
  { id: "all", label: "All time", phrase: null, spanMs: null },
] as const;

export type TimeRangeId = (typeof TIME_RANGES)[number]["id"];

function timeRangeOf(id: TimeRangeId) {
  return TIME_RANGES.find((range) => range.id === id) ?? TIME_RANGES[0];
}

/** The epoch ms a range starts at, or nothing for all time. */
export function sinceOf(id: TimeRangeId, now: number): number | undefined {
  const { spanMs } = timeRangeOf(id);
  return spanMs === null ? undefined : now - spanMs;
}

/** "3 other sites", "1 other site". */
function moreSites(count: number) {
  return `${count.toLocaleString(displayLocale)} other ${count === 1 ? "site" : "sites"}`;
}

/**
 * Where the history in range came from, the way a browser says it: the
 * first site by name and how many more there are, then whether tabs the
 * person closed go with it.
 */
export function historyDetail({
  closedCount,
  count,
  hosts,
}: {
  /** How many of the tabs and tab groups closed in range can be reopened. */
  closedCount: number;
  count: number;
  hosts: string[];
}): string {
  const [first] = hosts;
  if (count === 0 || first === undefined) {
    return closedCount > 0
      ? "You won’t be able to reopen closed tabs."
      : "There’s no history from this time.";
  }
  const visited =
    hosts.length === 1
      ? `You visited ${first}`
      : `You visited ${first} and ${moreSites(hosts.length - 1)}`;
  return closedCount > 0
    ? `${visited}. You won’t be able to reopen closed tabs.`
    : `${visited}.`;
}

export function cookiesDetail(cookieSites: string[]): string {
  if (cookieSites.length === 0) {
    return "No sites have saved cookies yet.";
  }
  return "You’ll be signed out of most sites, including apps you connected by signing in.";
}

/** "12 MB", "1.4 GB", or "less than 1 MB". */
function formatCacheSize(bytes: number): string {
  const megabyte = (isWindows() ? 1024 : 1000) ** 2;
  return bytes < megabyte ? "less than 1 MB" : formatByteSize(bytes);
}

export function cacheDetail(bytes: number): string {
  if (bytes === 0) {
    return "Nothing is cached right now.";
  }
  return `Clearing it frees up ${formatCacheSize(bytes)}, though some sites may load more slowly the next time you visit.`;
}

/**
 * Said under the boxes when a range short of all time is picked along with
 * what can only be cleared from all time; nothing otherwise.
 */
export function allTimeNote({
  cache,
  range,
  siteData,
}: {
  cache: boolean;
  range: TimeRangeId;
  siteData: boolean;
}): null | string {
  if (range === "all" || (!cache && !siteData)) {
    return null;
  }
  const what =
    cache && siteData
      ? "All cookies, site data and cached files"
      : siteData
        ? "All cookies and site data"
        : "All cached files";
  return `${what} will be cleared, regardless of the time range.`;
}

/** What the toast after clearing lists under its title: each thing that went. */
export function clearedWords({
  cache,
  history,
  range,
  siteData,
}: {
  cache: boolean;
  history: boolean;
  range: TimeRangeId;
  siteData: boolean;
}): string {
  const { phrase } = timeRangeOf(range);
  const parts = [
    ...(history ? [phrase ? `history ${phrase}` : "history"] : []),
    ...(siteData ? ["cookies", "site data"] : []),
    ...(cache ? ["cached files"] : []),
  ];
  return listWords(parts);
}

/** Things a toast lists on a line of their own: "History, cookies and cached files". */
export function listWords(parts: string[]): string {
  // British English leaves out the comma before "and".
  const words = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(
    parts,
  );
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
}
