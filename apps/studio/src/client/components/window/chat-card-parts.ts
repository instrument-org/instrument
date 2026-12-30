import { shownName, withoutWww } from "@instrument-org/shared";

import { isFolderPath } from "@instrument-org/workspace/client";
import { unique } from "radashi";

import { isDrawnAsItself } from "@/client/components/extend/file-system-row-glyph";
import { type rpcClient } from "@/client/rpc/client";
import { registrableDomainOf } from "@/shared/registrable-domain";

import { type AppsBySlug, isSiteOf } from "./apps-by-slug";

type Answer =
  Awaited<
    ReturnType<typeof rpcClient.workspace.chats.live.files.call>
  > extends AsyncIterable<infer Files>
    ? Files
    : never;

export type CardFile = Answer["made"][number] & {
  /** Whether the person sent it, rather than a reply handing it over. */
  isSent: boolean;
};

/** An app, by its slug, or a website that is no app's, by the host its icon is read from. */
export type CardPlace = { name: string } & (
  | { app: string }
  | { app?: undefined; host: string }
);

/** A web page a reply linked to, and where it is. */
export type CardLink = Answer["links"][number] & { place: CardPlace };

/** What the card lists its files as: a folder, or the files in none. */
export type CardPart = { files: CardFile[]; id: string } & (
  | { hostPath: string; kind: "folder"; path: string }
  | { isNamed: boolean; kind: "files" }
);

/** How many links, websites or apps are listed before the rest wait behind Show more. */
const LISTED_FIRST = 5;
/** With more files in no folder than this beside folders, they go under a name of their own. */
const LOOSE_UNNAMED = 2;
/** How many rows the open card shows without scrolling. */
const ROWS = 17;
/** What a host starts with where people only sign in. */
const SIGN_IN_HOSTS = new Set(["accounts", "auth", "login", "signin", "sso"]);

/** A chat's files the card can list, the newest first: those on this computer, and those another is known to have. */
export function cardFilesOf(
  answer: Pick<Answer, "made" | "sent"> | undefined,
): CardFile[] {
  return [
    ...(answer?.made ?? []).map((file) => ({ ...file, isSent: false })),
    ...(answer?.sent ?? []).map((file) => ({ ...file, isSent: true })),
  ]
    .filter((file) => file.isHere || file.computer !== undefined)
    .toSorted((a, b) => b.at - a.at);
}

/**
 * The pages a chat's replies linked to in the apps and websites it worked in,
 * the newest first, one for each name on a website. A link anywhere else is a
 * source a reply cites, named by words that say little out of it.
 */
export function cardLinksOf({
  apps,
  appsBySlug,
  links,
  sites,
}: {
  apps: readonly string[];
  appsBySlug: AppsBySlug;
  links: Answer["links"];
  sites: readonly string[];
}): CardLink[] {
  const worked = new Set([
    ...apps.map((slug) => appsBySlug.get(slug)?.name),
    ...sites.map((host) => placeOfHost(host, appsBySlug).name),
  ]);
  return unique(
    links
      .map((link) => ({
        ...link,
        name: link.name.charAt(0).toUpperCase() + link.name.slice(1),
        place: placeOfHost(new URL(link.url).host, appsBySlug),
      }))
      .filter(({ place, url }) => worked.has(place.name) && !isFrontPage(url)),
    ({ name, place }) => `${place.name} ${name}`,
  );
}

function isFrontPage(url: string) {
  const { pathname, search } = new URL(url);
  return pathname.length <= 1 && search === "";
}

/** The websites a chat's work reached, the newest first and each once, without those a link is listed from. */
export function cardWebsitesOf({
  appsBySlug,
  links,
  sites,
}: {
  appsBySlug: AppsBySlug;
  links: readonly CardLink[];
  sites: readonly string[];
}): CardPlace[] {
  const linked = new Set(links.map(({ place }) => place.name));
  return unique(
    // The row has the newest last.
    sites
      .toReversed()
      .filter(
        (host) =>
          host.includes(".") && !SIGN_IN_HOSTS.has(host.split(".")[0] ?? ""),
      )
      .map((host) => placeOfHost(host, appsBySlug)),
    ({ name }) => name,
  ).filter(({ name }) => !linked.has(name));
}

