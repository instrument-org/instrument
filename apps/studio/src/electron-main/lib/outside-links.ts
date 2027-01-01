import {
  type FileLink,
  fromHome,
  isInstrumentAddress,
  isOutsideLinkHost,
  type OutsideTab,
  outsideLinkOf,
  PAGES_DOMAIN,
  projectOfLink,
} from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { type listProjects } from "@instrument-org/workspace/chats";
import { addressOfTab, fileAddressOf } from "@/shared/bookmark-address";
import { fileHref, folderHref, missingPathHref } from "@/shared/computer-href";

import { type AddedLink } from "../outside-links/outside-link-store";

import {
  type AppWindowAsk,
  outsideOpensOf,
  tabHrefOfAsk,
} from "../windows/app-window-asks";
import { hostPathOfUrlPath } from "./computer-files";
import { isFromInternet } from "./download-mark";
import { logger } from "./electron-logger";
import {
  fetchHostedPage,
  hostedPageUrl,
  keepHostedPage,
  withGuideAddress,
} from "./hosted-page";
import { isRefusedFile } from "./refused-files";
import { hostClient } from "./workspace-host-client";

/**
 * Links from outside the app: a browser, another app, a note. The OS hands
 * them over with nothing to say who wrote them, and a site the person has
 * told their browser to let open Instrument can send one with no click at
 * all. So a link only ever puts something in front of the person: a screen,
 * a file or folder, or a new chat's words, never sent. See
 * `docs/architecture/deep-links.md`.
 */

/** How long the same link again is the same click, not a new one. */
const REPEAT_MS = 3000;

/** How many links a minute open; a site looping on one gets no further. */
const PER_MINUTE = 10;

/** How many asks may wait for the window before another link is let go. */
const WAITING_MAX = 10;

/** The most of a link the app does not know that the log keeps. */
const LOGGED_MAX = 200;

/**
 * A page runs, and one opened in the app's browser reads its folder and
 * below, so a page a site just saved into Downloads could read the rest. A
 * link to a page the system marks as downloaded opens its folder with it
 * selected, for the person to open themselves; any other page opens.
 */
const PAGE = /\.(?:x?html?|shtml)$/i;

/**
 * Lets a link through, or not: the same link again within a moment, or more
 * than a few a minute, is let go.
 */
export function createLinkGate({
  now = Date.now,
}: { now?: () => number } = {}) {
  let recent: { at: number; url: string }[] = [];
  return (url: string): boolean => {
    const at = now();
    recent = recent.filter((link) => at - link.at < 60_000);
    if (
      recent.length >= PER_MINUTE ||
      recent.some((link) => link.url === url && at - link.at < REPEAT_MS)
    ) {
      return false;
    }
    recent.push({ at, url });
    return true;
  };
}

/**
 * Puts hand-overs from outside up in the order they arrived, however long
 * each takes to read: a link checks its paths on disk and may fetch a page,
 * so a quick one handed over after a slow one would otherwise open first.
 * Each hand-over is read as soon as it comes, and `show` runs for it only
 * once every earlier one has been shown or has failed.
 */
export function createArrivalOrder() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(reading: Promise<T>, show: (read: T) => void): Promise<void> => {
    const turn = last.then(() => reading).then(show);
    last = turn.catch(() => undefined);
    return turn;
  };
}

/** The order this process puts up what comes from outside in. */
export const inArrivalOrder = createArrivalOrder();

/**
 * How a path from a link is judged, and how a hosted page is fetched and
 * kept; each is the real one outside a test.
 */
type PathChecks = {
  fetchPage?: typeof fetchHostedPage;
  /** The person's home folder, which `~` at the start of a path means. */
  home?: string;
  hostPaths?: typeof path;
  isDownloaded?: (hostPath: string) => Promise<boolean>;
  isRefused?: (hostPath: string) => Promise<boolean>;
  keepPage?: (id: string, body: Uint8Array) => Promise<string>;
  placeOf?: (hostPath: string) => Promise<Place>;
  /** The projects a link's `project` or `cwd` may name, with their folders on this computer. */
  projects?: typeof listProjects;
};

/** What a link comes to: what it asks of the window, and what it adds to the list of links. */
export interface OutsideLinkRead {
  /** What it asks of the window, in order. */
  asks: AppWindowAsk[];
  /**
   * For a link to files, folders and web pages, how it opens where those are
   * listed (`outside_links`): what it asks of the window then, each thing it
   * names for the list, and the `group` it named, which the list has as the
   * topic.
   */
  listed?: {
    asks: AppWindowAsk[];
    links: AddedLink[];
    topic?: string;
  };
}

