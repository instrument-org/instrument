import {
  type HelpPage,
  helpPageOf,
  isSettingsSection,
  SCREENS,
  type SettingsSection,
} from "@/shared/instrument-screens";
import { isSameTabIdentity } from "@/shared/tab-identity";
import { type AppsPart, appsPartOfHref } from "./apps-parts";
import { type RegisteredRouter } from "@tanstack/react-router";
import {
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { windowApi } from "@/shared/window-api";

/**
 * A screen of the window, read off its address: every address a tab can
 * stand at or a link can name, taken apart once, with each id parsed into
 * its type. Anything that asks what an address is switches on `kind`.
 */
export type Screen =
  /** What the person did in the app, with the AI requests its chats made. */
  | { kind: "activity" }
  | { kind: "app"; slug: string }
  /** The Apps page, at one of its parts when the address names one. */
  | { kind: "apps"; part?: AppsPart }
  | { kind: "browser" }
  /** A chat's address naming the start of an id or of a session, the way a reply's link may; which chat it is depends on the chats there are. */
  | { kind: "chatLink"; segment: string }
  | { chat: ChatId; kind: "chat" }
  /** What a chat's next request is made of, beside the chat (Labs). */
  | { chat: ChatId; kind: "context" }
  /** A chat named by its session, the way addresses did before a chat had an id of its own. */
  | { kind: "chatOfSession"; session: StoreId.Session }
  | (ComputerTab & { kind: "computer" })
  | { kind: "debug"; pathname: string }
  | { kind: "extensions" }
  /** Every bookmark, as a page of its own: a browser's bookmark manager. */
  | { kind: "bookmarks" }
  /** A tab group, by its key: the window's tab showing it. */
  | { group: string; kind: "group" }
  /** Every chat there is, open or not: the index Chat's chip goes to. */
  | { kind: "chats" }
  /**
   * The chat with no chat open: a new chat beside the inbox, written into the
   * draft named when there is one. With `project`, it is that project's page,
   * which files what is sent from it under the project for as long as it is
   * open; without, a new tab, whose box picks a project of its own.
   */
  | { draft?: string; kind: "inbox"; project?: string }
  /** What Instrument remembers, as a page of its own. */
  | { kind: "memory"; name: string }
  /** A tab group a reply links by its id: the window brings it up, or says it closed. */
  | { kind: "tabGroup"; name: string }
  /** A tab a reply links by its id: the window brings it up, or says it closed. */
  | { kind: "windowTab"; name: string }
  | { kind: "namedScreen"; name: string }
  /** Every project, as a page of its own. */
  | { kind: "projects" }
  /** A project, by its id or its name: its details open over the window. */
  | { kind: "project"; name: string }
  /** Help, or one of the pages inside it (What's new, Keyboard shortcuts, About). */
  | { kind: "help"; page?: HelpPage }
  /** Every scheduled chat, as a page of its own. */
  | { kind: "scheduled" }
  | { kind: "setting"; name: string }
  /** Settings, at one of its parts; none named is Settings wherever it stands. */
  | { kind: "settings"; section?: SettingsSection }
  | { kind: "skill"; name: string }
  /** The skills tasks can use, as a page of their own. */
  | { chat?: ChatId; kind: "task"; task: StoreId.Session }
  | { kind: "unknown" };

/** The folder or file a computer tab stands at, from the computer route's search. */
export interface ComputerTab {
  file?: string;
  path: string;
  root: string;
  tree?: string;
  /** A copy a chat kept of the file, shown over it. */
  version?: string;
}

/** A path of the route tree, as the router writes it. */
type RoutePath = keyof RegisteredRouter["routesByPath"];

/**
 * The routes a screen is at. Typed against the route tree, so a route
 * renamed or removed is an error here, and `window-href.routes.test.tsx`
 * checks that the router reads each address the way `matchScreen` does.
 */
export const SCREEN_ROUTES = {
  activity: "/activity",
  app: "/apps/$slug",
  apps: "/apps/",
  browser: "/browser",
  chat: "/chats/$id",
  chats: "/chat-list",
  computer: "/files",
  context: "/context/$id",
  debug: "/debug",
  extensions: "/extensions",
  bookmarks: "/bookmarks",
  help: "/help/",
  projects: "/projects",
  inbox: "/chats/",
  releaseNotes: "/release-notes",
  scheduled: "/scheduled",
  settings: "/settings/$section",
  settingsStart: "/settings/",
  task: "/tasks/$sessionId",
  whatsNew: "/help/whats-new",
} as const satisfies Record<string, RoutePath>;

/**
 * Addresses a link names that are no route of the window's: the window
 * opens each where that thing lives (Settings at a row, a dialog, a skill's
 * folder in Files) rather than as a screen of its own. A setting's address
 * that names a part of Settings (`/settings/providers`) is that part's route
 * instead (`SCREEN_ROUTES.settings`).
 */
export const LINK_ADDRESSES = {
  memory: "/memory/$name",
  namedScreen: "/screen/$name",
  project: "/projects/$name",
  setting: "/settings/$name",
  skill: "/skills/$name",
  tabGroup: "/tab-groups/$name",
  windowTab: "/window-tabs/$name",
} as const;

/** The parameters a path template names, by name. */
type ParamsOf<T extends string> =
  T extends `${string}$${infer Param}/${infer Rest}`
    ? Record<Param, string> & ParamsOf<Rest>
    : T extends `${string}$${infer Param}`
      ? Param extends ""
        ? Record<never, string>
        : Record<Param, string>
      : Record<never, string>;

/**
 * The parameters of a path at a template, decoded, or none when the path is
 * not at it. A parameter is one whole segment, never empty; a trailing slash
 * on either is no segment. With `under`, the path may go on below the
 * template, the way a route's children are under it.
 */
function matchPath<T extends string>(
  template: T,
  pathname: string,
  { under = false }: { under?: boolean } = {},
): ParamsOf<T> | undefined {
  const want = segmentsOfPath(template);
  const have = segmentsOfPath(pathname);
  if (under ? have.length < want.length : have.length !== want.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [index, segment] of want.entries()) {
    const value = have[index] ?? "";
    if (segment.startsWith("$")) {
      params[segment.slice(1)] = decoded(value);
    } else if (segment !== value) {
      return undefined;
    }
  }
  // The keys set are the template's own parameters, which is what the
  // type reads off the template.
  return params as ParamsOf<T>;
}

/** The address of a template with its parameters filled in, each encoded. */
export function pathOf<T extends string>(template: T, params: ParamsOf<T>) {
  const values: Record<string, string> = params;
  const path = segmentsOfPath(template)
    .map((segment) =>
      segment.startsWith("$")
        ? encodeURIComponent(values[segment.slice(1)] ?? "")
        : segment,
    )
    .join("/");
  return `/${path}`;
}

function segmentsOfPath(pathname: string) {
  return pathname.split("/").filter(Boolean);
}

/** A segment as written, decoded where it can be: the router writes a colon (`provider:<id>`) as `%3A`. */
function decoded(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** How many addresses `matchScreen` remembers, the ones read first let go first: well past the tabs a window has open. */
const REMEMBERED_SCREENS = 2000;

const screenByHref = new Map<string, Readonly<Screen>>();

/**
 * What screen an address is, taken apart once and the same object from then
 * on: every row, tab and command of a window asks it of every tab, thousands
 * of times for one tab group switch in a window of 60 tabs.
 */
export function matchScreen(href: string): Readonly<Screen> {
  const known = screenByHref.get(href);
  if (known !== undefined) {
    return known;
  }
  const screen = readScreen(href);
  if (screenByHref.size >= REMEMBERED_SCREENS) {
    for (const oldest of screenByHref.keys()) {
      screenByHref.delete(oldest);
      break;
    }
  }
  screenByHref.set(href, screen);
  return screen;
}

function readScreen(href: string): Screen {
  const { pathname, search } = parseHref(href);
  const at = <T extends string>(template: T) => matchPath(template, pathname);
  if (at(SCREEN_ROUTES.browser)) {
    return { kind: "browser" };
  }
  if (at(SCREEN_ROUTES.computer)) {
    const file = search.get("file");
    const tree = search.get("tree");
    const version = search.get("version");
    return {
      kind: "computer",
      ...(file === null ? {} : { file }),
      path: search.get("path") ?? "",
      root: search.get("root") ?? "~",
      ...(tree === null ? {} : { tree }),
      ...(version === null ? {} : { version }),
    };
  }
  if (at(SCREEN_ROUTES.apps)) {
    const part = appsPartOfHref(href);
    return { kind: "apps", ...(part === undefined ? {} : { part }) };
  }
  const app = at(SCREEN_ROUTES.app);
  if (app) {
    return { kind: "app", slug: app.slug };
  }
  if (at(SCREEN_ROUTES.inbox)) {
    const group = search.get("group");
    if (group) {
      return { group, kind: "group" };
    }
    const draft = search.get("draft");
    const project = search.get("project");
    return {
      ...(draft ? { draft } : {}),
      kind: "inbox",
      ...(project ? { project } : {}),
    };
  }
  const chat = at(SCREEN_ROUTES.chat);
  if (chat) {
    const id = ChatIdSchema.safeParse(chat.id);
    if (id.success) {
      return { chat: id.data, kind: "chat" };
    }
    const session = StoreId.SessionSchema.safeParse(chat.id);
    return session.success
      ? { kind: "chatOfSession", session: session.data }
      : { kind: "chatLink", segment: chat.id };
  }
  const context = at(SCREEN_ROUTES.context);
  if (context) {
    const id = ChatIdSchema.safeParse(context.id);
    return id.success
      ? { chat: id.data, kind: "context" }
      : { kind: "unknown" };
  }
  const forChat = ChatIdSchema.safeParse(search.get("chat"));
  const tasksChat = forChat.success ? { chat: forChat.data } : {};
  const task = at(SCREEN_ROUTES.task);
  if (task) {
    const id = StoreId.SessionSchema.safeParse(task.sessionId);
    return id.success
      ? { kind: "task", task: id.data, ...tasksChat }
      : { kind: "unknown" };
  }
  if (at(SCREEN_ROUTES.activity)) {
    return { kind: "activity" };
  }
  if (at(SCREEN_ROUTES.help)) {
    return { kind: "help" };
  }
  const helpPage = helpPageOf(pathname);
  if (helpPage) {
    return { kind: "help", page: helpPage };
  }
  // What's new's address before it was a page inside Help, which its route
  // sends on there.
  if (at(SCREEN_ROUTES.releaseNotes)) {
    return { kind: "help", page: "release-notes" };
  }
  if (at(SCREEN_ROUTES.extensions)) {
    return { kind: "extensions" };
  }
  if (at(SCREEN_ROUTES.bookmarks)) {
    return { kind: "bookmarks" };
  }
  if (at(SCREEN_ROUTES.projects)) {
    return { kind: "projects" };
  }
  // The scheduled chats' address before they had a page, which the chat
  // list's route sends on there.
  if (
    at(SCREEN_ROUTES.scheduled) ||
    (at(SCREEN_ROUTES.chats) && search.get("place") === "scheduled")
  ) {
    return { kind: "scheduled" };
  }
  if (matchPath(SCREEN_ROUTES.debug, pathname, { under: true })) {
    return { kind: "debug", pathname };
  }
  if (at(SCREEN_ROUTES.chats)) {
    return { kind: "chats" };
  }
  if (at(SCREEN_ROUTES.settingsStart)) {
    return { kind: "settings" };
  }
  const settings = at(SCREEN_ROUTES.settings);
  if (settings && isSettingsSection(settings.section)) {
    return { kind: "settings", section: settings.section };
  }
  for (const kind of [
    "memory",
    "namedScreen",
    "project",
    "setting",
    "skill",
    "tabGroup",
    "windowTab",
  ] as const) {
    const link = at(LINK_ADDRESSES[kind]);
    if (link) {
      return { kind, name: link.name };
    }
  }
  return { kind: "unknown" };
}

/** The address of every chat, open or not, which opens the side panel's chat list. */
export const CHATS_INDEX_HREF: string = SCREEN_ROUTES.chats;

/**
 * The address of a chat's screen, or of a chat named by its session, which
 * opens at the chat that session is.
 */
export function chatHref(chat: ChatId | StoreId.Session): string {
  return pathOf(SCREEN_ROUTES.chat, { id: chat });
}

/**
 * The address of the Chat screen with no chat open, writing a new chat: into
 * the draft named, or a fresh one that is made with its first word. With
 * `project`, it is that project's page.
 */
export function newChatHref(
  draftId?: string,
  { project }: { project?: string | undefined } = {},
): string {
  const inbox = pathOf(SCREEN_ROUTES.inbox, {});
  const search = new URLSearchParams({
    ...(project === undefined ? {} : { project }),
    ...(draftId === undefined ? {} : { draft: draftId }),
  }).toString();
  return search === "" ? inbox : `${inbox}?${search}`;
}

/** The address of the window's tab showing a tab group, by the group's key. */
export function groupHref(group: string): string {
  return `${pathOf(SCREEN_ROUTES.inbox, {})}?${new URLSearchParams({ group }).toString()}`;
}

/**
 * A fresh tab group's id, minted once for the group's life and read for
 * nothing: no group's id names a chat or a draft.
 */
export function newGroupKey(): string {
  return `group:${crypto.randomUUID()}`;
}

/** The chat whose screen an address is, if it is one. */
export function chatOfHref(href: string): ChatId | undefined {
  const screen = matchScreen(href);
  return screen.kind === "chat" ? screen.chat : undefined;
}

/**
 * The session an address names a chat by, the way addresses did before a
 * chat had an id of its own: a link in an older reply.
 * The window opens it at the chat that session is.
 */
export function chatSessionOfHref(href: string): StoreId.Session | undefined {
  const screen = matchScreen(href);
  return screen.kind === "chatOfSession" ? screen.session : undefined;
}

/** What follows `/chats/` in an address, as written, or none for an address that is no chat's. */
function chatSegmentOf(href: string): string | undefined {
  const screen = matchScreen(href);
  switch (screen.kind) {
    case "chat": {
      return screen.chat;
    }
    case "chatLink": {
      return screen.segment;
    }
    case "chatOfSession": {
      return screen.session;
    }
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "help":
    case "inbox":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return undefined;
    }
  }
}

/**
 * The chat an address names by the start of its id, among the chats the
 * window has.
 *
 * A link a reply writes may carry the first characters of an id rather than
 * all of it, so an address with a whole id is one case of this rather than
 * the only one. Case is ignored the way the agent's own lookup ignores it.
 * Exactly one chat starting with it is the chat; none or several is no
 * chat, since a link that could mean two things should open neither.
 */
export function chatOfHrefPrefix(
  href: string,
  chats: Iterable<ChatId>,
): ChatId | undefined {
  const prefix = chatSegmentOf(href)?.toLowerCase();
  if (!prefix) {
    return undefined;
  }
  const ids = [...chats];
  const whole = ids.find((id) => id === prefix);
  if (whole) {
    return whole;
  }
  const matches = ids.filter((id) => id.startsWith(prefix));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * The chat an address names by the start of its session, among the chats
 * the window has: an older reply's link may carry the first characters of
 * the session the chat was named by then. Exactly one chat is the chat, as
 * for `chatOfHrefPrefix`.
 */
export function chatOfSessionPrefix(
  href: string,
  chats: Iterable<{ id: ChatId; sessionId: string }>,
): ChatId | undefined {
  const prefix = chatSegmentOf(href)?.toLowerCase();
  if (!prefix?.startsWith("ses_")) {
    return undefined;
  }
  const matches = [...chats].filter((chat) =>
    chat.sessionId.toLowerCase().startsWith(prefix),
  );
  return matches.length === 1 ? matches[0]?.id : undefined;
}

/** A screen's address, taken apart: the route and its search. */
function parseHref(href: string) {
  const url = new URL(href, "http://tabs");
  return { pathname: url.pathname, search: url.searchParams };
}

/** Two addresses are one screen when the route and every search entry agree, however either was encoded. */
export function sameHref(a: string, b: string) {
  if (a === b) {
    return true;
  }
  const [x, y] = [parseHref(a), parseHref(b)];
  if (x.pathname.replace(/\/$/, "") !== y.pathname.replace(/\/$/, "")) {
    return false;
  }
  return searchEntries(x.search) === searchEntries(y.search);
}

/**
 * Two addresses show the same thing: the same screen, or the same file,
 * folder, chat, draft, task or one-of-a-kind screen however far either tab
 * has walked within it (`tabIdentityOf`).
 */
export function showsSame(a: string, b: string) {
  return sameHref(a, b) || isSameTabIdentity(a, b, homeDirOfWindow());
}

/**
 * Two addresses show exactly the same one-of-a-kind thing
 * (`tabIdentityOf`), as main reads the windows' tabs: a new tab at the same
 * address is not.
 */
export function showsSameThing(a: string, b: string) {
  return isSameTabIdentity(a, b, homeDirOfWindow());
}

/** The home folder main reads a folder rooted at `~` against, where there is no window. */
let homeDirOutsideWindow: string | undefined;

/**
 * Has main read a folder rooted at `~` against `homeDir`, as each window
 * does, so a change to the tabs applied in main finds the tab the window
 * asking found.
 */
export function readTabsAgainstHomeDir(homeDir: string) {
  homeDirOutsideWindow = homeDir;
}

/** The home folder a folder rooted at `~` is read against: the window's, or what main was given. */
function homeDirOfWindow() {
  return typeof window === "undefined"
    ? homeDirOutsideWindow
    : windowApi()?.homeDir;
}

function searchEntries(search: URLSearchParams) {
  return [...search.entries()].sort().join("&");
}

/** What a built-in page's address narrows it to: the words searched for, and the filter or the Apps page's part. */
const NARROWING_SEARCH = ["q", "show"];

/**
 * Whether an address is a built-in page's bare one (`/settings`, `/apps`),
 * asked of a tab that is somewhere else in the page: another part of
 * Settings, a page inside Help, a category of Apps, or a search or filter of
 * any of them. The tab goes back to the page's start, so opening the page
 * lands in the same place whether or not a tab of it was open.
 */
export function asksForStart(asked: string, shown: string): boolean {
  const want = matchScreen(asked);
  const have = matchScreen(shown);
  const { pathname, search } = parseHref(shown);
  const isNarrowed =
    parseHref(asked).search.size === 0 &&
    NARROWING_SEARCH.some((key) => search.has(key));
  switch (want.kind) {
    case "activity":
    case "apps":
    case "bookmarks":
    case "projects": {
      return have.kind === want.kind && isNarrowed;
    }
    case "help": {
      return (
        want.page === undefined &&
        (have.kind !== "help" || have.page !== undefined)
      );
    }
    case "settings": {
      const isAtStart =
        pathname === SCREENS.settings.href ||
        (have.kind === "settings" && have.section === undefined);
      return want.section === undefined && (!isAtStart || isNarrowed);
    }
    case "app":
    case "browser":
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "chats":
    case "computer":
    case "context":
    case "debug":
    case "extensions":
    case "group":
    case "inbox":
    case "memory":
    case "namedScreen":
    case "project":
    case "scheduled":
    case "setting":
    case "skill":
    case "tabGroup":
    case "task":
    case "unknown":
    case "windowTab": {
      return false;
    }
  }
}

/**
 * Whether an address of a built-in page asks for more than a tab of it
 * shows: a part the tab is not at (`/settings/providers` of a tab at
 * `/settings/general`), or anything in its search the tab's address does
 * not have as asked. The debug pages' bare address (`/debug`) asks for
 * nothing; any other page's asks for its start (`asksForStart`).
 */
export function asksPartOf(asked: string, shown: string): boolean {
  const want = new URL(asked, "http://tabs");
  const have = new URL(shown, "http://tabs");
  const path = (url: URL) => url.pathname.replace(/\/$/, "");
  if (
    asksForStart(asked, shown) ||
    (path(want) !== path(have) &&
      path(want).split("/").filter(Boolean).length > 1)
  ) {
    return true;
  }
  return [...want.searchParams].some(
    ([key, value]) => have.searchParams.get(key) !== value,
  );
}
