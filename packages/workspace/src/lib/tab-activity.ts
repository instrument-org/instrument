import { publisher } from "../rpc/publisher";
import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import {
  type AgentSession,
  type BrowserConfig,
  type BrowserTargetId,
  parseBrowserTargetId,
} from "../types";

/** A session's last command in a tab. */
export interface TabAct {
  at: number;
  chatId: ChatId;
  sessionId: StoreId.Session;
}

/** What a session is owed word of in one tab: who else acted there since its last command, and when. */
export interface TabNews {
  /** The other sessions, each at its latest command, newest first. */
  agents: TabAct[];
  /** When the person last clicked, tapped or typed in it, when that was after this session's last command. */
  personAt?: number;
  /** The tab, by the id agents name it by. */
  tabId: string;
}

/**
 * A tab and the page drawing it: by the id agents name the tab by, which
 * stays with it, and the page's own, which changes when a tab on an HTML
 * file walks to a file of another kind and back.
 */
export interface TabPage {
  tabId: string;
  targetId: BrowserTargetId;
}

/**
 * How far back a session's first command in a tab hears of the others: long
 * enough to catch one at work in it, short enough to leave out who finished
 * with it earlier.
 */
const FIRST_LOOK_MS = 2 * 60_000;

/** How many tabs' acts are kept; the tabs acted in longest ago go first past it. */
const KEPT = 256;

/** How many pages' tabs are kept, both ways; the pages named longest ago go first past it. */
const PAGES_KEPT = 1024;

/**
 * Every session's last command in each tab, since launch, by the id agents
 * name the tab by, so a new page drawing a tab keeps what was done in it.
 */
const actsByTab = new Map<string, Map<StoreId.Session, TabAct>>();

/** The tab each page draws, by the page's id, as commands and the window's lists named them. */
const tabByPage = new Map<BrowserTargetId, string>();

/** The page drawing each tab, as last named: only pages `tabByPage` still has, so it is bounded with it. */
const pageByTab = new Map<string, BrowserTargetId>();

/** Told each time which sessions acted in a tab, or which tab a page draws, may have changed. */
const actsListeners = new Set<() => void>();

/**
 * Calls `listener` each time which sessions acted in a tab or which tab a
 * page draws may have changed (`actsIn`, `tabOfPage`); returns the way to
 * stop.
 */
export function onTabActsChange(listener: () => void): () => void {
  actsListeners.add(listener);
  return () => {
    actsListeners.delete(listener);
  };
}

function actsChanged() {
  for (const listener of actsListeners) {
    listener();
  }
}

/** Lets go of a page, and of its tab's way back to it. */
function forgetPage(targetId: BrowserTargetId) {
  const tabId = tabByPage.get(targetId);
  tabByPage.delete(targetId);
  if (tabId !== undefined && pageByTab.get(tabId) === targetId) {
    pageByTab.delete(tabId);
  }
}

function notePage(targetId: BrowserTargetId, tabId: string) {
  forgetPage(targetId);
  tabByPage.set(targetId, tabId);
  pageByTab.set(tabId, targetId);
  for (const oldest of tabByPage.keys()) {
    if (tabByPage.size <= PAGES_KEPT) {
      break;
    }
    forgetPage(oldest);
  }
}

/** Keeps which tab each page draws, as the window lists the chat's tabs (`chatPageTabs`). */
export function noteTabPages(
  tabs: readonly { id: string; targetId: BrowserTargetId }[],
): void {
  for (const tab of tabs) {
    notePage(tab.targetId, tab.id);
  }
  actsChanged();
}

/**
 * The id agents name the tab a page draws by, for a page reporting what
 * happened in it (a popup, a download, the window's marks): the page's own
 * id where no command or list named its tab.
 */
export function tabOfPage(targetId: BrowserTargetId): string {
  return namedTabOfPage(targetId) ?? targetId;
}

/** The pages a command or list named the tab of, of the last `PAGES_KEPT`. */
export function namedPages(): BrowserTargetId[] {
  return [...tabByPage.keys()];
}

/**
 * Every page that may draw a tab sessions sent commands, with the tab: the
 * pages a command or list named the tab of, of the last `PAGES_KEPT`, and
 * the ones none did, which are known by their own id (`tabOfPage`).
 */
