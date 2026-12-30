import {
  APP_DOMAIN,
  APP_NAME_SLUG,
  APP_PROTOCOL,
  LEGACY_APP_DOMAIN,
} from "./constants";
import { expandHomePath } from "./folder-paths";
import { renderPastedAsText } from "./pasted-text";
import { withoutUnseen } from "./unseen-characters";

// The one reading of an `instrument://` address, for the window that opens
// it and the check that tells the agent a link in its reply opens nothing.

/** What an `instrument://` address names, and where in the window that is. */
export interface InstrumentLink {
  /** The screen address the window opens it at. */
  href: string;
  kind: InstrumentLinkKind;
  /** The thing's own name: a slug, a session id or its prefix. */
  name: string;
}

/**
 * The things inside the app an address can name, by the noun the address
 * leads with. Each is a kind of thing a reply mentions and a person can be
 * taken to, and the noun is the one the agent's own commands use for it.
 */
type InstrumentLinkKind =
  | "app"
  | "chat"
  | "group"
  | "memory"
  | "project"
  | "screen"
  | "settings"
  | "skill"
  | "tab"
  | "task";

/**
 * The nouns an address may lead with, each with the screen prefix its thing
 * lives under.
 */
const HOSTS = {
  app: { kind: "app", prefix: "/apps" },
  chat: { kind: "chat", prefix: "/chats" },
  group: { kind: "group", prefix: "/tab-groups" },
  memory: { kind: "memory", prefix: "/memory" },
  project: { kind: "project", prefix: "/projects" },
  screen: { kind: "screen", prefix: "/screen" },
  settings: { kind: "settings", prefix: "/settings" },
  skill: { kind: "skill", prefix: "/skills" },
  tab: { kind: "tab", prefix: "/window-tabs" },
  task: { kind: "task", prefix: "/tasks" },
} as const satisfies Record<
  string,
  { kind: InstrumentLinkKind; prefix: string }
>;

type Host = keyof typeof HOSTS;

const isHost = (host: string): host is Host => Object.hasOwn(HOSTS, host);

/**
 * A name as it may appear in an address: one path segment of the characters
 * every kind's names are made of, which for a skill includes the colon its
 * qualified name carries (`instrument:create-page`). What it names is the
 * opener's question; a deleted memory or a task from a chat since closed
 * is still an address.
 */
const NAME = /^[\w.:-]+$/;

/**
 * The scheme the app answers to. The build's own protocol is what the OS
 * hands over, and the released app's is what a reply writes: a link the
 * agent wrote in a development build reads the same as one in a release.
 */
const SCHEMES = new Set([`${APP_NAME_SLUG}:`, `${APP_PROTOCOL}:`]);

/** Whether an address is the app's own, whether or not it names anything. */
export function isInstrumentAddress(url: string): boolean {
  // Lists ask this of every page they have, and nearly all are web pages.
  if (/^https?:/i.test(url)) {
    return false;
  }
  return URL.canParse(url) && SCHEMES.has(new URL(url).protocol);
}

/**
 * The app's own address a link to the website's open page carries after its
 * `#` (`https://instrument.work/open#screen/help` is
 * `instrument://screen/help`), for a link that names something in the
 * window, on either domain. Release notes link that way because GitHub drops
 * an `instrument://` link. Undefined for any other link, and for one whose
 * address this build cannot read, which stays a link to the website.
 */
export function appAddressOfOpenPageLink(url: string): string | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  const host = parsed.host.toLowerCase();
  if (
    parsed.protocol !== "https:" ||
    ![APP_DOMAIN, LEGACY_APP_DOMAIN].some(
      (domain) => host === domain || host === `www.${domain}`,
    ) ||
    parsed.pathname.replace(/\/+$/, "") !== "/open"
  ) {
    return undefined;
  }
  const address = `${APP_NAME_SLUG}://${parsed.hash.slice(1)}`;
  return instrumentLinkOf(address) ? address : undefined;
}

/**
 * A file a link names, and the place in its page the link names with it: a
 * query and a fragment, as a browser keeps them after a page's address
 * (`?frame=2#notes`). Only a page reaches a place, so it means nothing for a
 * file of any other kind.
 */
export type FileLink = { path: string; place?: string };

/**
 * The file an `instrument://file/<path>` address names, with the address's
 * own query and fragment as the place in its page, or undefined for any
 * other address. A file is handed over as a path, not as a place in the
 * window, but a reply taught to link tasks and chats this way reaches for
 * the same form for a file, and the path in it is the one it meant. A `?` or
 * `#` in the file's name is written encoded, as in any address.
 */