/** What a link asks of the window, in order, where what it opens is not listed. */
export async function asksOfOutsideLink(
  url: string,
  checks: PathChecks = {},
): Promise<AppWindowAsk[]> {
  return (await readOutsideLink(url, checks)).asks;
}

/**
 * Reads a link. A link that is not one the app
 * knows (a noun it has no screen for, a shape a noun refuses, or not the
 * app's scheme at all) asks the window to say so, in fixed words that carry
 * nothing of the link, and says whether it leads with a noun this build
 * does not know, which is the one kind a newer build may read. A link to several
 * files asks for each just as a link to one does, once each however many
 * ways it is written, and then says how many it left past the cap.
 */
export async function readOutsideLink(
  url: string,
  checks: PathChecks = {},
): Promise<OutsideLinkRead> {
  const link = outsideLinkOf(url);
  switch (link?.kind) {
    case undefined: {
      return {
        asks: [
          {
            shape: linkShapeOf(url),
            type: "linkNotOpened",
            unknownNoun: isInstrumentAddress(url) && leadsWithUnknownNoun(url),
          },
        ],
      };
    }
    case "screen": {
      return { asks: [{ href: link.href, type: "openScreen" }] };
    }
    case "new": {
      return {
        asks: [
          {
            ...(link.project === undefined ? {} : { project: link.project }),
            type: "newChat",
            words: link.words,
          },
        ],
      };
    }
    case "file": {
      const found = await askOfPath(link, checks);
      return found
        ? {
            asks: [found.ask],
            listed: listedRead([{ ...found, tab: { ...link, kind: "path" } }]),
          }
        : { asks: [] };
    }
    case "files": {
      const project = await projectOfFilesLink(link, checks);
      const read = await Promise.all(
        link.tabs.map(
          async (tab): Promise<ReadTab> => ({
            tab,
            ...(tab.kind === "path" ? await askOfPath(tab, checks) : {}),
          }),
        ),
      );
      const notOpened: AppWindowAsk[] =
        link.notOpened > 0
          ? [{ count: link.notOpened, type: "notOpened" }]
          : [];
      // A link that puts something on a side, or names a screen of the app,
      // a chat's included, opens the tab group it asks for wherever its
      // files are listed.
      const makesGroup = link.tabs.some(
        (tab) => tab.side !== undefined || tab.kind === "screen",
      );
      if (
        link.tabs.some((tab) => tab.kind !== "path" || tab.side !== undefined)
      ) {
        const asks = outsideOpensOf(
          [groupOfTabs(read), ...notOpened],
          link.group,
          project,
        );
        const listed = listedRead(read, {
          notOpened,
          project,
          topic: link.group,
        });
        return {
          asks,
          listed: listed && makesGroup ? { ...listed, asks } : listed,
        };
      }
      const asks = new Map<string, AppWindowAsk>();
      for (const { ask } of read) {
        // Two spellings of one path ask for the same thing.
        if (ask) {
          asks.set(JSON.stringify(ask), ask);
        }
      }
      const all = [...asks.values(), ...notOpened];
      return {
        asks:
          link.group === undefined && project === undefined
            ? all
            : outsideOpensOf(all, link.group, project),
        listed: listedRead(read, { notOpened, project, topic: link.group }),
      };
    }
    case "page": {
      const ask = await askOfPage(link, checks);
      return {
        asks: [ask],
        ...(ask.type === "openFile"
          ? {
              listed: {
                asks: [
                  { hrefs: [fileHref(ask.hostPath)], type: "openOutsideLink" },
                ],
                links: [{ hosted: true, url: fileAddressOf(ask.hostPath) }],
              },
            }
          : {}),
      };
    }
    case "update": {
      return {
        asks: [
          {
            type: "checkForUpdates",
            ...(link.version === undefined ? {} : { version: link.version }),
          },
        ],
      };
    }
  }
}

/** One tab a link names, with what its path comes to where it is a path. */
type ReadTab = { tab: OutsideTab } & Partial<ReadPath>;

/** The address a tab of a link opens at: none for a path that opens nothing. */
function hrefOfReadTab({ ask, tab }: ReadTab): string | undefined {
  return tab.kind === "path"
    ? ask && tabHrefOfAsk(ask)
    : tab.kind === "web"
      ? tab.url
      : tab.href;
}