export function pagesOfActedTabs(): {
  tabId: string;
  targetId: BrowserTargetId;
}[] {
  const pages = [...tabByPage]
    .filter(([, tabId]) => actsByTab.has(tabId))
    .map(([targetId, tabId]) => ({ tabId, targetId }));
  for (const tabId of actsByTab.keys()) {
    const targetId = parseBrowserTargetId(tabId);
    if (targetId !== null && !tabByPage.has(targetId)) {
      pages.push({ tabId, targetId });
    }
  }
  return pages;
}

/** The tab a command or list last named a page drawing, or none where none did. */
export function namedTabOfPage(targetId: BrowserTargetId): string | undefined {
  return tabByPage.get(targetId);
}

/** The page last named drawing a tab, or none for a tab no command or list named. */
export function pageOfTab(tabId: string): BrowserTargetId | undefined {
  return pageByTab.get(tabId);
}

/**
 * The tabs each session sent commands in its turn running now: every page
 * that turn used, since it may go back to any of them. Emptied as the turn
 * ends (`session.done`).
 */
const turnTabs = new Map<StoreId.Session, Set<string>>();

/** Whether `turnTabs` hears turns end yet; it starts with the first command. */
let hearingTurnEnds = false;

/** Per session, the news it has not been told yet, by tab. */
const owed = new Map<StoreId.Session, Map<string, TabNews>>();

/**
 * A session of a chat sent a tab a command. Every session of a chat drives
 * every tab of it, so what this one missed there since its last command (the
 * others' commands, the person's input) is kept for its next result.
 */
export function noteTabCommand(
  browser: Pick<BrowserConfig, "personInputAt">,
  tab: TabPage,
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  now: number = Date.now(),
): void {
  const { tabId, targetId } = tab;
  notePage(targetId, tabId);
  // Moved to the end on every command, so the tabs dropped past `KEPT` are
  // the ones nobody has acted in for longest.
  const acts = actsByTab.get(tabId) ?? new Map<StoreId.Session, TabAct>();
  actsByTab.delete(tabId);
  actsByTab.set(tabId, acts);
  for (const oldest of actsByTab.keys()) {
    if (actsByTab.size <= KEPT) {
      break;
    }
    forgetTab(oldest);
  }
  const mine = acts.get(sessionId)?.at;
  const since = mine ?? now - FIRST_LOOK_MS;
  const agents = [...acts.values()].filter(
    (act) => act.sessionId !== sessionId && act.at > since,
  );
  const input =
    mine === undefined ? undefined : browser.personInputAt(targetId);
  const personAt =
    input !== undefined && mine !== undefined && input > mine
      ? input
      : undefined;
  acts.set(sessionId, { at: now, chatId, sessionId });
  actsChanged();
  noteTurnTab(tabId, sessionId);
  if (agents.length === 0 && personAt === undefined) {
    return;
  }
  let news = owed.get(sessionId);
  if (!news) {
    news = new Map();
    owed.set(sessionId, news);
  }
  const before = news.get(tabId);
  const byAgent = new Map(
    [...(before?.agents ?? []), ...agents].map((act) => [act.sessionId, act]),
  );
  const latestPerson = Math.max(before?.personAt ?? 0, personAt ?? 0);
  news.set(tabId, {
    agents: [...byAgent.values()].toSorted((a, b) => b.at - a.at),
    ...(latestPerson > 0 ? { personAt: latestPerson } : {}),
    tabId,
  });
}

/** Keeps a tab among those the session's running turn used. */
function noteTurnTab(tabId: string, sessionId: StoreId.Session) {
  const tabs = turnTabs.get(sessionId) ?? new Set<string>();
  tabs.add(tabId);
  turnTabs.set(sessionId, tabs);
  if (hearingTurnEnds) {
    return;
  }
  hearingTurnEnds = true;
  publisher.subscribe("session.done", ({ sessionId: ended }) => {
    turnTabs.delete(ended);
  });
}

/** Whether the session sent the tab a command in the turn it is running now. */
export function usedThisTurn(
  tabId: string,
  sessionId: StoreId.Session,
): boolean {
  return turnTabs.get(sessionId)?.has(tabId) === true;
}

