import { shownName, withoutWww } from "@instrument-org/shared";

import { isFolderPath } from "@instrument-org/workspace/client";
import { sum } from "radashi";

import { isDrawnAsItself } from "@/client/components/extend/file-system-row-glyph";
import { type rpcClient } from "@/client/rpc/client";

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
export type CardLink = Answer["links"][number];

/** An app or website the chat worked in, with the pages its replies linked to there. */
export interface CardPlace {
  /** The app's slug, where it is one the app knows. */
  app?: string;
  links: CardLink[];
  name: string;
  /** The website's host, where it is no app. */
  site?: string;
}

/** What the card lists as one: a folder, the files in none, or an app or website with links. */
export type CardPart = { id: string } & (
  | { files: CardFile[]; hostPath: string; kind: "folder"; path: string }
  | { files: CardFile[]; isNamed: boolean; kind: "files" }
  | { kind: "place"; links: CardLink[]; place: CardPlace }
);

/** The most links listed under one app or website, the newest. */
const LINKS_EACH = 9;
/** With more files in no folder than this beside folders, they go under a name of their own. */
const LOOSE_UNNAMED = 2;
/** How many rows the card opens with before the rest of its parts start closed. */
const ROWS = 13;
/** A card with this few rows in all starts with every part open. */
const ROWS_WHOLE = 19;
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
 * The apps and websites a chat's row shows, each with the pages its replies
 * linked to there. A website an app in the directory is on is that app, and a
 * link to a place the chat never worked in, a source it cites, is left out.
 */
export function cardPlacesOf({
  apps,
  appsBySlug,
  links,
  sites,
}: {
  apps: readonly string[];
  appsBySlug: AppsBySlug;
  links: readonly CardLink[];
  sites: readonly string[];
}): CardPlace[] {
  const byName = new Map<string, CardPlace>();
  const add = (place: Omit<CardPlace, "links">) => {
    byName.set(place.name, { ...place, links: [] });
  };
  for (const slug of apps) {
    add({ app: slug, name: appsBySlug.get(slug)?.name ?? slug });
  }
  // The row has the newest last.
  for (const site of sites.toReversed()) {
    const [first = ""] = site.split(".");
    if (!SIGN_IN_HOSTS.has(first) && site.includes(".")) {
      add(placeOfHost(withoutWww(site), appsBySlug));
    }
  }
  for (const link of links) {
    const { host, pathname, search } = new URL(link.url);
    // A site's front page says no more than its row does.
    if (pathname.length > 1 || search !== "") {
      byName.get(placeOfHost(withoutWww(host), appsBySlug).name)?.links.push({
        ...link,
        name: link.name.charAt(0).toUpperCase() + link.name.slice(1),
      });
    }
  }
  return [...byName.values()];
}

function placeOfHost(
  host: string,
  appsBySlug: AppsBySlug,
): Omit<CardPlace, "links"> {
  // docs.google.com is Google Docs before it is anything on google.com.
  const [app] = [...appsBySlug]
    .filter(([, each]) => isSiteOf(host, each))
    .toSorted(([, a], [, b]) => (b.site?.length ?? 0) - (a.site?.length ?? 0));
  return app ? { app: app[0], name: app[1].name } : { name: host, site: host };
}

/** What the card lists, in order: the folders, the files in none, then the apps and websites with links. */
export function cardPartsOf(
  files: readonly CardFile[],
  places: readonly CardPlace[],
): CardPart[] {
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
    ...places
      .filter((place) => place.links.length > 0)
      .toSorted((a, b) => b.links.length - a.links.length)
      .map((place) => ({
        id: `place:${place.name}`,
        kind: "place" as const,
        links: place.links.slice(0, LINKS_EACH),
        place,
      })),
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

/** The parts that start open: every one in a card that stays short, and otherwise the first and those after it that fit. */
export function partsOpenAtFirst(
  parts: readonly CardPart[],
  /** How many lines the places with no links take below the parts. */
  linesBelow: number,
): Set<string> {
  const headings = parts.filter(
    (part) => part.kind !== "files" || part.isNamed,
  ).length;
  const isWhole = headings + sum(parts.map(rowsIn)) + linesBelow <= ROWS_WHOLE;
  let rows = headings;
  const open = new Set<string>();
  for (const [index, part] of parts.entries()) {
    const taken = rowsIn(part);
    if (isWhole || index === 0 || rows + taken <= ROWS) {
      open.add(part.id);
      rows += taken;
    }
  }
  return open;
}

/** The rows a part takes open, its pictures being one line however many there are. */
function rowsIn(part: CardPart): number {
  if (part.kind === "place") {
    return part.links.length;
  }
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

/** What is in the card, in words: 7 files, 2 apps, 1 site. */
export function cardCounts(
  files: readonly CardFile[],
  places: readonly CardPlace[],
): string {
  const apps = places.filter((place) => place.app !== undefined).length;
  const sites = places.length - apps;
  return [
    howMany(documentCount(files), "file"),
    ...(apps > 0 ? [howMany(apps, "app")] : []),
    ...(sites > 0 ? [howMany(sites, "site")] : []),
  ].join(", ");
}
