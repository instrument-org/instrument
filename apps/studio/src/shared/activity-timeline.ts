import { folderOf } from "@/shared/window/host-path";
import { APPS_HREF } from "@/shared/window/window-tab";
import {
  chatHref,
  LINK_ADDRESSES,
  pathOf,
  SCREEN_ROUTES,
} from "@/shared/window/window-href";
import { isWebPage, type OpenTarget } from "@/shared/open-target";
// Types alone: the client opens its channel to the main process on import.
import type { RPCOutput } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { isListedAction, type Show, showOfAction } from "@/shared/history-show";
import {
  shownName,
  nameOnDisk,
  withoutWww,
  APP_NAME,
} from "@instrument-org/shared";
import {
  type ChatId,
  ChatIdSchema,
  gatherTurns,
} from "@instrument-org/workspace/client";

/**
 * History as data: what the person did and the AI requests the
 * app made, read from two logs a page at a time, put in one list newest
 * first, with each chat turn's requests gathered into one row, and the words
 * each row shows.
 */

/** One AI request, with its chat's title, which is null once the chat is gone. */
export type ActivityRequest =
  RPCOutput["workspace"]["activity"]["list"][number];

/** One thing the person did, as the action log has it. */
export type PersonAction = RPCOutput["actions"]["list"]["actions"][number];

/**
 * An action a row can say: anything the person did, and a `capped` line,
 * which says where the log stopped writing so a gap reads as one.
 */
export type ShownAction = PersonAction;

/** An action History lists (`isListedAction`). */
export type ListedAction = Exclude<ShownAction, { kind: "screen" }>;

/** Which of the two logs the list shows: both, the person's, or the AI's. */
export type ActivityView = "ai" | "all" | "yours";

/** The requests one chat turn made, newest first. */
export type Turn = {
  /** The newest request's id, which stays the turn's as older pages add to it. */
  id: string;
  requests: ActivityRequest[];
};

export type TimelineEntry =
  | { action: ListedAction; at: number; id: string; kind: "action" }
  | { at: number; id: string; kind: "turn"; turn: Turn };

export type TimelineItem =
  | TimelineEntry
  | { id: string; kind: "day"; label: string };

/** What one log has loaded so far, newest first, and whether that is all of it. */
type Loaded<T> = { complete: boolean; items: readonly T[] };

type Source = "actions" | "requests";

const NOTHING = { complete: true, items: [] };

/** The oldest time a log has loaded, or where it is complete, nothing holding the list back. */
function reachOf(complete: boolean, times: readonly number[]) {
  if (complete) {
    return -Infinity;
  }
  return times.length === 0
    ? Infinity
    : times.reduce((oldest, at) => Math.min(oldest, at));
}

/**
 * The list `view` shows from what both logs have loaded, and the logs whose
 * next page it waits on.
 *
 * Each log is read newest first a page at a time, so the list goes back
 * only as far as the log that has loaded least far: past that, the other
 * log may have entries not read yet that belong in between. The logs that
 * stop it there are the ones to read next.
 *
 * The requests gather into turns by `gatherTurns`, the rule
 * `instrument activity` reads them by too.
 */
