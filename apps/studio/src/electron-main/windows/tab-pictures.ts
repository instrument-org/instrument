import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { noteStateWrite } from "@/electron-main/lib/state-writes";
import { publisher } from "@/electron-main/rpc/publisher";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * The pictures kept of tabs, their pages and tab groups, one file for each
 * key (`shared/tab-pictures.ts`), beside the browser profile the pages were
 * signed in on: they are of what the pages showed, and stay on this computer
 * with it. `take-pictures.ts` takes them.
 */
const FOLDER = "tab-pictures";
/** Where earlier builds kept theirs, which do not say what sites they show. */
const EARLIER_FOLDERS = ["hover-pictures", "page-thumbnails"];

/** Where a picture is served, by its file's name. */
export const TAB_PICTURE_HOST = "tab-picture";

/** What a picture is of. */
export interface PictureOf {
  key: string;
  /** What it shows, so it is never shown of anything else. */
  shows: string;
  /** The site of every web page seen in it (`registrableDomainOf`). */
  sites: string[];
}

/** A picture kept, by when it was asked for. */
export interface PictureKept {
  at: number;
  key: string;
  shows: string;
  url: string;
}

/** What a picture's file name says of it, everything but its time as a hash. */
interface Named {
  at: number;
  file: string;
  key: string;
  shows: string;
  /** The mark of each site in it (`markOf`), run together, or `every` for too many to name. */
  sites: string;
}

/** A name with a time in it is never served with other bytes. */
const NAME_PATTERN =
  /^([0-9a-f]{40})\.([0-9a-f]{40})\.((?:[0-9a-f]{4})*|every)\.(\d+)\.jpg$/;
/** The most sites a name says, which a file's name has room for. */
const SITES_MAX = 30;

/** What is on disk, read from the folder's names once. */
let index: undefined | { dir: string; held: Promise<Map<string, Named>> };

/** The folder's changes and reads, one after another. */
let work: Promise<unknown> = Promise.resolve();

/** The pictures asked for and not yet kept, oldest first. One thrown away meanwhile is taken out, and one never kept makes room in time. */
const underWay = new Set<Named>();
const UNDER_WAY_MAX = 64;

/** When a picture was last asked for, which no two askings share: it tells two of one key apart. */
let lastAt = 0;

/** Names pictures about to be taken, all of one frame, so what is thrown away before they are kept takes them too. */
export function beginPictures<T extends PictureOf>(
  asked: T[],
): (T & { named: Named })[] {
  lastAt = Math.max(Date.now(), lastAt + 1);
  const at = lastAt;
  const begun = asked.map((each) => {
    const key = hash(each.key);
    const shows = hash(each.shows);
    const sites = marksOf(each.sites);
    const file = `${key}.${shows}.${sites}.${at.toString()}.jpg`;
    return { ...each, named: { at, file, key, shows, sites } };
  });
  for (const { named } of begun) {
    underWay.add(named);
  }
  for (const oldest of underWay) {
    if (underWay.size <= UNDER_WAY_MAX) {
      break;
    }
    underWay.delete(oldest);
  }
  return begun;
}

/**
 * Keeps pictures begun with `beginPictures`, each in place of the one before,
 * on disk, where they outlive a quit. One thrown away since it was begun, or
 * begun before the one there is, is not kept.
 */
export async function keepPictures(
  taken: (PictureOf & { jpeg: Buffer; named: Named })[],
): Promise<PictureKept[]> {
  return inTurn(async () => {
    const { dir, held } = await opened();
    await fs.mkdir(dir, { recursive: true });
    const kept: PictureKept[] = [];
    for (const { jpeg, key, named, shows } of taken) {
      const was = held.get(named.key);
      if (!underWay.delete(named) || (was && was.at > named.at)) {
        continue;
      }
      const partial = path.join(dir, `${named.file}.partial`);
      await fs.writeFile(partial, jpeg);
      noteStateWrite("tab pictures", jpeg.byteLength);
      await fs.rename(partial, path.join(dir, named.file));
      held.set(named.key, named);
      if (was) {
        retire(path.join(dir, was.file));
      }
      kept.push({ at: named.at, key, shows, url: urlOf(named.file) });
    }
    return kept;
  });
}

/** The pictures kept of what is asked for as it stands. One with no picture is left out. */
export async function readPictures(
  wanted: { key: string; shows: string }[],
): Promise<PictureKept[]> {
  return inTurn(async () => {
    const { held } = await opened();
    return wanted.flatMap(({ key, shows }) => {
      const picture = held.get(hash(key));
      return picture?.shows === hash(shows)
        ? [{ at: picture.at, key, shows, url: urlOf(picture.file) }]
        : [];
    });
  });
}