/** The tab each session with commands in its running turn sent its latest one, of the tabs that turn used. */
export function latestTurnTabs(): (TabAct & { tabId: string })[] {
  return [...turnTabs].flatMap(([sessionId, tabs]) => {
    const [latest] = [...tabs]
      .flatMap((tabId) => {
        const act = actsByTab.get(tabId)?.get(sessionId);
        return act ? [{ ...act, tabId }] : [];
      })
      .toSorted((a, b) => b.at - a.at);
    return latest ? [latest] : [];
  });
}

/**
 * The tab each session's agent-browser is in: the one it last named, opened
 * or worked in. Kept once that tab is gone, so its next command is known to
 * have been meant for it.
 */
const tabBySession = new Map<StoreId.Session, string>();

/** Keeps the tab a session's agent-browser is in, by the id agents name it by. */
export function noteSessionTab(
  sessionId: StoreId.Session,
  tabId: string,
): void {
  tabBySession.set(sessionId, tabId);
}

/** The tab a session is in, gone or not, or nothing when it has been in none since launch. */
export function tabOfSession(sessionId: StoreId.Session): string | undefined {
  return tabBySession.get(sessionId);
}

/** What the session has not been told of the tabs it drove, taken: each piece is told once. */
export function takeTabNews(sessionId: StoreId.Session): TabNews[] {
  const news = owed.get(sessionId);
  owed.delete(sessionId);
  return news ? [...news.values()] : [];
}

/** The sessions that have sent a tab commands since launch, the latest first, by the id agents name the tab by. */
export function actsIn(tabId: string): TabAct[] {
  return [...(actsByTab.get(tabId)?.values() ?? [])].toSorted(
    (a, b) => b.at - a.at,
  );
}

/** When a session last sent a tab a command, or nothing when it never has since launch. */
export function lastActOf(
  tabId: string,
  sessionId: StoreId.Session,
): number | undefined {
  return actsByTab.get(tabId)?.get(sessionId)?.at;
}

/** The tabs a session has sent commands since launch, the latest first, by the ids agents name them by. */
export function tabsActedInBy(sessionId: StoreId.Session): string[] {
  return [...actsByTab.entries()]
    .flatMap(([tabId, acts]) => {
      const act = acts.get(sessionId);
      return act ? [{ at: act.at, tabId }] : [];
    })
    .toSorted((a, b) => b.at - a.at)
    .map(({ tabId }) => tabId);
}

/** Each open bridge connection's way to tell its agent of a tab, by its chat and session. */
const announcers = new Map<string, Set<(tabId: string) => Promise<boolean>>>();

/** Lets a session's bridge connection be asked to announce a tab (`announceChatTab`); returns the way to stop. */
export function registerTabAnnouncer(
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  announce: (tabId: string) => Promise<boolean>,
): () => void {
  const key = `${chatId}/${sessionId}`;
  const set = announcers.get(key) ?? new Set();
  set.add(announce);
  announcers.set(key, set);
  return () => {
    set.delete(announce);
    if (set.size === 0 && announcers.get(key) === set) {
      announcers.delete(key);
    }
  };
}

/**
 * Tells the session's agent-browser of a tab of the chat it has not heard of
 * yet (one the person or another session opened since it connected), so
 * `agent-browser tab <id>` finds it. False when no connection of the
 * session's is open or the tab is none of the chat's.
 */
export async function announceChatTab(
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  tabId: string,
): Promise<boolean> {
  const told = await Promise.all(
    [...(announcers.get(`${chatId}/${sessionId}`) ?? [])].map((announce) =>
      announce(tabId),
    ),
  );
  return told.includes(true);
}

/** Each open bridge connection's way to close a tab for its agent, by its chat and session. */
const closers = new Map<string, Set<(tabId: string) => Promise<boolean>>>();

/** Lets a session's bridge connection be asked to close a tab (`closeChatTab`); returns the way to stop. */
export function registerTabCloser(
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  close: (tabId: string) => Promise<boolean>,
): () => void {
  const key = `${chatId}/${sessionId}`;
  const set = closers.get(key) ?? new Set();
  set.add(close);
  closers.set(key, set);
  return () => {
    set.delete(close);
    if (set.size === 0 && closers.get(key) === set) {
      closers.delete(key);
    }
  };
}

/**
 * Closes a tab an agent opened for the session, in the window, and tells the
 * session's agent-browser it is gone: the way to close the only tab that
 * agent-browser has, which it refuses to close itself. False when no
 * connection of the session's is open, the tab is none of the chat's, or it
 * is the person's, which is left as it is.
 */
