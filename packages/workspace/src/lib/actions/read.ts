import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { chatTitle } from "../chat-info";
import { readPermissionSettings } from "../permissions/rules";
import { getWorkspaceConfig } from "../workspace-config";
import { actionLog, recordAction } from "./log";
import { type Action, type HistoryAction } from "./schema";

/**
 * What the person did, as every reader takes it: the action log's lines
 * beside the pages and files the app's history keeps and the downloads its
 * download list keeps (`readPersonHistory` on the workspace's config), and
 * the permissions answered before the log kept them, which each chat's
 * grants and refusals in `permissions.json` keep.
 */

type Range = { since: number; until: number };

/** How close two openings of one page or file are to read as one, as the log takes a repeated line. */
export const REPEAT_WINDOW_MS = 60_000;

/** What makes two history rows the same opening: the page, or the file and the app it opened in. */
function sameness(action: HistoryAction): string {
  switch (action.kind) {
    case "page": {
      return `page ${action.url}`;
    }
    case "open-with": {
      return `open-with ${action.path} ${action.app ?? ""}`;
    }
    default: {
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
 * The pages and files the person opened and the files they downloaded from
 * `since` to `until`, newest
 * first and without repeats, at least `limit` of them when there are that
 * many: the history is read further each time its repeats leave it short.
 */
async function history(
  range: Range & { limit: number },
): Promise<HistoryAction[]> {
  const read = getWorkspaceConfig().readPersonHistory;
  if (!read) {
    return [];
  }
  for (let limit = range.limit; ; limit *= 2) {
    const raw = await read({ ...range, limit });
    const rows = withoutRepeats(raw);
    if (rows.length >= range.limit || raw.length < limit) {
      return rows.slice(0, range.limit);
    }
  }
}

type PageAction = Extract<HistoryAction, { kind: "page" }>;

/**
 * How many of History's newest rows a read takes at most when its caller
 * names no other bound, since its range can reach back years.
 */
export const HISTORY_READ_LIMIT = 10_000;

/**
 * The pages the person visited on a site, its host or any host under it
 * (`github.com` takes `gist.github.com`), newest first and without repeats,
 * at most `limit`: History is read further back each time what was read
 * holds fewer, never past its newest `HISTORY_READ_LIMIT` rows.
 */
export async function personPagesOn(
  site: string,
  limit: number,
): Promise<PageAction[]> {
  const isOnSite = (url: string) => {
    const host = URL.parse(url)?.hostname;
    return host === site || (host?.endsWith(`.${site}`) ?? false);
  };
  for (
    let read = Math.min(limit * 10, HISTORY_READ_LIMIT);
    ;
    read = Math.min(read * 2, HISTORY_READ_LIMIT)
  ) {
    const rows = await history({ limit: read, since: 0, until: Date.now() });
    const pages = rows.filter(
      (action): action is PageAction =>
        action.kind === "page" && isOnSite(action.url),
    );
    if (
      pages.length >= limit ||
      rows.length < read ||
      read === HISTORY_READ_LIMIT
    ) {
      return pages.slice(0, limit);
    }
  }
}

type PermissionAction = Extract<Action, { kind: "permission" }>;

/** How far apart a logged answer and the same one read from the chats' permissions may be to be one answer. */
const SAME_ANSWER_MS = 60_000;

/** What makes two answers in a chat the same: the chat, the answer and what it was about. */
function answerKey(action: PermissionAction): string {
  return JSON.stringify([
    action.id ?? "",
    action.did,
    action.path ?? "",
    action.app ?? "",
  ]);
}

/**
 * The permissions the person answered on a chat's card in a range, as the
 * chats' permissions keep them: a folder allowed from the card (a file sent
 * with a message is no answer), an app allowed, and either refused. The log
 * keeps each answer as it is given and the chat's permissions only while it
 * stands, so this reads the answers given before the log kept them; one the
 * log has too is left to the log (`withoutLogged`). A chat is named by its
 * title, and one with none to read is left out.
 */
async function answeredInChats({
  since,
  until,
}: Range): Promise<PermissionAction[]> {
  const { chats } = await readPermissionSettings();
  const answered: (Omit<PermissionAction, "title"> & { chat: string })[] = [];
  const add = (
    at: Date,
    chat: string,
    answer: Omit<PermissionAction, "at" | "id" | "kind" | "title">,
  ) => {
    const ms = at.getTime();
    if (ms >= since && ms <= until) {
      answered.push({
        ...answer,
        at: at.toISOString(),
        chat,
        id: chat,
        kind: "permission",
      });
    }
  };
  for (const [chat, { appGrants, denials, grants }] of Object.entries(chats)) {
    for (const grant of grants) {
      if (grant.source === "card") {
        add(grant.grantedAt, chat, { did: "allowed", path: grant.path });
      }
    }
    for (const grant of appGrants) {
      add(grant.grantedAt, chat, { app: grant.app, did: "allowed" });
    }
    for (const denial of denials) {
      add(denial.deniedAt, chat, {
        did: "refused",
        ...(denial.kind === "folder"
          ? { path: denial.target }
          : { app: denial.target }),
      });
    }
  }
  const titles = new Map<string, string | undefined>();
  const named: PermissionAction[] = [];
  for (const { chat, ...answer } of answered) {
    if (!titles.has(chat)) {
      const id = ChatIdSchema.safeParse(chat);
      titles.set(chat, id.success ? await chatTitle(id.data) : undefined);
    }
    const title = titles.get(chat);
    if (title !== undefined) {
      named.push({ ...answer, title });
    }
  }
  return named;
}

/** The answers read from the chats' permissions that the log does not have already. */
function withoutLogged(
  answered: readonly PermissionAction[],
  logged: readonly Action[],
): PermissionAction[] {
  const times = new Map<string, number[]>();
  for (const action of logged) {
    if (action.kind === "permission") {
      const key = answerKey(action);
      times.set(key, [...(times.get(key) ?? []), Date.parse(action.at)]);
    }
  }
  return answered.filter((answer) => {
    const at = Date.parse(answer.at);
    return !(times.get(answerKey(answer)) ?? []).some(
      (each) => Math.abs(each - at) < SAME_ANSWER_MS,
    );
  });
}

/**
 * Records the person's answer on a chat's card as it is taken, so it stays
 * in History once the chat's permissions no longer hold it. A chat with no
 * title to read is named by none.
 */
export async function recordAnswer(
  chatId: ChatId,
  answer: Pick<PermissionAction, "app" | "did" | "path">,
): Promise<void> {
  const title = await chatTitle(chatId).catch(() => undefined);
  recordAction({
    ...answer,
    id: chatId,
    kind: "permission",
    ...(title === undefined ? {} : { title }),
  });
}

/**
 * Writes into the log, each at its own time, the answers a chat gave that
 * only its permissions keep, before those go (the chat trashed, every rule
 * reset), so its past stays in History.
 */
export async function keepAnswersOf(chats: readonly string[]): Promise<void> {
  if (getWorkspaceConfig().mayKeepHistory?.() === false) {
    return;
  }
  const wanted = new Set(chats);
  const answered = (
    await answeredInChats({ since: 0, until: Date.now() })
  ).filter((answer) => answer.id !== undefined && wanted.has(answer.id));
  if (answered.length === 0) {
    return;
  }
  const since = Math.min(...answered.map((answer) => Date.parse(answer.at)));
  const logged = await actionLog().read({ since: since - SAME_ANSWER_MS });
  actionLog().recordPast(withoutLogged(answered, logged));
}

const oldestFirst = (a: Action, b: Action) =>
  Date.parse(a.at) - Date.parse(b.at);

const newestFirst = (a: Action, b: Action) =>
  Date.parse(b.at) - Date.parse(a.at);

/**
 * Everything the person did from `since` to `until` (now when absent),
 * oldest first: all of the log, and the newest `limit` of the history's
 * pages, files and downloads.
 */
export async function readActions({
  limit = HISTORY_READ_LIMIT,
  since,
  until = Date.now(),
}: {
  limit?: number;
  since: number;
  until?: number;
}): Promise<Action[]> {
  const [logged, answered] = await Promise.all([
    actionLog().read({ since, until }),
    answeredInChats({ since, until }),
  ]);
  return [
    ...logged,
    ...(await history({ limit, since, until })),
    ...withoutLogged(answered, logged),
  ].toSorted(oldestFirst);
}

/**
 * A page of what the person did from `since` to `until`, newest first:
 * `limit` of it after the first `skip`, and whether older is left. The log
 * and the history are read only as far as the page reaches, since the
 * newest `skip + limit` of them all are among the newest that many of each.
 */
export async function readActionsNewestFirst({
  limit,
  since,
  skip,
  until,
}: {
  limit: number;
  since: number;
  skip: number;
  until: number;
}): Promise<{ actions: Action[]; more: boolean }> {
  const reach = skip + limit;
  const [logged, answered] = await Promise.all([
    actionLog().newestFirst({ limit: reach, since, skip: 0, until }),
    answeredInChats({ since, until }),
  ]);
  // One past the reach says whether any is left beyond it.
  const kept = await history({ limit: reach + 1, since, until });
  const merged = [
    ...logged.actions,
    ...kept,
    ...withoutLogged(answered, logged.actions),
  ].toSorted(newestFirst);
  return {
    actions: merged.slice(skip, reach),
    more: logged.more || merged.length > reach,
  };
}