/** Throws away every picture but those of `keys`. */
export async function keepOnlyPictures(keys: string[]): Promise<void> {
  const kept = new Set(keys.map(hash));
  await throwAway(({ key }) => !kept.has(key));
}

/** Throws away the pictures of tabs and groups that are gone. */
export async function forgetPictures(keys: string[]): Promise<void> {
  const gone = new Set(keys.map(hash));
  await throwAway(({ key }) => gone.has(key));
}

/** Throws away every picture a site (`registrableDomainOf`) is seen in. */
export async function forgetSitePictures(site: string): Promise<void> {
  const mark = markOf(site);
  await throwAway(
    ({ sites }) =>
      sites === "every" || sites.match(/.{4}/g)?.includes(mark) === true,
  );
}

/** Throws away every picture. */
export async function clearPictures(): Promise<void> {
  await throwAway(() => true);
}

/**
 * Throws away the pictures `isGone` names: on disk, a replaced one still
 * served included, under way, and in the windows, which are told.
 */
async function throwAway(isGone: (picture: Named) => boolean): Promise<void> {
  for (const picture of underWay) {
    if (isGone(picture)) {
      underWay.delete(picture);
    }
  }
  await inTurn(async () => {
    const { dir, held } = await opened();
    const files = (await namesIn(dir)).filter((file) => {
      const picture = namedIn(file);
      // A write the app quit in the middle of left its partial file.
      return picture === undefined || isGone(picture);
    });
    if (files.length === 0) {
      return;
    }
    for (const [key, picture] of held) {
      if (isGone(picture)) {
        held.delete(key);
      }
    }
    publisher.publish("tab-pictures.thrown-away", { urls: files.map(urlOf) });
    await Promise.all(
      files.map((file) => fs.rm(path.join(dir, file), { force: true })),
    );
  });
}

/**
 * The bytes of a kept picture by its file name, for the app protocol's host;
 * nothing for a name that is not one, or a picture since thrown away.
 */
export async function pictureBytes(file: string): Promise<Buffer | undefined> {
  return namedIn(file)
    ? fs
        .readFile(path.join(workspaceBrowserDir(), FOLDER, file))
        .catch(() => undefined)
    : undefined;
}

/** The folder, and what it holds. Asked for in turn only. */
async function opened() {
  const dir = path.join(workspaceBrowserDir(), FOLDER);
  if (index?.dir !== dir) {
    index = { dir, held: heldIn(dir) };
  }
  return { dir, held: await index.held };
}

async function heldIn(dir: string): Promise<Map<string, Named>> {
  await Promise.all(
    EARLIER_FOLDERS.map((name) =>
      fs
        .rm(path.join(path.dirname(dir), name), {
          force: true,
          recursive: true,
        })
        .catch(() => undefined),
    ),
  );
  const held = new Map<string, Named>();
  for (const file of await namesIn(dir)) {
    const picture = namedIn(file);
    if (!picture) {
      continue;
    }
    const was = held.get(picture.key);
    // Two of one key: one was replaced just before the app last quit.
    const [older, newer] =
      was && was.at > picture.at ? [picture, was] : [was, picture];
    if (older) {
      retire(path.join(dir, older.file));
    }
    held.set(picture.key, newer);
  }
  return held;
}

async function namesIn(dir: string) {
  return fs.readdir(dir).catch((): string[] => []);
}

function namedIn(file: string): Named | undefined {
  const [, key, shows, sites, at] = NAME_PATTERN.exec(file) ?? [];
  return key === undefined ||
    shows === undefined ||
    sites === undefined ||
    at === undefined
    ? undefined
    : { at: Number(at), file, key, shows, sites };
}

/** How long a replaced picture is still served: another window may show its address until it next reads. */
const REPLACED_KEPT_MS = 60_000;

/** A replaced picture's file, removed once no window should still be showing it. */
function retire(file: string) {
  setTimeout(() => {
    void fs.rm(file, { force: true });
  }, REPLACED_KEPT_MS).unref();
}

async function inTurn<T>(step: () => Promise<T>): Promise<T> {
  const mine = work.then(step);
  work = mine.catch(() => undefined);
  return mine;
}

function marksOf(sites: string[]): string {
  const marks = new Set(sites.map(markOf));
  return marks.size > SITES_MAX ? "every" : [...marks].join("");
}

/** A site in a file's name: too little of its hash to say which it is. Two sites with one mark lose their pictures together. */
function markOf(site: string) {
  return hash(site).slice(0, 4);
}

function urlOf(file: string) {
  return `${APP_PROTOCOL}://${TAB_PICTURE_HOST}/${file}`;
}

function hash(text: string) {
  return createHash("sha1").update(text).digest("hex");
}