export function timelineOf({
  actions,
  requests,
  view,
}: {
  actions: Loaded<PersonAction>;
  requests: Loaded<ActivityRequest>;
  view: ActivityView;
}): { entries: TimelineEntry[]; waitingOn: Source[] } {
  const mine = view === "ai" ? NOTHING : actions;
  const theirs = view === "yours" ? NOTHING : requests;
  const actionTimes = mine.items.map((action) => Date.parse(action.at));
  const reach = {
    actions: reachOf(mine.complete, actionTimes),
    requests: reachOf(
      theirs.complete,
      theirs.items.map((request) => request.startedAt),
    ),
  };
  const shownFrom = Math.max(reach.actions, reach.requests);

  // Two actions in the same millisecond are told apart by their order in the
  // log, which a later page never changes.
  const seen = new Map<string, number>();
  const merged = [
    ...mine.items.flatMap((action, index) => {
      const nth = seen.get(action.at) ?? 0;
      seen.set(action.at, nth + 1);
      const at = actionTimes[index] ?? 0;
      return isListedAction(action) && at >= shownFrom
        ? [{ action: { action, id: `${action.at}#${nth}` }, at }]
        : [];
    }),
    ...theirs.items.flatMap((request) =>
      request.startedAt >= shownFrom
        ? [{ at: request.startedAt, request }]
        : [],
    ),
  ].toSorted((a, b) => b.at - a.at);

  const entries = gatherTurns(merged).map((entry): TimelineEntry => {
    if (entry.kind === "action") {
      return { ...entry.action, at: entry.at, kind: "action" };
    }
    const id = entry.requests[0]?.id ?? "";
    return {
      at: entry.at,
      id,
      kind: "turn",
      turn: { id, requests: entry.requests },
    };
  });
  const waitingOn = (["actions", "requests"] as const).filter(
    (source) => reach[source] !== -Infinity && reach[source] === shownFrom,
  );
  return { entries, waitingOn };
}

/**
 * Where the paged history ends, given the live reads of what came after
 * `until`: `until` itself while each read has fewer rows than `limit`. A
 * read with `limit` rows may have left older ones out, so the history ends
 * at the time the newest read was made and takes them.
 */
export function untilAfterLive({
  limit,
  reads,
  until,
}: {
  limit: number;
  /** How many rows each live read has, and when it was read. */
  reads: readonly { count: number; readAt: number }[];
  until: number;
}): number {
  return reads.every((read) => read.count < limit)
    ? until
    : Math.max(until + 1, ...reads.map((read) => read.readAt));
}

/**
 * One log's rows where its live read meets its history, newest first: the
 * live rows after `historyUntil`, the time the history shown was read up to,
 * then the history's. A live read that starts earlier than that has rows the
 * history has too, and each shows once, as the history's.
 */
export function acrossSeam<T>({
  history,
  historyUntil,
  live,
  timeOf,
}: {
  history: readonly T[];
  historyUntil: number;
  live: readonly T[];
  timeOf: (item: T) => number;
}): T[] {
  return [...live.filter((item) => timeOf(item) > historyUntil), ...history];
}

/** Each locale's formats of a calendar date held as UTC, without and with the year. */
const dateFormats = new Map<
  string,
  Record<"withYear" | "withoutYear", Intl.DateTimeFormat>
>();

function dateFormatsFor(locale: string) {
  let formats = dateFormats.get(locale);
  if (formats === undefined) {
    const options = {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
      weekday: "long",
    } as const;
    formats = {
      withoutYear: new Intl.DateTimeFormat(locale, options),
      withYear: new Intl.DateTimeFormat(locale, {
        ...options,
        year: "numeric",
      }),
    };
    dateFormats.set(locale, formats);
  }
  return formats;
}

/**
 * A day's head as the list writes it: its weekday and date, with the year
 * only when it is not this one, after Today or Yesterday for those two.
 */
