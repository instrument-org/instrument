import { type Cookie, type CookiesSetDetails, type Session } from "electron";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import {
  canSaveKeys,
  decodeKeyFile,
  encodeKeyFile,
  KEY_FILE_EXTENSION,
} from "../lib/key-file";
import { log } from "./log";

/**
 * Keeps the browser's session cookies (those a site set with no expiry)
 * across a quit, as Chrome does with "Continue where you left off" and on its
 * update relaunch. Electron's profile never writes them to disk
 * (`persist_session_cookies` is off and no API turns it on), so a site that
 * signs in with one would sign the person out on every quit and update.
 *
 * What the session holds is mirrored from its `changed` events into memory,
 * written encrypted beside the profile a moment after each change and again
 * at exit, and set back as session cookies when the profile next opens.
 * Electron's cookie API does not say which cookies are partitioned, so one
 * comes back unpartitioned; the browser allows third-party cookies, so that
 * gives a site nothing it could not set itself.
 */

const savedCookieSchema = z.object({
  domain: z.string(),
  hostOnly: z.boolean(),
  httpOnly: z.boolean(),
  name: z.string(),
  path: z.string(),
  sameSite: z.enum(["unspecified", "no_restriction", "lax", "strict"]),
  secure: z.boolean(),
  value: z.string(),
});

type SavedCookie = z.output<typeof savedCookieSchema>;

/** How long after a change the file is written, so a page setting many cookies writes it once. */
const WRITE_DELAY_MS = 2000;

const kept = new Map<string, SavedCookie>();
let file: string | undefined;
/** Whether the last run's cookies are still being set back, when `kept` is short of them and the file on disk is the whole of them. */
let isRestoring = false;
let writeTimer: NodeJS.Timeout | undefined;
let writing: Promise<void> = Promise.resolve();

/** What names a cookie in the store: a second with the same domain, path and name replaces it. */
function savedCookieKey(
  cookie: Pick<Cookie, "domain" | "name" | "path">,
): string {
  return `${cookie.domain ?? ""}\t${cookie.path ?? "/"}\t${cookie.name}`;
}

/** What is kept of a session cookie, or undefined for one with no domain to set it back on. */
export function savedCookieOf(cookie: Cookie): SavedCookie | undefined {
  if (!cookie.domain) {
    return undefined;
  }
  return {
    domain: cookie.domain,
    hostOnly: cookie.hostOnly ?? false,
    httpOnly: cookie.httpOnly ?? false,
    name: cookie.name,
    path: cookie.path ?? "/",
    sameSite: cookie.sameSite,
    secure: cookie.secure ?? false,
    value: cookie.value,
  };
}

/**
 * What sets a kept cookie back as it was: on its own host, or on its domain
 * and every host under it, and with no expiry, so it is a session cookie again.
 */
export function cookieToSet(cookie: SavedCookie): CookiesSetDetails {
  const host = cookie.domain.replace(/^\./, "");
  return {
    ...(cookie.hostOnly ? {} : { domain: cookie.domain }),
    httpOnly: cookie.httpOnly,
    name: cookie.name,
    path: cookie.path,
    sameSite: cookie.sameSite,
    secure: cookie.secure,
    url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path}`,
    value: cookie.value,
  };
}

/**
 * Starts keeping `session`'s session cookies in `dir`, setting back the ones
 * the last run kept. Resolves once they are set, which every page's requests
 * wait for (`holdUntil`). A cookie already in the profile (a persistent one by
 * the same name) is left as it is.
 */
export async function keepSessionCookies(
  session: Session,
  dir: string,
): Promise<void> {
  file = path.join(dir, `session-cookies.${KEY_FILE_EXTENSION}`);
  session.cookies.on("changed", (_event, cookie, _cause, removed) => {
    const key = savedCookieKey(cookie);
    const saved =
      !removed && cookie.session ? savedCookieOf(cookie) : undefined;
    if (saved) {
      kept.set(key, saved);
    } else if (!kept.delete(key)) {
      return;
    }
    writeLater();
  });
  isRestoring = true;
  try {
    await restoreSaved(session, file);
  } finally {
    isRestoring = false;
  }
}

async function restoreSaved(session: Session, from: string): Promise<void> {
  const saved = await readSaved(from);
  if (saved.length === 0) {
    return;
  }
  const present = new Set(
    (await session.cookies.get({})).map((cookie) => savedCookieKey(cookie)),
  );
  const restoring = saved.filter(
    (cookie) => !present.has(savedCookieKey(cookie)),
  );
  const results = await Promise.allSettled(
    restoring.map((cookie) => session.cookies.set(cookieToSet(cookie))),
  );
  const failed = results.filter((result) => result.status === "rejected");
  log.info(
    `session cookies restored=${String(restoring.length - failed.length)} failed=${String(failed.length)} alreadyPresent=${String(saved.length - restoring.length)}`,
  );
}

/** Forgets every kept session cookie, for clearing the browser's site data. */
export function forgetSessionCookies(): void {
  kept.clear();
  writeKeptNow();
}

/**
 * Writes what is kept before the process goes, for the quit's last step. A
 * quit before the last run's cookies are all set back leaves their file as
 * it is.
 */
export function writeSessionCookiesNow(): void {
  if (!isRestoring) {
    writeKeptNow();
  }
}

function writeKeptNow(): void {
  clearTimeout(writeTimer);
  writeTimer = undefined;
  const contents = encodedKept();
  if (file === undefined || contents === null) {
    return;
  }
  try {
    if (contents === undefined) {
      fs.rmSync(file, { force: true });
      return;
    }
    const temporary = `${file}.${String(process.pid)}.tmp`;
    // oxlint-disable-next-line studio/no-sync-write -- the quit's last flush, after which app.exit skips any pending write
    fs.writeFileSync(temporary, contents, { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    log.error("Could not write the session cookies", error);
  }
}

function writeLater(): void {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = undefined;
    if (isRestoring) {
      writeLater();
      return;
    }
    writing = writing.then(writeKept, writeKept);
  }, WRITE_DELAY_MS);
}

async function writeKept(): Promise<void> {
  const contents = encodedKept();
  if (file === undefined || contents === null) {
    return;
  }
  try {
    if (contents === undefined) {
      await fs.promises.rm(file, { force: true });
      return;
    }
    const temporary = `${file}.${String(process.pid)}.${String(Date.now())}.tmp`;
    await fs.promises.writeFile(temporary, contents, { mode: 0o600 });
    await fs.promises.rename(temporary, file);
  } catch (error) {
    log.error("Could not write the session cookies", error);
  }
}

/**
 * The file's contents, undefined when nothing is kept (the file goes), or
 * null where there is no keyring to encrypt with, which leaves the file as
 * it is.
 */
function encodedKept(): null | string | undefined {
  if (kept.size === 0) {
    return undefined;
  }
  if (!canSaveKeys()) {
    return null;
  }
  return encodeKeyFile(JSON.stringify([...kept.values()])) ?? null;
}

async function readSaved(from: string): Promise<SavedCookie[]> {
  let text: string;
  try {
    text = await fs.promises.readFile(from, "utf8");
  } catch {
    return [];
  }
  try {
    return z.array(savedCookieSchema).parse(JSON.parse(decodeKeyFile(text)));
  } catch (error) {
    log.error("Could not read the kept session cookies", error);
    return [];
  }
}