export function fileLinkOf(url: string): FileLink | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  if (!SCHEMES.has(parsed.protocol) || parsed.host.toLowerCase() !== "file") {
    return undefined;
  }
  // `instrument://file//Users/sam/a.md` and `instrument://file/Users/sam/a.md` both mean
  // the absolute path the reply had in hand.
  const path = decoded(parsed.pathname).replace(/^\/+/, "/");
  if (path === "/") {
    return undefined;
  }
  const place = `${parsed.search}${parsed.hash}`;
  return place === "" ? { path } : { path, place };
}

/** The file path an `instrument://file/<path>` address names (`fileLinkOf`), or undefined for any other address. */
export function filePathOfInstrumentLink(url: string): string | undefined {
  return fileLinkOf(url)?.path;
}

/**
 * A `~` alone or a `~/` at the start of a link's path, which is how a link
 * read on two computers names a folder under home on both, whatever the
 * person's name on each.
 */
const LINK_HOME = /^\/?~(?=\/|$)/;

/**
 * A link's path with a leading `~` read as the person's home folder, in the
 * link's own spelling (forward slashes, a `file/` link's leading slash taken
 * off as it is off a drive letter), so what follows is judged as a link
 * written absolute is. `~user` is nobody's home here and stays as written.
 * `hostPaths` is the computer's `node:path`, read for its separator.
 */
export function fromHome(
  linkPath: string,
  home: string,
  hostPaths: { sep: string },
): string {
  const tilde = LINK_HOME.exec(linkPath);
  if (tilde === null) {
    return linkPath;
  }
  const linkHome = (
    hostPaths.sep === "\\" ? home.replaceAll("\\", "/") : home
  ).replace(/\/+$/, "");
  return linkHome + linkPath.slice(tilde[0].length);
}

/**
 * The path an `instrument://file/` link's path (`filePathOfInstrumentLink`)
 * leads to on this computer, with forward slashes: `~` read as home
 * (`fromHome`) and the leading slash the link form puts in front of a drive
 * letter taken off (`/C:/a.md` is `C:/a.md`).
 */
export function pathOfFileLink(
  linkPath: string,
  home: string,
  hostPaths: { sep: string },
): string {
  const spelled = fromHome(linkPath, home, hostPaths);
  return /^\/[A-Z]:\//i.test(spelled) ? spelled.slice(1) : spelled;
}

/**
 * The one file or folder an `instrument://files?path=<path>` address names,
 * with `~` read from `home` and a folder's trailing slash kept, and the
 * place in its page where the value was an `instrument://file/` address
 * carrying one; undefined for any other address and for one naming several.
 * It is the link the agent's own tools write for a file or folder, so a
 * window shown one opens the path the way `file/` opens it.
 */
export function onlyFileOfFilesLink(
  url: string,
  home: string | undefined,
): FileLink | undefined {
  const link = outsideLinkOf(url);
  const [tab, ...others] = link?.kind === "files" ? link.tabs : [];
  if (
    tab?.kind !== "path" ||
    tab.side !== undefined ||
    others.length > 0 ||
    link?.kind !== "files"
  ) {
    return undefined;
  }
  const only = tab.path;
  const expanded = expandHomePath(only, home);
  const path =
    /[\\/]$/.test(only) && !/[\\/]$/.test(expanded) ? `${expanded}/` : expanded;
  return tab.place === undefined ? { path } : { path, place: tab.place };
}

/** The one path an `instrument://files?path=<path>` address names (`onlyFileOfFilesLink`). */
export function onlyPathOfFilesLink(
  url: string,
  home: string | undefined,
): string | undefined {
  return onlyFileOfFilesLink(url, home)?.path;
}

/**
 * What a link from outside the app asks for: a screen one of the nouns
 * names, a file or folder by its path (spelled as the address has it, which
 * the opener still checks) with any place in its page (`FileLink`), several
 * of them at once, or a new chat with words already written.
 */
export type OutsideLink =
  | { href: string; kind: "screen" }
  | ({ kind: "file" } & FileLink)
  /**
   * The tabs to open, in the order written, and how many past the cap were
   * left; `group` is the name of the tab group they belong in, `project` the
   * project a group they make is in, by its id or name, and `cwd` the folder
   * the agent that wrote the link worked in, which names that project where
   * `project` does not.
   */
  | {
      cwd?: string;
      group?: string;
      kind: "files";
      notOpened: number;
      project?: string;
      tabs: OutsideTab[];
    }
  | { kind: "new"; project?: string; words: string }
  /**
   * A check for updates the person asked for by following a link, which an
   * email from the team sends to get a release with a fix. `version` is the
   * release the link names, which a copy already on it or later needs no
   * check for.
   */
  | { kind: "update"; version?: string }
  /**
   * A hosted page by its id, the label of its `<id>.instrument.page` host,
   * and the link token that leads its path.
   */
  | { id: string; kind: "page"; token: string };

