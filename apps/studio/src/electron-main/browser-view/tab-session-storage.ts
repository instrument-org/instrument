import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "@instrument-org/workspace/electron";
import { type WebContents, type WebFrameMain } from "electron";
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
 * A tab's `sessionStorage` across the guests that stand in for one another:
 * a discard, a move to another window, and a relaunch each drop a tab's guest
 * and bring up a new one on its history, whose pages would otherwise start
 * with an empty `sessionStorage`. Chrome keeps it across its own discards and
 * session restore, and sites count on that: a Microsoft sign-in keeps its
 * tokens there, and a form of several steps its progress.
 *
 * What each origin in the page has is read from the page's frames before the
 * guest goes, kept by the tab's target, and put back in the new guest by a
 * script the debugger runs in each new document before the page's own, for
 * the documents the guest's history loads as it comes back. For the next
 * launch it is written encrypted beside the tabs' histories, as the session
 * cookies are, since it can hold sign-in tokens.
 */

/** The most of a tab's `sessionStorage` kept, in characters of its keys and values; origins past it are left out whole, the page's own first. */
export const TAB_SESSION_STORAGE_MOST = 512 * 1024;

/** The most kept across every tab for the next launch, the tabs saved last coming first. */
export const SAVED_SESSION_STORAGE_MOST = 8 * 1024 * 1024;

/** How many origins of a page are read, its own first. */
const ORIGINS_MOST = 20;

/** How long a frame is given to answer a read, or the debugger a command, before going on without it. */
const ANSWER_WAIT_MS = 1000;

/** What the file is called in the workspace's browser folder. */
export const TAB_SESSION_STORAGE_FILE = `tab-session-storage.${KEY_FILE_EXTENSION}`;

/** The key the tabs are kept under, bumped when what they mean changes. */
const TABS_KEY = "tabs.v1";

const OriginStorageSchema = z.object({
  items: z.array(z.tuple([z.string(), z.string()])),
  origin: z.string(),
});

/** One origin's `sessionStorage` in a tab, as `[key, value]` pairs. */
type OriginStorage = z.output<typeof OriginStorageSchema>;

/** A tab's `sessionStorage`, origin by origin, the page's own first. */
export type TabSessionStorage = OriginStorage[];

const SavedTabSchema = z.object({
  origins: z.array(OriginStorageSchema),
  targetId: BrowserTargetIdSchema,
});

const sizeOf = ({ items }: OriginStorage) =>
  items.reduce((size, [key, value]) => size + key.length + value.length, 0);

const isWebOrigin = (origin: string) =>
  origin.startsWith("https://") || origin.startsWith("http://");

/**
 * What is kept of a tab's `sessionStorage`: each web origin once, with
 * something in it, as many as fit {@link TAB_SESSION_STORAGE_MOST} in the
 * order given. None where nothing is left.
 */
export function sessionStorageToKeep(
  origins: readonly OriginStorage[],
): TabSessionStorage | null {
  const seen = new Set<string>();
  let budget = TAB_SESSION_STORAGE_MOST;
  const kept: OriginStorage[] = [];
  for (const each of origins) {
    if (
      !isWebOrigin(each.origin) ||
      seen.has(each.origin) ||
      each.items.length === 0
    ) {
      continue;
    }
    seen.add(each.origin);
    const size = sizeOf(each);
    if (size <= budget) {
      budget -= size;
      kept.push(each);
    }
  }
  return kept.length === 0 ? null : kept;
}

/** Settles as `promise` does, or with `fallback` after `ms`. */
function withinMs<T>(promise: Promise<T>, ms: number, fallback: T) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        resolve(fallback);
      }, ms);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

/** Run in a frame: its origin and its `sessionStorage`, with no items where they come to more than `most`. */
const READ_IN_PAGE = `function (most) {
  try {
    const storage = window.sessionStorage;
    const items = [];
    let size = 0;
    for (let at = 0; at < storage.length; at++) {
      const key = storage.key(at);
      const value = key === null ? null : storage.getItem(key);
      if (key !== null && value !== null) {
        size += key.length + value.length;
        if (size > most) {
          return { items: [], origin: location.origin };
        }
        items.push([key, value]);
      }
    }
    return { items, origin: location.origin };
  } catch {
    return null;
  }
}`;

/**
 * What a live guest's frames have in `sessionStorage`, its page's origin
 * first, each other web origin read from the first frame of it. None where
 * the page has nothing, or no frame answered.
 */
