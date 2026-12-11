import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type BrowserTargetId } from "../../types";
import { lastBrowserAgentActivity } from "../browser-agent-activity";
import { actsIn } from "../tab-activity";
import { getWorkspaceConfig } from "../workspace-config";
import { chatTabs, workingIn } from "./chat-tabs";
import { liveTabTitles, tabPage } from "./tab-page";

/**
 * Google account numbers by the address each was asked for with
 * (`authuser=<email>`), learned since launch from where a tab asked for one
 * landed (`/u/<n>/`). Kept in memory only: after a relaunch a request by
 * email matches no tab until a tab opened for it lands again, and so opens
 * one of its own, as before reuse.
 */
const googleAccounts = new Map<string, string>();

/** The address each tab an agent sent somewhere was last asked to go to, by the id agents name the tab by. */
const askedFor = new Map<string, string>();

/** How many tabs' asked-for addresses are kept; the oldest go first past it. */
const ASKED_KEPT = 256;

/**
 * Keeps the address an agent sent a tab to, for learning which
 * Google account an `authuser=<email>` address lands on (`siteAccountKey`).
 */
export function noteTabAskedFor(tabId: string, url: string): void {
  askedFor.delete(tabId);
  askedFor.set(tabId, url);
  for (const oldest of askedFor.keys()) {
    if (askedFor.size <= ASKED_KEPT) {
      break;
    }
    askedFor.delete(oldest);
  }
}

function isGoogleHost(host: string): boolean {
  return host === "google.com" || host.endsWith(".google.com");
}

/**
 * The account a Google address names, as written: the `/u/<n>/` in its
 * path, else its `authuser`, an email or a number. Undefined for none.
 */
function googleAccountOf(url: URL): string | undefined {
  const index = /\/u\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
  return index ?? url.searchParams.get("authuser")?.toLowerCase() ?? undefined;
}

/** Learns the account number an `authuser=<email>` address landed on, from the tab asked for it. */
export function learnGoogleAccount(asked: string, landed: string): void {
  const from = parseWebUrl(asked);
  const to = parseWebUrl(landed);
  if (
    from === undefined ||
    to === undefined ||
    from.origin !== to.origin ||
    !isGoogleHost(from.hostname)
  ) {
    return;
  }
  const email = from.searchParams.get("authuser")?.toLowerCase();
  const index = /\/u\/(\d+)(?:\/|$)/.exec(to.pathname)?.[1];
  if (email?.includes("@") && index !== undefined) {
    googleAccounts.set(email, index);
  }
}

function parseWebUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The site and account an address is on, which tab reuse matches tabs by:
 * its origin, and on a Google app (`*.google.com`) the account, `0` where
 * the address names none, since Google opens the first account there. An
 * email learned to land on a number (`learnGoogleAccount`) reads as that
 * number. Undefined for an address that is not a web page's.
 */
export function siteAccountKey(url: string): string | undefined {
  const parsed = parseWebUrl(url);
  if (parsed === undefined) {
    return undefined;
  }
  if (!isGoogleHost(parsed.hostname)) {
    return parsed.origin;
  }
  const account = googleAccountOf(parsed) ?? "0";
  return `${parsed.origin} ${googleAccounts.get(account) ?? account}`;
}

/** The site and account of a key, in words: `mail.google.com, account 1`. */
function siteWords(url: string): string {
  const parsed = parseWebUrl(url);
  if (parsed === undefined) {
    return url;
  }
  if (!isGoogleHost(parsed.hostname)) {
    return parsed.host;
  }
  const account = googleAccountOf(parsed) ?? "0";
  return `${parsed.host}, account ${googleAccounts.get(account) ?? account}`;
}

/** A tab of the chat's group as reuse weighs it. */
export interface ReuseCandidate {
  id: string;
  /**
   * Another session's turn running now sent it a command (`workingIn`), or
   * its page is in the middle of something going elsewhere loses (sound, a
   * download, a call: `isGuestBusy`).
   */
  isBusy: boolean;
  /** It is the tab up on the side with the keyboard of the chat's group on screen: the one the person is working in. */
  isWorkedIn: boolean;
  /** When an agent last worked in it, or 0 for not since launch. */
  lastUsedAt: number;
  title: string;
  url: string;
}

/**
 * The tab to go to `url` in instead of opening one: a tab of the group on
 * the same site and account, neither the one the person is working in nor
 * busy with another session, the one an agent used last. Undefined where none is, or `url` is
 * not a web page's.
 */
export function pickTabToReuse(
  url: string,
  candidates: readonly ReuseCandidate[],
): ReuseCandidate | undefined {
  const key = siteAccountKey(url);
  if (key === undefined) {
    return undefined;
  }
  return candidates
    .filter(
      (tab) =>
        !tab.isWorkedIn && !tab.isBusy && siteAccountKey(tab.url) === key,
    )
    .toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
}