/**
 * How a link opens where what links open is listed: everything it names opens
 * in the tab group for links, the first up, and every file, folder and web
 * page of it goes on the list. Nothing for a link none of whose tabs is one.
 */
function listedRead(
  read: readonly ReadTab[],
  {
    notOpened = [],
    project,
    topic,
  }: {
    notOpened?: readonly AppWindowAsk[];
    project?: string | undefined;
    topic?: string | undefined;
  } = {},
): OutsideLinkRead["listed"] {
  const links = read.flatMap(({ tab, url }): AddedLink[] =>
    tab.kind === "web"
      ? [{ url: tab.url }]
      : url === undefined
        ? []
        : [{ url }],
  );
  // Two spellings of one path open at the same address.
  const hrefs = [...new Set(read.flatMap((each) => hrefOfReadTab(each) ?? []))];
  if (hrefs.length === 0 || links.length === 0) {
    return undefined;
  }
  return {
    asks: [
      {
        hrefs,
        ...(project === undefined ? {} : { project }),
        type: "openOutsideLink",
      },
      ...notOpened,
    ],
    links,
    ...(topic === undefined ? {} : { topic }),
  };
}

/**
 * The id of the project a group a `files` link makes is in: the one its
 * `project` names, by id or name (`projectOfLink`), and otherwise the one
 * with a folder on this computer, primary or other, holding the link's `cwd`,
 * the closest of several. A folder holding the home folder names nothing,
 * since every agent's work is in it. None where neither names a project in
 * use.
 */
async function projectOfFilesLink(
  { cwd, project }: { cwd?: string; project?: string },
  {
    home = os.homedir(),
    hostPaths = path,
    projects = () => hostClient().internal.chats.listProjects(),
  }: PathChecks,
): Promise<string | undefined> {
  if (project === undefined && cwd === undefined) {
    return undefined;
  }
  const known = await projects();
  const named =
    project === undefined ? undefined : projectOfLink(known, project);
  if (named !== undefined || cwd === undefined) {
    return named?.id;
  }
  const worked = hostPathOfUrlPath(fromHome(cwd, home, hostPaths), hostPaths);
  if (worked === undefined || !hostPaths.isAbsolute(worked)) {
    return undefined;
  }
  const holds = (folder: string, inner: string) => {
    const between = hostPaths.relative(folder, inner);
    return (
      between === "" ||
      (between !== ".." &&
        !between.startsWith(`..${hostPaths.sep}`) &&
        !hostPaths.isAbsolute(between))
    );
  };
  let closest: { depth: number; id: string } | undefined;
  for (const each of known) {
    if (each.retired === true) {
      continue;
    }
    for (const folder of [
      each.folder,
      ...(each.folders ?? []).map((other) => other.path),
    ]) {
      if (
        folder === undefined ||
        !hostPaths.isAbsolute(folder) ||
        holds(folder, home) ||
        !holds(folder, worked)
      ) {
        continue;
      }
      const depth = hostPaths.resolve(folder).split(hostPaths.sep).length;
      if (closest === undefined || depth > closest.depth) {
        closest = { depth, id: each.id };
      }
    }
  }
  return closest?.id;
}

/**
 * The tab group a link with a side named, a web page or a screen of the app
 * opens: each tab at its address, on the side the link put it, with a path
 * `askOfPath` opens nothing for left out.
 */
function groupOfTabs(read: readonly ReadTab[]): AppWindowAsk {
  const placed = read.map((each) => ({
    href: hrefOfReadTab(each),
    side: each.tab.side,
  }));
  const on = (side: OutsideTab["side"]) =>
    placed.flatMap((tab) =>
      tab.side === side && tab.href !== undefined ? [tab.href] : [],
    );
  const [left, right] = [on("left"), on("right")];
  return {
    hrefs: on(undefined),
    ...(left.length === 0 ? {} : { left }),
    ...(right.length === 0 ? {} : { right }),
    type: "openGroup",
  };
}

/**
 * What a hosted page asks of the window: the copy kept of it in Downloads,
 * opened as a page, which is safe because a page there reaches only itself
 * (`local-file-policy.ts`); or, when its host does not hand it over or the
 * folder takes no file, the window saying so and opening nothing.
 */