export async function readSessionStorage(
  guest: WebContents,
): Promise<TabSessionStorage | null> {
  try {
    const main = guest.mainFrame;
    const byOrigin = new Map<string, WebFrameMain>();
    for (const frame of [main, ...main.framesInSubtree]) {
      if (
        byOrigin.size < ORIGINS_MOST &&
        isWebOrigin(frame.origin) &&
        !byOrigin.has(frame.origin)
      ) {
        byOrigin.set(frame.origin, frame);
      }
    }
    const read = await Promise.all(
      Array.from(byOrigin.values(), (frame) =>
        withinMs(
          frame
            .executeJavaScript(
              `(${READ_IN_PAGE})(${String(TAB_SESSION_STORAGE_MOST)})`,
            )
            .then((value: unknown) => {
              const parsed = OriginStorageSchema.safeParse(value);
              // The page's own answer, so its origin is checked against the frame's.
              return parsed.success && parsed.data.origin === frame.origin
                ? parsed.data
                : null;
            })
            .catch(() => null),
          ANSWER_WAIT_MS,
          null,
        ),
      ),
    );
    return sessionStorageToKeep(read.filter((each) => each !== null));
  } catch (error) {
    log.warn(`Could not read a page's sessionStorage: ${String(error)}`);
    return null;
  }
}

/**
 * Empties the `sessionStorage` of each of a live guest's frames whose origin
 * `isForgotten` names, so the next read of the page keeps none of it.
 */
export async function clearSessionStorage(
  guest: WebContents,
  isForgotten: (origin: string) => boolean,
): Promise<void> {
  try {
    const main = guest.mainFrame;
    await Promise.all(
      [main, ...main.framesInSubtree].flatMap((frame) =>
        isWebOrigin(frame.origin) && isForgotten(frame.origin)
          ? [
              withinMs(
                frame
                  .executeJavaScript(
                    "try { window.sessionStorage.clear(); } catch {}",
                  )
                  .catch(() => undefined),
                ANSWER_WAIT_MS,
                undefined,
              ),
            ]
          : [],
      ),
    );
  } catch (error) {
    log.warn(`Could not clear a page's sessionStorage: ${String(error)}`);
  }
}

/** Run in each new document: puts back its origin's items, into a `sessionStorage` that has nothing yet. */
const PUT_BACK_IN_PAGE = `function (storage) {
  try {
    const kept = storage.find(({ origin }) => origin === location.origin);
    if (!kept || window.sessionStorage.length > 0) {
      return;
    }
    for (const [key, value] of kept.items) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // A document that may not have storage (a sandboxed frame) goes without.
  }
}`;

/** The script that puts `storage` back in each new document it belongs to. */
export function putBackScript(storage: TabSessionStorage): string {
  return `(${PUT_BACK_IN_PAGE})(${JSON.stringify(storage)})`;
}

type SendCommand = (method: string, params?: object) => Promise<unknown>;

/**
 * Brings a new guest up on its history (`restore`) with `storage` put back
 * before any script of the pages that load. The script goes in through the
 * guest's debugger, attached, before the history is given, and comes out once
 * the page has loaded. A debugger that does not answer in time leaves the
 * page to come back without it.
 */
export async function restoreWithSessionStorage({
  restore,
  send,
  storage,
}: {
  restore: () => Promise<unknown>;
  send: SendCommand;
  storage: TabSessionStorage;
}): Promise<void> {
  const remove = (added: unknown) => {
    const identifier =
      typeof added === "object" && added !== null && "identifier" in added
        ? added.identifier
        : undefined;
    if (typeof identifier === "string") {
      send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(
        () => undefined,
      );
    }
  };
  const late = Symbol("late");
  let added: unknown = late;
  try {
    // A script given to the page's debugger runs only while it has the Page domain on.
    const ready = await withinMs(
      send("Page.enable").then(() => true),
      ANSWER_WAIT_MS,
      false,
    );
    if (ready) {
      const adding = send("Page.addScriptToEvaluateOnNewDocument", {
        source: putBackScript(storage),
      });
      added = await withinMs(adding, ANSWER_WAIT_MS, late);
      if (added === late) {
        // Taken out as soon as it goes in, so it never runs on a later page.
        adding.then(remove, () => undefined);
      }
    }
  } catch (error) {
    log.warn(`Could not put back a page's sessionStorage: ${String(error)}`);
  }
  try {
    await restore();
  } finally {
    if (added !== late) {
      remove(added);
    }
  }
}

/** A file's text for the tabs given, the ones that fit {@link SAVED_SESSION_STORAGE_MOST} in the order given. */
export function savedSessionStorageText(
  tabs: Iterable<[BrowserTargetId, TabSessionStorage]>,
): string {
  let budget = SAVED_SESSION_STORAGE_MOST;
  const saved: z.input<typeof SavedTabSchema>[] = [];
  for (const [targetId, origins] of tabs) {
    const size = origins.reduce((sum, each) => sum + sizeOf(each), 0);
    if (size <= budget) {
      budget -= size;
      saved.push({ origins, targetId });
    }
  }
  return JSON.stringify({ [TABS_KEY]: saved });
}

/** The tabs in a saved file's text, each one that does not read left out. */
export function readSavedSessionStorage(
  text: string,
): [BrowserTargetId, TabSessionStorage][] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const list =
    typeof value === "object" && value !== null && TABS_KEY in value
      ? value[TABS_KEY]
      : undefined;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.flatMap((item: unknown) => {
    const parsed = SavedTabSchema.safeParse(item);
    const kept = parsed.success && sessionStorageToKeep(parsed.data.origins);
    return parsed.success && kept
      ? [[parsed.data.targetId, kept] satisfies [unknown, unknown]]
      : [];
  });
}