/**
 * One tab a `files` link names: a path (spelled as the link has it, which
 * the opener still checks) with the place in its page an
 * `instrument://file/` address carried, a web page, or a screen of the app
 * by its route. `side` is the side of the group the link put it on, where
 * it named one; without it, the window places it as it places every tab
 * from outside.
 */
export type OutsideTab = { side?: "left" | "right" } & (
  | { href: string; kind: "screen" }
  | ({ kind: "path" } & FileLink)
  | { kind: "web"; url: string }
);

/**
 * What a link from outside may lead with besides a noun: a file's path,
 * several (`files`, or `open`, the website's word for the same link, which
 * a reply that has seen `instrument.work/open` writes), a hosted page, and
 * the two verbs.
 */
const OUTSIDE_HOSTS = [
  "file",
  "files",
  "new",
  "open",
  "page",
  "update",
] as const;

const isOutsideHost = (host: string): host is (typeof OUTSIDE_HOSTS)[number] =>
  OUTSIDE_HOSTS.some((each) => each === host);

/**
 * Whether a host, in lowercase, is one `outsideLinkOf` reads: a noun or one
 * of `OUTSIDE_HOSTS`. A link leading with one that still reads as nothing is
 * a kind the app knows in a shape it refuses.
 */
export function isOutsideLinkHost(host: string): boolean {
  return isHost(host) || isOutsideHost(host);
}

/** The longest words a `new` link may bring; a longer one opens nothing. */
export const OUTSIDE_WORDS_MAX = 2000;

/** The most tabs one `files` link opens; the rest are counted, not opened. */
export const OUTSIDE_FILES_MAX = 20;

/** The longest name a tab group may have, which a `files` link's `group` may name; a longer one names none. */
export const GROUP_NAME_MAX = 80;

/** A web address, which a `files` link opens as a page in a tab. */
const WEB_ADDRESS = /^https?:/i;

/** Whether an address is a web page's rather than a screen's route or a path. */
export function isWebAddress(address: string): boolean {
  return WEB_ADDRESS.test(address);
}

/**
 * The kinds of thing a `files` link's tab may name by its address: each one
 * a screen a tab stands at. Settings, a skill, a memory and a project open
 * outside the tabs, and a tab group or a tab is no screen, so none of them
 * is a tab.
 */
const TAB_KINDS = new Set<InstrumentLinkKind>([
  "app",
  "chat",
  "screen",
  "task",
]);

/**
 * A hosted page's id, which is one DNS label of its host: lowercase letters,
 * digits and hyphens, 1 to 63 of them, with a hyphen at neither end. The
 * link carries the id and nothing else, so the host it leads to is always
 * one under the pages domain.
 */
const PAGE_ID = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** A release's version as an `update` link names it: `3.1.8`, or `3.2.0-beta.4`. */
const RELEASE_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

/** A hosted page's link token: sixteen lowercase base32 characters. */
const LINK_TOKEN = /^[a-z2-7]{16}$/;

/**
 * Reads a link handed to the app from outside: a browser, another app, a
 * note. Everything a noun names is a screen, `file` a path, `files` several
 * (`instrument://files?path=<path>&path=<path>`, which Instrument's website
 * writes, and `open?path=<path>` the same), `page` a hosted page by its id and link token
 * (`instrument://page/<id>/<token>`, which the website writes for a page's
 * Open in Instrument), `new`, `instrument://new?text=<words>&project=<id>`,
 * a new chat's draft that is never sent for the person, and `update`,
 * `instrument://update?version=<version>`, a check for updates the person
 * asked for.
 */