async function askOfPage(
  { id, token }: { id: string; token: string },
  { fetchPage = fetchHostedPage, keepPage = keepHostedPage }: PathChecks,
): Promise<AppWindowAsk> {
  const host = `${id}.${PAGES_DOMAIN}`;
  const fetched = await fetchPage(id, { token });
  if ("failed" in fetched) {
    logger.scope("outside-link").info(`${host} ${fetched.failed}`);
    return { host, type: "pageNotOpened", why: "noAnswer" };
  }
  try {
    const body = withGuideAddress(fetched.body, hostedPageUrl(id, token));
    return { hostPath: await keepPage(id, body), type: "openFile" };
  } catch (error) {
    logger
      .scope("outside-link")
      .warn(`A copy of ${host} could not be kept in Downloads`, error);
    return { host, type: "pageNotOpened", why: "notKept" };
  }
}

/** What a path from a link comes to: what it asks of the window, and the address the list of links keeps it by. */
interface ReadPath {
  ask: AppWindowAsk;
  url: string;
}

/**
 * What a path from a link asks of the window, or nothing for a path that is
 * not plainly one on this computer (a step up, a network share, a relative
 * one) or a place the app refuses to show. A path starting at `~` is read
 * from the person's home folder first, so every check judges the path it
 * leads to. The place in a page the link named goes with the file it comes
 * to, after every check, and is left behind wherever the link comes to a
 * folder instead.
 */
async function askOfPath(
  { path: linkPath, place: inPage }: FileLink,
  {
    home = os.homedir(),
    hostPaths = path,
    isDownloaded = isFromInternet,
    isRefused = isRefusedFile,
    placeOf = placeOnDisk,
  }: PathChecks,
): Promise<ReadPath | undefined> {
  const named = fromHome(linkPath, home, hostPaths);
  // On Windows a path from a link names its drive: one starting at a slash
  // is on whichever drive is current, which `hostPathOfUrlPath` adds.
  if (hostPaths.sep === "\\" && !/^\/?[A-Z]:[/\\]/i.test(named)) {
    return undefined;
  }
  const hostPath = hostPathOfUrlPath(named, hostPaths);
  if (hostPath === undefined || (await isRefused(hostPath))) {
    return undefined;
  }
  const place = await placeOf(hostPath);
  if (place === "folder") {
    return {
      ask: { href: folderHref(hostPath), type: "openScreen" },
      url: fileAddressOf(hostPath, { isFolder: true }),
    };
  }
  // A tab at the path, which says it can't find it and shows it once it is
  // there, as a tab whose file went missing does. A page that lands there
  // is checked for the downloaded mark first, as one already there is below
  // (`fromLink`), so a page a site puts there later is never run from the
  // link.
  if (place === "missing") {
    const href = missingPathHref(hostPath, linkPath, {
      fromLink: true,
      ...(inPage === undefined ? {} : { place: inPage }),
    });
    return {
      ask: { href, type: "openScreen" },
      url: addressOfTab({ href, kind: "screen" }) ?? fileAddressOf(hostPath),
    };
  }
  const url = fileAddressOf(hostPath);
  if (PAGE.test(hostPath) && (await isDownloaded(hostPath))) {
    return {
      ask: {
        href: folderHref(hostPaths.dirname(hostPath), {
          select: hostPaths.basename(hostPath),
        }),
        type: "openScreen",
      },
      url,
    };
  }
  return {
    ask: {
      hostPath,
      ...(inPage === undefined ? {} : { place: inPage }),
      type: "openFile",
    },
    url,
  };
}

/**
 * What is at a path: a folder, nothing, or something else, which is also
 * what a path the system will not say anything about counts as, so a file in
 * a folder the app may not read is shown saying so rather than as missing.
 */
type Place = "folder" | "missing" | "other";

async function placeOnDisk(hostPath: string): Promise<Place> {
  try {
    return (await fs.stat(hostPath)).isDirectory() ? "folder" : "other";
  } catch (error) {
    return error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
      ? "missing"
      : "other";
  }
}

/** The ones a link is let through by, for this process. */
const processGate = createLinkGate();

/**
 * Opens what a link from outside names, through `ask`, which puts it in
 * front of the person once the window can show it: everything one link asks
 * for in one call, so the window comes forward once. A link counts once
 * against the gate, however many paths it carries, and opens after every
 * hand-over that arrived before it (`inArrivalOrder`). Every link says in the
 * log what came of it, by its noun alone, since a `new` link's words and a
 * file's path are the person's. A link leading with a noun the app does not
 * know (`leadsWithUnknownNoun`) is the one exception: the log keeps its
 * first `LOGGED_MAX` characters, which is the only place its text goes,
 * since the window says nothing of it. A noun the app knows in a shape it
 * refuses (a `new` link with too many words, a path where none belongs) and
 * a link with no noun at all are logged by the noun alone, like the rest.
 */