/** How long after a read the file is written, so the reads of every tab are one write. */
const WRITE_DELAY_MS = 1000;

/**
 * The tabs' `sessionStorage` by target: what each live page had when last
 * read, and what a tab whose guest has gone comes back with. Those of the last
 * launch join it (`readSaved`) as the first tab comes back. The file is
 * written only when what it would hold changed, and removed when it would
 * hold nothing; with no keyring to encrypt it, it is left as it is.
 */
export function createKeptSessionStorage(fileOf: () => string) {
  const kept = new Map<BrowserTargetId, TabSessionStorage>();
  // What the file holds, null until this launch has written it.
  let written: null | string | undefined = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isRead = false;
  const textFor = (targetIds: Iterable<BrowserTargetId>) => {
    const tabs: [BrowserTargetId, TabSessionStorage][] = [];
    for (const targetId of targetIds) {
      const storage = kept.get(targetId);
      if (storage) {
        tabs.push([targetId, storage]);
      }
    }
    return tabs.length === 0 ? undefined : savedSessionStorageText(tabs);
  };
  // Nothing to write where what it would hold is on disk already, or there is no keyring.
  const contentsFor = (text: string | undefined) => {
    if (text === written || !canSaveKeys()) {
      return null;
    }
    written = text;
    return text === undefined ? undefined : (encodeKeyFile(text) ?? null);
  };
  return {
    clear: () => {
      kept.clear();
    },
    forget: (targetId: BrowserTargetId) => {
      kept.delete(targetId);
    },
    /** Drops the origins `isForgotten` names from every tab, and a tab left with none. */
    forgetOrigins: (isForgotten: (origin: string) => boolean) => {
      for (const [targetId, storage] of kept) {
        const left = storage.filter(({ origin }) => !isForgotten(origin));
        if (left.length === 0) {
          kept.delete(targetId);
        } else {
          kept.set(targetId, left);
        }
      }
    },
    get: (targetId: BrowserTargetId) => kept.get(targetId) ?? null,
    keep: (targetId: BrowserTargetId, storage: TabSessionStorage | null) => {
      if (storage) {
        kept.set(targetId, storage);
      } else {
        kept.delete(targetId);
      }
    },
    /** Keeps only the targets given. */
    keepOnly: (targetIds: Iterable<BrowserTargetId>) => {
      const keep = new Set(targetIds);
      for (const targetId of kept.keys()) {
        if (!keep.has(targetId)) {
          kept.delete(targetId);
        }
      }
    },
    /** Reads the last launch's, once, each under a target nothing is kept for yet. */
    readSaved: () => {
      if (isRead) {
        return;
      }
      isRead = true;
      let text: string;
      try {
        // oxlint-disable-next-line studio/no-sync-content-read -- the machine folder is local disk, and the first tab to come back waits on it
        text = fs.readFileSync(fileOf(), "utf8");
      } catch {
        return;
      }
      try {
        for (const [targetId, storage] of readSavedSessionStorage(
          decodeKeyFile(text),
        )) {
          if (!kept.has(targetId)) {
            kept.set(targetId, storage);
          }
        }
      } catch (error) {
        log.warn(`Could not read the tabs' sessionStorage: ${String(error)}`);
      }
    },
    /** Writes the storage of the targets given, a beat from now, once for every call before then. */
    writeLater: (targetIds: () => Iterable<BrowserTargetId>) => {
      timer ??= setTimeout(() => {
        timer = undefined;
        const contents = contentsFor(textFor(targetIds()));
        if (contents === null) {
          return;
        }
        const file = fileOf();
        const temporary = `${file}.${String(process.pid)}.${String(Date.now())}.tmp`;
        void (async () => {
          if (contents === undefined) {
            await fs.promises.rm(file, { force: true });
            return;
          }
          await fs.promises.mkdir(path.dirname(file), { recursive: true });
          await fs.promises.writeFile(temporary, contents, { mode: 0o600 });
          await fs.promises.rename(temporary, file);
        })().catch((error: unknown) => {
          log.warn(
            `Could not write the tabs' sessionStorage: ${String(error)}`,
          );
        });
      }, WRITE_DELAY_MS);
    },
    /** Writes the storage of the targets given at once, for a quit. */
    writeNow: (targetIds: Iterable<BrowserTargetId>) => {
      clearTimeout(timer);
      timer = undefined;
      const contents = contentsFor(textFor(targetIds));
      if (contents === null) {
        return;
      }
      try {
        const file = fileOf();
        if (contents === undefined) {
          fs.rmSync(file, { force: true });
          return;
        }
        const temporary = `${file}.${String(process.pid)}.tmp`;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // oxlint-disable-next-line studio/no-sync-write -- the quit's last write, which has to land before the process exits
        fs.writeFileSync(temporary, contents, { mode: 0o600 });
        fs.renameSync(temporary, file);
      } catch (error) {
        log.warn(`Could not write the tabs' sessionStorage: ${String(error)}`);
      }
    },
  };
}