export function outsideLinkOf(url: string): OutsideLink | undefined {
  const link = instrumentLinkOf(url);
  if (link) {
    return { href: link.href, kind: "screen" };
  }
  const file = fileLinkOf(url);
  if (file !== undefined) {
    return { kind: "file", ...file };
  }
  if (!URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  const host = parsed.host.toLowerCase();
  if (!SCHEMES.has(parsed.protocol) || !isOutsideHost(host)) {
    return undefined;
  }
  if (host === "page") {
    return pageOf(parsed);
  }
  if (!["", "/"].includes(parsed.pathname)) {
    return undefined;
  }
  if (host === "files" || host === "open") {
    return filesOf(parsed.searchParams);
  }
  if (host === "update") {
    const version = parsed.searchParams.get("version") ?? undefined;
    if (version !== undefined && !RELEASE_VERSION.test(version)) {
      return undefined;
    }
    return { kind: "update", ...(version === undefined ? {} : { version }) };
  }
  if (host !== "new") {
    return undefined;
  }
  const words = unfolded(
    withoutUnseen(parsed.searchParams.get("text") ?? ""),
  ).trim();
  if (words.length > OUTSIDE_WORDS_MAX) {
    return undefined;
  }
  const project = parsed.searchParams.get("project") ?? undefined;
  return {
    kind: "new",
    ...(project !== undefined && NAME.test(project) ? { project } : {}),
    words,
  };
}

/**
 * A link's words with none folded into a paste's token, which would keep them
 * from the person asked to send them. Unwrapping one can leave another whole,
 * so it goes on until none is left.
 */
function unfolded(words: string): string {
  const shown = renderPastedAsText(words);
  return shown === words ? words : unfolded(shown);
}

/**
 * The hosted page a `page` link names: its id as the first path segment, and
 * its link token as the second, with no query and no fragment, since the link
 * says which page and nothing about it. An id that is not a label of a host,
 * or a second segment that is missing or not a token, is no page.
 */
function pageOf(
  parsed: URL,
): Extract<OutsideLink, { kind: "page" }> | undefined {
  const segments = parsed.pathname.split("/").filter(Boolean);
  const id = segments[0];
  const token = segments[1];
  if (
    segments.length > 2 ||
    id === undefined ||
    !PAGE_ID.test(id) ||
    token === undefined ||
    !LINK_TOKEN.test(token) ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return undefined;
  }
  return { id, kind: "page", token };
}

/**
 * The tabs a `files` link names, in the order written: each `path`
 * parameter one the window places, and each `left` or `right` one on that
 * side of the group. A value is a path, a web address, or the address of
 * a screen a tab stands at (`TAB_KINDS`); `instrument://file/<path>` is a
 * path, with its own query and fragment the place in its page. Each tab is opened once, up to `OUTSIDE_FILES_MAX`; what is past
 * the cap is counted for the person to be told, and a value that is none of
 * those counts for nothing. A `group` parameter is the name of the tab
 * group they belong in (`plainGroupName`), a `project` parameter the project
 * a group they make is in, by its id or name, read the same way, and a `cwd`
 * parameter the folder the agent that wrote the link worked in, as written.
 */
function filesOf(
  params: URLSearchParams,
): Extract<OutsideLink, { kind: "files" }> | undefined {
  const seen = new Set<string>();
  const tabs: OutsideTab[] = [];
  for (const [key, value] of params) {
    if (key !== "path" && key !== "left" && key !== "right") {
      continue;
    }
    const tab = tabOf(value);
    if (tab === undefined) {
      continue;
    }
    const placed: OutsideTab = key === "path" ? tab : { ...tab, side: key };
    const written = JSON.stringify(placed);
    if (!seen.has(written)) {
      seen.add(written);
      tabs.push(placed);
    }
  }
  if (tabs.length === 0) {
    return undefined;
  }
  const group = plainGroupName(params.get("group") ?? "");
  const project = plainGroupName(params.get("project") ?? "");
  const cwd = params.get("cwd")?.trim();
  return {
    ...(cwd === undefined || cwd === "" ? {} : { cwd }),
    ...(group === undefined ? {} : { group }),
    ...(project === undefined ? {} : { project }),
    kind: "files",
    notOpened: Math.max(0, tabs.length - OUTSIDE_FILES_MAX),
    tabs: tabs.slice(0, OUTSIDE_FILES_MAX),
  };
}

/** What one value of a `files` link opens as a tab, or undefined for none. */
function tabOf(value: string): OutsideTab | undefined {
  if (value === "") {
    return undefined;
  }
  if (WEB_ADDRESS.test(value)) {
    return URL.canParse(value)
      ? { kind: "web", url: new URL(value).href }
      : undefined;
  }
  const link = instrumentLinkOf(value);
  if (link) {
    return TAB_KINDS.has(link.kind)
      ? { href: link.href, kind: "screen" }
      : undefined;
  }
  const file = fileLinkOf(value);
  if (file !== undefined) {
    // Spelled as the plain path would be: without the leading slash the link
    // form puts in front of `~` and a drive letter.
    return {
      kind: "path",
      ...file,
      path: file.path.replace(/^\/(?=~(?:\/|$)|[a-z]:(?:\/|$))/i, ""),
    };
  }
  // A plain path is read as written: a `?` or a `#` in it is the file's name.
  return isInstrumentAddress(value) ? undefined : { kind: "path", path: value };
}

/**
 * A tab group's name as a link, the person or an agent writes it, made
 * plain: the unseen characters out, each run of spaces one space, trimmed.
 * Empty, or longer than `GROUP_NAME_MAX`, it is no name.
 */
export function plainGroupName(name: string): string | undefined {
  const plain = withoutUnseen(name).replaceAll(/\s+/g, " ").trim();
  return plain === "" || plain.length > GROUP_NAME_MAX ? undefined : plain;
}

/** Whether two tab group names are the same: the same words, whatever their case. */
export function isSameGroupName(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

/** A chat's address, which is how a file names the chat it belongs to. */
export function chatAddressOf(id: string): string {
  return `${APP_NAME_SLUG}://chat/${id}`;
}

/** A tab group's address, which the window's own list names it by. */
export function groupAddressOf(id: string): string {
  return `${APP_NAME_SLUG}://group/${id}`;
}

/** A window tab's address, by the tab's id. */
export function tabAddressOf(id: string): string {
  return `${APP_NAME_SLUG}://tab/${id}`;
}

/**
 * The chat id a file's `chat:` names: the chat's address, or a bare id,
 * which reads the same. Undefined for an address of anything else.
 */
export function chatIdNamedBy(value: string): string | undefined {
  const named = value.trim();
  if (!isInstrumentAddress(named)) {
    return named === "" ? undefined : named;
  }
  const link = instrumentLinkOf(named);
  return link?.kind === "chat" ? link.name : undefined;
}

/**
 * The project a project's address names, among the projects in use: by its
 * id, which a rename leaves alone, or else by its name whatever its case, the
 * way the agent's own `projects` command takes one. A retired project is
 * named by nothing, since no list shows it.
 */
export function projectOfLink<
  T extends { id: string; name: string; retired?: boolean },
>(projects: readonly T[], name: string): T | undefined {
  const inUse = projects.filter((project) => project.retired !== true);
  const lowered = name.toLowerCase();
  return (
    inUse.find((project) => project.id === name) ??
    inUse.find((project) => project.name.toLowerCase() === lowered)
  );
}

/** What an address names inside the app, or undefined for one that names nothing here. */
export function instrumentLinkOf(url: string): InstrumentLink | undefined {
  if (!URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  // The scheme is not one the parser knows, so it leaves the host's case
  // alone; a noun is the same noun however a reply capitalized it.
  const host = parsed.host.toLowerCase();
  if (!SCHEMES.has(parsed.protocol) || !isHost(host)) {
    return undefined;
  }
  const { kind, prefix } = HOSTS[host];
  const segments = parsed.pathname.split("/").filter(Boolean);
  const name = segments[0] === undefined ? undefined : decoded(segments[0]);
  if (segments.length > 1 || (name !== undefined && !NAME.test(name))) {
    return undefined;
  }
  // Every noun names one thing and is nothing without it.
  if (name === undefined) {
    return undefined;
  }
  // A task is a session in its chat's store: an address that names the
  // chat too opens it from anywhere, where one without it needs a chat on
  // screen to stand beside.
  const chat = kind === "task" ? parsed.searchParams.get("chat") : null;
  const href = `${prefix}/${name}`;
  return {
    href: chat !== null && NAME.test(chat) ? `${href}?chat=${chat}` : href,
    kind,
    name,
  };
}

/**
 * The address that names what a screen href shows, as the released app
 * answers to it, for handing to someone outside the window. Undefined for a
 * screen no address names.
 */
export function instrumentUrlOf(href: string): string | undefined {
  const pathname = new URL(href, "http://tabs").pathname;
  for (const [host, { prefix }] of Object.entries(HOSTS)) {
    if (pathname === prefix) {
      return undefined;
    }
    if (pathname.startsWith(`${prefix}/`)) {
      const name = decoded(pathname.slice(prefix.length + 1));
      return NAME.test(name) ? `${APP_NAME_SLUG}://${host}/${name}` : undefined;
    }
  }
  return undefined;
}

/**
 * A path segment as it was written, whichever way it reached here. The
 * router writes a skill's colon as `%3A` into a screen href, and a name is
 * the same name either way; what is not valid encoding is taken as written.
 */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