/** The apps a chat used, each account once, without those a link or website is listed from. */
export function cardAppsOf({
  apps,
  appsBySlug,
  links,
  websites,
}: {
  apps: readonly string[];
  appsBySlug: AppsBySlug;
  links: readonly CardLink[];
  websites: readonly CardPlace[];
}): CardPlace[] {
  const listed = new Set(
    [...links.map(({ place }) => place), ...websites].map(({ name }) => name),
  );
  return unique(
    apps.flatMap((slug) => {
      const app = appsBySlug.get(slug);
      return app && !listed.has(app.name)
        ? [{ app: slug, name: app.title ?? app.name }]
        : [];
    }),
    ({ name }) => name,
  );
}

function placeOfHost(host: string, appsBySlug: AppsBySlug): CardPlace {
  const bare = withoutWww(host);
  // docs.google.com is Google Docs before it is anything on google.com.
  const [app] = [...appsBySlug]
    .filter(([, each]) => isSiteOf(bare, each))
    .toSorted(([, a], [, b]) => (b.site?.length ?? 0) - (a.site?.length ?? 0));
  return app
    ? { app: app[0], name: app[1].name }
    : { host: bare, name: registrableDomainOf(bare) };
}

/** What the card lists its files as, in order: the folders, then the files in none. */
export function cardPartsOf(files: readonly CardFile[]): CardPart[] {
  const folders = new Map<string, Extract<CardPart, { kind: "folder" }>>();
  const loose: CardFile[] = [];
  for (const file of files) {
    if (!file.folder) {
      loose.push(file);
      continue;
    }
    const { hostPath, path } = file.folder;
    const part = folders.get(hostPath) ?? {
      files: [],
      hostPath,
      id: `folder:${hostPath}`,
      kind: "folder",
      path,
    };
    folders.set(hostPath, part);
    // A folder handed over itself is the part, and no row in it.
    if (file.path !== path) {
      part.files.push(file);
    }
  }
  return [
    ...folders.values(),
    ...(loose.length > 0
      ? [
          {
            files: loose,
            id: "files",
            isNamed: folders.size > 0 && loose.length > LOOSE_UNNAMED,
            kind: "files" as const,
          },
        ]
      : []),
  ];
}

/** Whether a file is drawn as its own picture, among others in one line. */
export function isPicture(file: CardFile): boolean {
  return (
    file.isHere &&
    file.hostPath !== null &&
    !isFolderPath(file.path) &&
    isDrawnAsItself({ name: shownName(file.path) })
  );
}

/** The parts that start open: the first, and those after it that fit with every list in view. */
export function partsOpenAtFirst(
  parts: readonly CardPart[],
  /** How many rows the lists below the files take. */
  rowsBelow: number,
): Set<string> {
  let rows =
    rowsBelow +
    parts.filter((part) => part.kind !== "files" || part.isNamed).length;
  const open = new Set<string>();
  for (const [index, part] of parts.entries()) {
    const taken = rowsIn(part);
    if (index === 0 || rows + taken <= ROWS) {
      open.add(part.id);
      rows += taken;
    }
  }
  return open;
}

/** The rows a part takes open, its pictures being one line however many there are. */
function rowsIn(part: CardPart): number {
  const pictures = part.files.filter(isPicture).length;
  return part.files.length - Math.max(0, pictures - 1);
}

export function howMany(count: number, one: string): string {
  return `${count} ${one}${count === 1 ? "" : "s"}`;
}

/** The files in the card, without the folders handed over beside them. */
export function documentCount(files: readonly CardFile[]): number {
  return files.filter((file) => !isFolderPath(file.path)).length;
}

/** What is in the card, in words: 7 files, 2 links, 1 website, 3 apps. */
export function cardCounts(
  files: readonly CardFile[],
  links: readonly CardLink[],
  websites: readonly CardPlace[] = [],
  apps: readonly CardPlace[] = [],
): string {
  return [
    howMany(documentCount(files), "file"),
    ...(links.length > 0 ? [howMany(links.length, "link")] : []),
    ...(websites.length > 0 ? [howMany(websites.length, "website")] : []),
    ...(apps.length > 0 ? [howMany(apps.length, "app")] : []),
  ].join(", ");
}

/** How many of a list show at first: all of one that Show more would hide a single row of. */
export function listedFirst(count: number): number {
  return count <= LISTED_FIRST + 1 ? count : LISTED_FIRST;
}

/** The rows a list takes at first, its title and Show more included. */
export function rowsOfList(count: number): number {
  const first = listedFirst(count);
  return count === 0 ? 0 : 1 + first + (first < count ? 1 : 0);
}