export function dayLabel(at: number, now: Date, locale: string): string {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day = new Date(at);
  const { withoutYear, withYear } = dateFormatsFor(locale);
  // A format fixes its time zone when it is made, so the day is read in the
  // computer's zone as it is now and formatted as that date in UTC.
  const date = (
    day.getFullYear() === now.getFullYear() ? withoutYear : withYear
  ).format(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
  if (at >= today.getTime()) {
    return `Today · ${date}`;
  }
  if (at >= yesterday.getTime()) {
    return `Yesterday · ${date}`;
  }
  return date;
}

/** The list with a head over each day's first entry. */
export function withDayHeads(
  entries: readonly TimelineEntry[],
  now: Date,
  locale: string,
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let last: string | undefined;
  for (const entry of entries) {
    const label = dayLabel(entry.at, now, locale);
    if (label !== last) {
      items.push({ id: `day:${label}`, kind: "day", label });
      last = label;
    }
    items.push(entry);
  }
  return items;
}

/** A row's one line: what it names, then the muted words after it. */
export type RowText = { context: string; title: string };

/** What the rows are read with: where the system keeps a deleted file, and what an app the log names is called today. */
export type Words = {
  appName: (app: { name: string; slug?: string | undefined }) => string;
  trash: string;
};

/** One name, or the first and how many more. */
const namesOf = (paths: readonly string[]) => {
  const [first] = paths;
  if (first === undefined) {
    return "";
  }
  return paths.length === 1
    ? shownName(first)
    : `${shownName(first)} and ${paths.length - 1} more`;
};

/** A page's site as a person reads it: `irs.gov`. */
function siteOf(url: string) {
  return withoutWww(URL.parse(url)?.hostname ?? url);
}

/** A page's address without its scheme: `irs.gov/refunds`. */
function shortAddress(url: string) {
  const parsed = URL.parse(url);
  if (!parsed) {
    return url;
  }
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  return `${withoutWww(parsed.hostname)}${path}`;
}

/** What a row of the person's own names, and what they did with it. */
export function actionText(action: ShownAction, words: Words): RowText {
  switch (action.kind) {
    case "folder":
    case "file": {
      return { context: "", title: shownName(action.path) };
    }
    case "open-with": {
      return {
        context: `Opened in ${action.app ?? "another app"}`,
        title: shownName(action.path),
      };
    }
    case "edit": {
      return { context: "Edited", title: shownName(action.path) };
    }
    case "move":
    case "copy": {
      return {
        context: `${action.kind === "move" ? "Moved" : "Copied"} to ${shownName(action.to)}`,
        title: namesOf(action.names),
      };
    }
    case "rename": {
      return {
        context: `Renamed from ${shownName(action.from)}`,
        title: shownName(action.to),
      };
    }
    case "trash": {
      return {
        context: `Moved to the ${words.trash}`,
        title: namesOf(action.paths),
      };
    }
    case "new-folder": {
      return { context: "New folder", title: shownName(action.path) };
    }
    case "chat": {
      return { context: "Chat", title: action.title };
    }
    case "page": {
      return {
        context: siteOf(action.url),
        title: action.title || shortAddress(action.url),
      };
    }
    case "download": {
      return {
        context: action.url
          ? `Downloaded from ${siteOf(action.url)}`
          : "Downloaded",
        title: shownName(action.path),
      };
    }
    case "app": {
      return { context: APP_CONTEXT[action.did], title: words.appName(action) };
    }
    case "account": {
      return {
        context: `${ACCOUNT_CONTEXT[action.did]}${action.by === "app" ? ` by ${APP_NAME}` : ""}`,
        title: `${action.name} account`,
      };
    }
    case "put-back": {
      return {
        context: `Restored from the ${words.trash}`,
        title: namesOf(action.paths),
      };
    }
    case "change": {
      return {
        context: changeContext(action),
        title: action.thing === "folder" ? shownName(action.name) : action.name,
      };
    }
    case "capped": {
      return action.of === "day"
        ? { context: "Not recorded", title: "The rest of the day" }
        : {
            context: "Not recorded",
            title: `${action.dropped} more ${action.dropped === 1 ? "action" : "actions"}`,
          };
    }
    case "update": {
      return { context: "Updated", title: `${APP_NAME} ${action.to}` };
    }
    case "permission": {
      return {
        context: permissionContext(action),
        title:
          action.did === "reset"
            ? "Permissions"
            : action.path === undefined
              ? (action.app ?? "")
              : shownName(action.path),
      };
    }
    case "error": {
      return {
        context: action.where ? `Error in ${action.where}` : "Error",
        title: action.message.replace(/\.$/, ""),
      };
    }
    case "screen": {
      return { context: "", title: action.name };
    }
    case "setting": {
      return {
        context:
          action.by === "app"
            ? `Changed by ${APP_NAME} to ${action.value}`
            : `Changed to ${action.value}`,
        title: action.name,
      };
    }
  }
}

const APP_CONTEXT = {
  disconnected: "Disconnected",
  removed: "Removed",
  "sign-in failed": "Couldn’t sign in",
  "signed in": "Signed in",
} as const satisfies Record<
  Extract<ShownAction, { kind: "app" }>["did"],
  string
>;

const ACCOUNT_CONTEXT = {
  added: "API key added",
  removed: "Removed",
  "sign-in failed": "Couldn’t sign in",
  "signed in": "Signed in",
  "signed out": "Signed out",
  "turned off": "Turned off",
  "turned on": "Turned on",
} as const satisfies Record<
  Extract<ShownAction, { kind: "account" }>["did"],
  string
>;

/** What a permission row says was done: a chat's answer, or a rule every chat meets. */
function permissionContext(
  action: Extract<ShownAction, { kind: "permission" }>,
) {
  if (action.id !== undefined) {
    return `${action.did === "allowed" ? "Allowed" : "Didn’t allow"} ${action.title ?? "a chat"} to use it`;
  }
  switch (action.did) {
    case "allowed": {
      return "Allowed in every chat";
    }
    case "ask first": {
      return "Ask first in every chat";
    }
    case "refused": {
      return "Not allowed in any chat";
    }
    case "removed": {
      return "Rule removed";
    }
    case "reset": {
      return "Reset";
    }
  }
}

/** The accounts Settings has a row of its own for, named "<name> account". */
const SIGNED_IN_ACCOUNTS: ReadonlySet<string> = new Set([
  APP_NAME,
  "ChatGPT",
  "Claude",
  "Grok",
]);

const THING_WORDS = {
  bookmark: "Bookmark",
  bookmarks: "Bookmarks",
  "browsing data": "Browsing data",
  chat: "Chat",
  extension: "Extension",
  folder: "Folder",
  memory: "Memory",
  project: "Project",
  workspace: "Workspace",
} as const satisfies Record<
  Extract<ShownAction, { kind: "change" }>["thing"],
  string
>;

/** What a row of a change to one of the app's own things says was done: `Chat archived`. */
function changeContext(
  action: Extract<ShownAction, { kind: "change" }>,
): string {
  const thing = THING_WORDS[action.thing];
  if (action.thing === "folder") {
    switch (action.did) {
      case "loaded": {
        return "Skills folder loaded";
      }
      case "added": {
        return `Folder added to ${action.to}`;
      }
      case "removed": {
        return action.from === undefined
          ? "Folder removed"
          : `Folder removed from ${action.from}`;
      }
    }
  }
  // Each verb is listed, and each thing where the verb reads differently by
  // it, so a new one does not compile until it is worded here.
  switch (action.did) {
    case "trashed": {
      return `${thing} deleted`;
    }
    case "moved": {
      switch (action.thing) {
        case "chat": {
          return action.to === undefined
            ? `${thing} removed from its project`
            : `${thing} moved to ${action.to}`;
        }
        case "workspace": {
          return `${thing} moved to ${action.to}`;
        }
      }
    }
    case "model changed": {
      return `${thing} model changed to ${action.to}`;
    }
    case "renamed": {
      return action.from === undefined
        ? `${thing} renamed`
        : `${thing} renamed from ${action.from}`;
    }
    case "cleared": {
      return action.to === undefined ? "Cleared" : `Cleared · ${action.to}`;
    }
    case "put back": {
      return `${thing} restored`;
    }
    case "undone": {
      return `${thing} changes undone`;
    }
    case "removed": {
      switch (action.thing) {
        case "project":
        case "workspace": {
          return `${thing} deleted`;
        }
        case "bookmark":
        case "bookmarks":
        case "extension": {
          return `${thing} removed`;
        }
      }
    }
    case "added":
    case "archived":
    case "created":
    case "forgotten":
    case "opened":
    case "restored":
    case "turned off":
    case "turned on":
    case "unarchived": {
      return `${thing} ${action.did}`;
    }
  }
}

/** What each filter is called, on the page and in the address field. */
export const SHOW_LABELS: Record<Show, string> = {
  ai: "AI usage",
  changes: "Changes",
  chats: "Chats",
  closed: "Recently closed",
  computers: "Other computers",
  files: "Files",
  pages: "Websites",
};

/**
 * What a row says, whichever log it is from. Among every other kind of row
 * (`isMixed`), an AI row says which model did what, so it does not read as
 * its chat listed again; on its own it says what the turn took too.
 */
export function entryText(
  entry: TimelineEntry,
  {
    isMixed,
    modelName,
    words,
  }: {
    isMixed: boolean;
    modelName: (id: null | string) => string;
    words: Words;
  },
): RowText {
  if (entry.kind === "action") {
    return actionText(entry.action, words);
  }
  return isMixed
    ? mixedTurnText(entry.turn, modelName)
    : turnText(entry.turn, modelName);
}

/**
 * Whether a row is a place visited, which it opens again: a page, a chat, a
 * file or a folder opened. What was done to files, what the AI did and the
 * rest are records alone.
 */
export function bringsBack(entry: TimelineEntry): boolean {
  if (entry.kind === "turn") {
    return false;
  }
  switch (entry.action.kind) {
    case "page":
    case "chat":
    case "file":
    case "folder": {
      return placeOf(entry.action) !== undefined;
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "copy":
    case "download":
    case "edit":
    case "error":
    case "move":
    case "new-folder":
    case "open-with":
    case "permission":
    case "put-back":
    case "rename":
    case "setting":
    case "trash":
    case "update": {
      return false;
    }
  }
}

/** The filter an entry shows under, besides All. */
function showOf(entry: TimelineEntry): Show {
  if (entry.kind === "turn") {
    return "ai";
  }
  return showOfAction(entry.action.kind);
}

/** Everything a search may find a person's row by: its words, and the paths and address behind them. */
function actionHaystack(action: ListedAction, words: Words): string[] {
  const { context, title } = actionText(action, words);
  const found = [title, context];
  switch (action.kind) {
    case "move":
    case "copy": {
      found.push(action.from, action.to, ...action.names);
      break;
    }
    case "rename": {
      found.push(action.from, action.to);
      break;
    }
    case "trash": {
      found.push(...action.paths);
      break;
    }
    case "page": {
      found.push(action.url);
      break;
    }
    case "download": {
      found.push(action.path, action.url ?? "");
      break;
    }
    case "folder":
    case "file":
    case "open-with":
    case "edit":
    case "new-folder": {
      found.push(action.path);
      break;
    }
    case "permission": {
      found.push(action.path ?? "", action.title ?? "");
      break;
    }
    case "put-back": {
      found.push(...action.paths);
      break;
    }
    case "change": {
      found.push(
        "from" in action ? (action.from ?? "") : "",
        "to" in action ? (action.to ?? "") : "",
      );
      break;
    }
    case "account":
    case "app":
    case "capped":
    case "chat":
    case "error":
    case "setting":
    case "update": {
      break;
    }
  }
  return found;
}

/**
 * The entries a filter and a search leave: those under the filter (all of
 * them without one) whose words, paths or address have every word of the
 * search in them, case aside.
 */
export function entriesShown(
  entries: readonly TimelineEntry[],
  {
    modelName,
    q,
    show,
    words,
  }: {
    modelName: (id: null | string) => string;
    q: string;
    show: Show | undefined;
    words: Words;
  },
): TimelineEntry[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    if (show !== undefined && showOf(entry) !== show) {
      return false;
    }
    if (terms.length === 0) {
      return true;
    }
    const haystack = (
      entry.kind === "turn"
        ? [
            ...Object.values(
              entryText(entry, {
                isMixed: show === undefined,
                modelName,
                words,
              }),
            ),
            ...entry.turn.requests.flatMap((request) => [
              request.chatTitle ?? "",
              modelOf(request) ?? "",
            ]),
          ]
        : actionHaystack(entry.action, words)
    )
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

/**
 * What More from searches for: a page's site, the folder a file is in, or
 * the chat a turn or a chat row was in. None for a row with no such place.
 */
export function moreFromOf(
  entry: TimelineEntry,
): undefined | { label: string; q: string } {
  if (entry.kind === "turn") {
    const title = leadOf(entry.turn)?.chatTitle;
    return title ? { label: title, q: title } : undefined;
  }
  const { action } = entry;
  switch (action.kind) {
    case "page": {
      const site = siteOf(action.url);
      return { label: site, q: site };
    }
    case "file":
    case "open-with":
    case "edit":
    case "new-folder":
    case "download": {
      const folder = folderOf(action.path);
      return { label: shownName(folder), q: folder };
    }
    case "folder": {
      return { label: shownName(action.path), q: action.path };
    }
    case "move":
    case "copy": {
      return { label: shownName(action.to), q: action.to };
    }
    case "rename": {
      const folder = folderOf(action.to);
      return { label: shownName(folder), q: folder };
    }
    case "put-back": {
      const first = action.paths[0];
      if (first === undefined) {
        return undefined;
      }
      const folder = folderOf(first);
      return { label: shownName(folder), q: folder };
    }
    case "chat": {
      return { label: action.title, q: action.title };
    }
    case "permission": {
      return action.title === undefined
        ? undefined
        : { label: action.title, q: action.title };
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "error":
    case "setting":
    case "trash":
    case "update": {
      return undefined;
    }
  }
}

/**
 * Where opening a row of the person's own goes: the folder or file it names
 * in Files, where files were moved or copied to with the first selected, the
 * chat (a permission's too), the page, the setting changed, Apps for an app, and the release notes for an update. Nothing for
 * an error or what went to the bin.
 */
export function placeOf(action: ListedAction): OpenTarget | undefined {
  switch (action.kind) {
    case "folder":
    case "new-folder": {
      return { href: folderHref(action.path), kind: "screen" };
    }
    case "file":
    case "edit":
    case "open-with":
    case "download": {
      return { href: fileHref(action.path), kind: "screen" };
    }
    case "rename": {
      return {
        href: folderHref(folderOf(action.to), {
          select: nameOnDisk(action.to),
        }),
        kind: "screen",
      };
    }
    case "move":
    case "copy": {
      const first = action.names[0];
      return {
        href: folderHref(
          action.to,
          first === undefined ? {} : { select: nameOnDisk(first) },
        ),
        kind: "screen",
      };
    }
    case "chat":
    case "permission":
    case "change": {
      if (action.kind === "permission" && action.id === undefined) {
        return {
          href: pathOf(LINK_ADDRESSES.setting, {
            name: action.did === "reset" ? "Reset permissions" : "Permissions",
          }),
          kind: "screen",
        };
      }
      const id = ChatIdSchema.safeParse("id" in action ? action.id : undefined);
      return id.success
        ? { href: chatHref(id.data), kind: "screen" }
        : undefined;
    }
    case "account": {
      // An account the app signs in to has a row of its own; a provider
      // with a key has a row by its name.
      return {
        href: pathOf(LINK_ADDRESSES.setting, {
          name: SIGNED_IN_ACCOUNTS.has(action.name)
            ? `${action.name} account`
            : action.name,
        }),
        kind: "screen",
      };
    }
    case "put-back": {
      const first = action.paths[0];
      return first === undefined
        ? undefined
        : {
            href: folderHref(folderOf(first), { select: nameOnDisk(first) }),
            kind: "screen",
          };
    }
    case "page": {
      return isWebPage(action.url)
        ? { kind: "page", url: action.url }
        : undefined;
    }
    case "setting": {
      return {
        href: pathOf(LINK_ADDRESSES.setting, { name: action.name }),
        kind: "screen",
      };
    }
    case "app": {
      return { href: APPS_HREF, kind: "screen" };
    }
    case "update": {
      return { href: SCREEN_ROUTES.whatsNew, kind: "screen" };
    }
    case "error":
    case "trash":
    case "capped": {
      return undefined;
    }
  }
}

/** The path a row's Copy Path puts on the clipboard: the file or folder it names. */
export function pathOfAction(action: ListedAction): string | undefined {
  switch (action.kind) {
    case "folder":
    case "new-folder":
    case "file":
    case "edit":
    case "open-with":
    case "download": {
      return action.path;
    }
    case "rename": {
      return action.to;
    }
    case "move":
    case "copy": {
      return action.to;
    }
    case "put-back": {
      // A line from an earlier build doesn't say whether it was a folder, which
      // Preview would then open as a file.
      const [only, ...rest] = action.paths;
      return rest.length === 0 && action.isFolder !== undefined
        ? only
        : undefined;
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "chat":
    case "error":
    case "page":
    case "permission":
    case "setting":
    case "trash":
    case "update": {
      return undefined;
    }
  }
}

/** Whether the path `pathOfAction` names is a file or a folder: by what the row did, or by its `isFolder` where that could be either. */
export function pathKindOfAction(action: ListedAction): "file" | "folder" {
  switch (action.kind) {
    case "folder":
    case "new-folder":
    case "move":
    case "copy": {
      return "folder";
    }
    case "put-back":
    case "rename": {
      return action.isFolder ? "folder" : "file";
    }
    case "account":
    case "app":
    case "capped":
    case "change":
    case "chat":
    case "download":
    case "edit":
    case "error":
    case "file":
    case "open-with":
    case "page":
    case "permission":
    case "setting":
    case "trash":
    case "update": {
      return "file";
    }
  }
}

type Purpose = ActivityRequest["purpose"];

/** What a turn did, by the purpose its requests were for. */
const DID: Record<Purpose, string> = {
  "account-check": "Checked an account",
  "app-search": "Searched apps",
  chat: "Answered",
  "chat-search": "Searched your chats",
  "chat-title": "Named a chat",
  "conversation-summary": "Summarized the conversation",
  "emoji-suggestion": "Suggested an emoji",
  image: "Made an image",
  "next-message": "Suggested a reply",
  "ambient-ideas": "Suggested ideas for your tabs",
  other: "Used AI",
  "project-backfill": "Sorted chats into projects",
  "project-suggestion": "Suggested a project",
  "reply-check": "Checked if a reply needs an answer",
  "run-check": "Checked a scheduled run",
  "settings-search": "Searched Settings",
  task: "Worked on a task",
  "title-check": "Checked a chat’s name",
  video: "Made a video",
  "web-search": "Searched the web",
  "work-summary": "Summarized the work",
  "x-search": "Searched X",
};

/** What a chat does when it answers, which its row leaves unsaid. */
const ANSWERS: ReadonlySet<Purpose> = new Set(["chat", "task"]);

/** The purposes that name a turn ahead of the rest of its requests, first first. */
const LEADING: readonly Purpose[] = [
  "chat",
  "task",
  "image",
  "video",
  "web-search",
  "x-search",
  "next-message",
];

/** The request that says what a turn was: its newest of the leading purpose. */
function leadOf(turn: Turn): ActivityRequest | undefined {
  for (const purpose of LEADING) {
    const lead = turn.requests.find((request) => request.purpose === purpose);
    if (lead) {
      return lead;
    }
  }
  return turn.requests[0];
}

/** The model a request shows: the one that answered when the response said, otherwise the one asked for. */
export function modelOf(request: ActivityRequest) {
  return request.modelServed ?? request.modelRequested;
}

/**
 * What an AI row says: the chat it was in, then what the turn did, the
 * model and how many requests it took. A turn in no chat is named by what
 * it did.
 */
export function turnText(
  turn: Turn,
  modelName: (id: null | string) => string,
): RowText {
  const { did, model, requests, title } = turnParts(turn, modelName);
  const facts = [did, model, requests].filter((fact): fact is string =>
    Boolean(fact),
  );
  return { context: facts.join(" · "), title };
}

/**
 * What an AI row says among every other kind of row: the chat it was in,
 * then what was done and the model that did it. A turn in no chat is named
 * by what it did.
 */
function mixedTurnText(
  turn: Turn,
  modelName: (id: null | string) => string,
): RowText {
  const lead = leadOf(turn);
  if (!lead) {
    return { context: "", title: "" };
  }
  const did = DID[lead.purpose];
  const model = modelName(modelOf(lead));
  if (lead.chatId === null) {
    return { context: model ? `With ${model}` : "", title: did };
  }
  const by = lead.purpose === "chat" ? "by" : "with";
  return {
    context: model ? `${did} ${by} ${model}` : did,
    title: lead.chatTitle ?? "Deleted chat",
  };
}

/** Whose model a turn's row shows, for the mark it wears among other kinds of row. */
export function makerOfTurn(turn: Turn): string | undefined {
  const lead = leadOf(turn);
  return lead && makerOfModel(modelOf(lead));
}

/**
 * An AI row's words apart, for a row that draws the model's mark beside its
 * name: what the turn did (none when that is its title), the model, the
 * maker whose mark it wears, and how many requests it took.
 */
export function turnParts(
  turn: Turn,
  modelName: (id: null | string) => string,
): {
  did?: string;
  maker?: string;
  model: string;
  requests: string;
  title: string;
} {
  const lead = leadOf(turn);
  const count = turn.requests.length;
  const requests = `${count} ${count === 1 ? "request" : "requests"}`;
  if (!lead) {
    return { model: "", requests, title: "" };
  }
  const id = modelOf(lead);
  const maker = makerOfModel(id);
  const did = DID[lead.purpose];
  const chat =
    lead.chatId === null ? undefined : (lead.chatTitle ?? "Deleted chat");
  // A chat's own turn needs no word for what it did: it answered, as a
  // chat does. Anything else it did says so.
  const says = chat !== undefined && !ANSWERS.has(lead.purpose);
  return {
    ...(says ? { did } : {}),
    ...(maker === undefined ? {} : { maker }),
    model: modelName(id),
    requests,
    title: chat ?? did,
  };
}

/** Model names whose maker their id does not say, by how the name starts. */
const MAKER_BY_NAME: [RegExp, string][] = [
  [/^claude/, "anthropic"],
  [/^(gpt|chatgpt|codex|o\d)/, "openai"],
  [/^(gemini|veo)/, "google"],
  [/^grok/, "xai"],
  [/^(llama|meta)/, "meta"],
  [/^(mistral|codestral|devstral)/, "mistralai"],
  [/^deepseek/, "deepseek"],
  [/^qwen/, "qwen"],
  [/^kimi/, "moonshotai"],
  [/^glm/, "z-ai"],
];

/**
 * Whose model an id names, as the maker marks are keyed: the part before
 * the slash in a catalog id (`anthropic/claude-haiku-5.5`), or for a bare
 * name a subscription reports (`claude-opus-5-5`), the maker its name says.
 * None for our own router's name or a model no rule knows.
 */
export function makerOfModel(id: null | string): string | undefined {
  if (!id) {
    return undefined;
  }
  const slash = id.indexOf("/");
  if (slash > 0) {
    const author = id.slice(0, slash);
    return author === "instrument" ? undefined : author;
  }
  const name = id.toLowerCase();
  return MAKER_BY_NAME.find(([pattern]) => pattern.test(name))?.[1];
}

/** The chat an AI row's requests were for, while it is there. */
export function chatOfTurn(turn: Turn): ChatId | undefined {
  const lead = leadOf(turn);
  const id = ChatIdSchema.safeParse(lead?.chatId);
  return id.success && lead?.chatTitle !== null ? id.data : undefined;
}

/** Where opening an AI row goes: its chat (`chatOfTurn`). */
export function turnPlaceOf(turn: Turn): OpenTarget | undefined {
  const chat = chatOfTurn(turn);
  return chat && { href: chatHref(chat), kind: "screen" };
}