export async function openOutsideLink(
  url: string,
  {
    ask,
    checks,
    comeForward,
    failed = () => undefined,
    gate = processGate,
    inOrder = inArrivalOrder,
    list,
    log,
    waiting,
  }: {
    ask: (asks: readonly AppWindowAsk[]) => void;
    checks?: PathChecks;
    /** Brings the app forward, for a link that names nothing (`isBareLink`). */
    comeForward: () => void;
    /** Reports what failed while the link was read. */
    failed?: (error: unknown) => void;
    gate?: (url: string) => boolean;
    /** Holds what the link asks for until every earlier hand-over is up (`createArrivalOrder`). */
    inOrder?: ReturnType<typeof createArrivalOrder>;
    /**
     * Adds what a link names to the list of links, or nothing where links
     * are not listed now (the `outside_links` flag, Save history). Asked as
     * each link is shown.
     */
    list?: () =>
      | ((links: readonly AddedLink[], topic: string | undefined) => void)
      | undefined;
    log: (line: string) => void;
    /** How many asks wait for the window now. */
    waiting: () => number;
  },
) {
  const noun = nounOf(url);
  if (waiting() >= WAITING_MAX) {
    log(
      `Let a ${noun} link go: ${WAITING_MAX} asks already wait for the window`,
    );
    return;
  }
  if (!gate(url)) {
    log(`Let a ${noun} link go: the same link again, or too many this minute`);
    return;
  }
  if (isBareLink(url)) {
    log("A bare link brings the window forward");
    comeForward();
    return;
  }
  // A link that fails to read still asks the window to say it did not open,
  // so a person who followed it sees something.
  const reading = readOutsideLink(url, checks).catch(
    (error: unknown): OutsideLinkRead => {
      log(`A ${noun} link failed to read`);
      failed(error);
      return {
        asks: [
          {
            shape: linkShapeOf(url),
            type: "linkNotOpened",
            unknownNoun: false,
          },
        ],
      };
    },
  );
  await inOrder(reading, ({ asks, listed }) => {
    const add = listed === undefined ? undefined : list?.();
    if (listed && add) {
      add(listed.links, listed.topic);
    }
    const asked = listed && add ? listed.asks : asks;
    if (asked.length === 0) {
      log(
        `A ${noun} link opens nothing: it names a path that is not plainly this computer's or that the app refuses`,
      );
      return;
    }
    if (asked.some((each) => each.type === "linkNotOpened")) {
      log(
        leadsWithUnknownNoun(url)
          ? `A link the app does not know asks the window to say so: ${url.slice(0, LOGGED_MAX)}`
          : `A ${noun} link in a shape the app does not read (${linkShapeOf(url)}) asks the window to say so`,
      );
    } else {
      log(
        `A ${noun} link asks the window to ${asked.map((each) => each.type).join(", ")}`,
      );
    }
    ask(asked);
  });
}

/**
 * Whether a link leads with a noun no reading of links here takes, which is
 * when the log keeps its text. The noun is read without a port or a login,
 * so neither makes a noun the app knows look like another.
 */
function leadsWithUnknownNoun(url: string) {
  const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : "";
  return host !== "" && !isOutsideLinkHost(host);
}

/**
 * The app's scheme and nothing after it (`instrument://`), which a sign-in
 * page's Open Instrument button sends: it opens the app as it was left.
 */
function isBareLink(url: string) {
  if (!isInstrumentAddress(url)) {
    return false;
  }
  const { host, pathname, search, hash } = new URL(url);
  return (
    host === "" && (pathname === "" || pathname === "/") && !search && !hash
  );
}

/**
 * What a link is made of, with none of its words: its scheme, its noun, and
 * whether it has a path, a query and a fragment (`instrument://chat/…?…`).
 * A link that does not open is logged and offered for a report this way, so
 * a path or a chat's words in it stay on the computer.
 */
export function linkShapeOf(url: string) {
  if (!URL.canParse(url)) {
    return "malformed";
  }
  const { hash, host, pathname, protocol, search } = new URL(url);
  const pathPart = pathname === "" || pathname === "/" ? "" : "/…";
  return `${protocol}//${host.toLowerCase()}${pathPart}${search ? "?…" : ""}${hash ? "#…" : ""}`;
}

/** The noun a link leads with, which is all of it the log keeps. */
function nounOf(url: string) {
  return URL.canParse(url)
    ? new URL(url).host.toLowerCase() || "bare"
    : "malformed";
}