/** A tab reuse picked, with what it showed and the site and account it was picked for, in words. */
export interface ReusedTab {
  id: string;
  site: string;
  targetId: BrowserTargetId;
  title: string;
  url: string;
}

/** A tab of the chat's group as reuse weighs it, with the page it draws. */
interface GroupTab {
  candidate: ReuseCandidate;
  targetId: BrowserTargetId;
}

/**
 * The chat's group's page tabs as reuse weighs them, read from the window
 * and what agents did in each, the person's own tabs included. Undefined
 * with no window to ask.
 */
async function groupTabs(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<GroupTab[] | undefined> {
  const window = await chatTabs(chatId);
  if (window === undefined) {
    return undefined;
  }
  const { browser } = getWorkspaceConfig();
  const titles = await liveTabTitles(browser);
  return window.pages.map((listed) => {
    const { id } = listed;
    const page = tabPage(browser, listed.targetId, { listed, titles });
    const at = page.url ?? listed.url;
    const asked = askedFor.get(id);
    if (asked !== undefined) {
      learnGoogleAccount(asked, at);
    }
    const lastAct = actsIn(id)[0]?.at;
    return {
      candidate: {
        id,
        isBusy:
          workingIn(id).some((act) => act.sessionId !== sessionId) ||
          browser.isGuestBusy(listed.targetId),
        isWorkedIn: window.workedIn === id,
        lastUsedAt: Math.max(
          lastAct ?? 0,
          lastBrowserAgentActivity(listed.targetId) ?? 0,
        ),
        title: page.title ?? listed.title,
        url: at,
      } satisfies ReuseCandidate,
      targetId: listed.targetId,
    };
  });
}

/** The tab `pickTabToReuse` takes among `tabs` for `url`, as a `ReusedTab`. */
function reusedAmong(url: string, tabs: GroupTab[]): ReusedTab | undefined {
  const picked = pickTabToReuse(
    url,
    tabs.map(({ candidate }) => candidate),
  );
  const targetId = tabs.find(({ candidate }) => candidate === picked)?.targetId;
  return picked === undefined || targetId === undefined
    ? undefined
    : {
        id: picked.id,
        site: siteWords(url),
        targetId,
        title: picked.title,
        url: picked.url,
      };
}

/**
 * The tab of the chat's group a session going to `url` should go to it in,
 * in place of opening one (`pickTabToReuse`). Undefined with no window to
 * ask.
 */
export async function tabToReuse({
  chatId,
  sessionId,
  url,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
  url: string;
}): Promise<ReusedTab | undefined> {
  if (siteAccountKey(url) === undefined) {
    return undefined;
  }
  const tabs = await groupTabs(chatId, sessionId);
  return tabs === undefined ? undefined : reusedAmong(url, tabs);
}

/**
 * Where an `open <url>` in the group's tab `from` goes when the address is
 * on another site or account than the tab is, so each tab stays on its own:
 * the group's tab on that site and account where one is free
 * (`pickTabToReuse`), else a tab of its own where only the account differs.
 * `from` is the site and account the tab stays on, in words. Undefined
 * where the open stays in `from`: the same site and account, another site
 * with no tab on it, a tab not in the chat's group, an address that is not
 * a web page's, or no window to ask.
 */
export async function placeForOpen({
  chatId,
  from,
  sessionId,
  url,
}: {
  chatId: ChatId;
  /** The tab the session's commands act on, by the id agents name it by. */
  from: string;
  sessionId: StoreId.Session;
  url: string;
}): Promise<
  | { from: string; reuse: ReusedTab }
  | { from: string; newTab: true; site: string }
  | undefined
> {
  const key = siteAccountKey(url);
  if (key === undefined) {
    return undefined;
  }
  const tabs = await groupTabs(chatId, sessionId);
  const current = tabs?.find(({ candidate }) => candidate.id === from);
  if (tabs === undefined || current === undefined) {
    return undefined;
  }
  const currentKey = siteAccountKey(current.candidate.url);
  if (currentKey === undefined || currentKey === key) {
    return undefined;
  }
  const stays = siteWords(current.candidate.url);
  const reuse = reusedAmong(
    url,
    tabs.filter(({ candidate }) => candidate.id !== from),
  );
  if (reuse !== undefined) {
    return { from: stays, reuse };
  }
  return parseWebUrl(current.candidate.url)?.origin === parseWebUrl(url)?.origin
    ? { from: stays, newTab: true, site: siteWords(url) }
    : undefined;
}

/** What the tab showed before reuse took it, for the line that says so: its title, else its address. */
export function shownBefore(tab: Pick<ReusedTab, "title" | "url">): string {
  return `"${tab.title || tab.url}"`;
}