export async function closeChatTab(
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  tabId: string,
): Promise<boolean> {
  let closed = false;
  // One at a time: the first connection to close it leaves the others
  // nothing to close.
  for (const close of closers.get(`${chatId}/${sessionId}`) ?? []) {
    closed = (await close(tabId)) || closed;
  }
  return closed;
}

/**
 * Whether someone other than the session (another session, or the person)
 * acted in a tab after the session's last command there: a tab it should
 * not take up again unawares.
 */
export function takenOverFrom(
  browser: Pick<BrowserConfig, "personInputAt">,
  tab: TabPage,
  sessionId: StoreId.Session,
): boolean {
  const { tabId, targetId } = tab;
  const mine = lastActOf(tabId, sessionId);
  if (mine === undefined) {
    return false;
  }
  const person = browser.personInputAt(targetId);
  return (
    (person !== undefined && person > mine) ||
    actsIn(tabId).some((act) => act.sessionId !== sessionId && act.at > mine)
  );
}

/** A tab a page opened for itself (its `window.open`), as the window made it. */
export interface PageOpenedTab {
  /** The tab whose page opened it, by the id agents name it by. */
  from: string;
  tabId: string;
  url: string;
}

/** Per session, the tabs pages it drove opened that it has not been told of. */
const popupsOwed = new Map<StoreId.Session, PageOpenedTab[]>();

/** Keeps a popup's tab for the next result of the session whose page opened it. */
export function owePopup(sessionId: StoreId.Session, tab: PageOpenedTab): void {
  popupsOwed.set(sessionId, [...(popupsOwed.get(sessionId) ?? []), tab]);
}

/** Whether a popup's tab is one its session has not been told of. */
export function isPopupOwed(tabId: string): boolean {
  return [...popupsOwed.values()].some((popups) =>
    popups.some((tab) => tab.tabId === tabId),
  );
}

/**
 * The session whose work the page up in a tab is, by the tab's id, for a
 * popup and for a page put in a tab that was there already: oldest first.
 */
const pageOpeners = new Map<string, AgentSession>();

/** Keeps the session that opened a tab's page, whatever becomes of the tab. */
export function notePageOpener(tabId: string, session: AgentSession): void {
  pageOpeners.set(tabId, session);
  for (const oldest of pageOpeners.keys()) {
    if (pageOpeners.size <= KEPT) {
      break;
    }
    pageOpeners.delete(oldest);
  }
}

/** The session that opened a tab's page, for a popup or a page put in the tab; none for any other. */
export function pageOpenerOf(tabId: string): AgentSession | undefined {
  return pageOpeners.get(tabId);
}

/** The popup tabs the session has not been told of, taken: each is told once. */
export function takePopups(sessionId: StoreId.Session): PageOpenedTab[] {
  const popups = popupsOwed.get(sessionId) ?? [];
  popupsOwed.delete(sessionId);
  return popups;
}

/** Forgets everything kept of a tab, by the id agents name it by, as it closes. */
export function forgetTab(tabId: string): void {
  actsByTab.delete(tabId);
  const page = pageByTab.get(tabId);
  if (page !== undefined) {
    forgetPage(page);
  }
  for (const tabs of turnTabs.values()) {
    tabs.delete(tabId);
  }
  for (const [sessionId, news] of owed) {
    news.delete(tabId);
    if (news.size === 0) {
      owed.delete(sessionId);
    }
  }
  for (const [sessionId, popups] of popupsOwed) {
    const kept = popups.filter(
      (tab) => tab.from !== tabId && tab.tabId !== tabId,
    );
    if (kept.length === 0) {
      popupsOwed.delete(sessionId);
    } else {
      popupsOwed.set(sessionId, kept);
    }
  }
  actsChanged();
}

/** Forgets everything kept of sessions that are gone: what they were owed, and their acts. */
export function forgetSessions(sessionIds: readonly StoreId.Session[]): void {
  for (const sessionId of sessionIds) {
    owed.delete(sessionId);
    popupsOwed.delete(sessionId);
    tabBySession.delete(sessionId);
    for (const acts of actsByTab.values()) {
      acts.delete(sessionId);
    }
    for (const [tabId, session] of pageOpeners) {
      if (session.sessionId === sessionId) {
        pageOpeners.delete(tabId);
      }
    }
  }
  actsChanged();
}
