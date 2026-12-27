import {
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import {
  copyUnreadable,
  removeUnreadableCopies,
} from "../lib/unreadable-copies";
import { log } from "./log";

/**
 * The most pages of a tab's history kept across launches, those nearest the
 * page it stands on. Chromium keeps 50 in a live tab and saves 6 on either
 * side of the current page for session restore; a tab here keeps more, so
 * Back after a relaunch reaches about as far as it did before.
 */
export const SAVED_PAGES_MOST = 50;

/** The most of Chromium's state of one page (scroll, form fields) kept, base64; a page with more comes back without it. */
export const PAGE_STATE_MOST = 64 * 1024;

/** The most page state kept for one tab, the pages farthest from the current one losing theirs first. */
export const TAB_PAGE_STATE_MOST = 512 * 1024;

/** The longest title kept of a page. */
const TITLE_MOST = 500;

/** What the file is called in the workspace's browser folder. */
export const SAVED_HISTORIES_FILE = "tab-histories.json";

/** The key the histories are kept under, bumped when what they mean changes. */
const HISTORIES_KEY = "tabs.v1";

const SavedPageSchema = z.object({
  pageState: z.string().optional(),
  title: z.string(),
  url: z.string().min(1),
});

const SavedHistorySchema = z
  .object({
    entries: z.array(SavedPageSchema).min(1),
    index: z.number().int().nonnegative(),
    targetId: BrowserTargetIdSchema,
  })
  .refine(({ entries, index }) => index < entries.length);

type SavedPage = z.output<typeof SavedPageSchema>;

/** A tab's history as the guest that comes back for it is given it, standing on the page at `url`. */
export interface SavedHistory {
  entries: SavedPage[];
  index: number;
  url: string;
}

/** Whether a page can be brought back on another launch: a web page or a file. */
export function isSavable(url: string) {
  const protocol = URL.parse(url)?.protocol;
  return protocol === "https:" || protocol === "http:" || protocol === "file:";
}

/**
 * A guest's history as it is kept across launches: the pages that can come
 * back, at most {@link SAVED_PAGES_MOST} of them nearest the current one, and
 * page state within its limits. None where the page it stands on cannot come
 * back, which its tab then opens afresh at its address.
 */
export function historyToSave(
  entries: readonly {
    pageState?: string | undefined;
    title: string;
    url: string;
  }[],
  index: number,
): SavedHistory | null {
  const current = entries[index];
  if (!current || !isSavable(current.url)) {
    return null;
  }
  const kept = entries.flatMap((entry, at) =>
    isSavable(entry.url) ? [{ at, entry }] : [],
  );
  const keptIndex = kept.findIndex(({ at }) => at === index);
  const start = Math.max(
    0,
    Math.min(
      keptIndex - Math.floor(SAVED_PAGES_MOST / 2),
      kept.length - SAVED_PAGES_MOST,
    ),
  );
  const pages = kept
    .slice(start, start + SAVED_PAGES_MOST)
    .map(({ entry }): SavedPage => {
      const page: SavedPage = {
        title: entry.title.slice(0, TITLE_MOST),
        url: entry.url,
      };
      if (entry.pageState && entry.pageState.length <= PAGE_STATE_MOST) {
        page.pageState = entry.pageState;
      }
      return page;
    });
  const at = keptIndex - start;
  // Nearest first, so the pages farthest away lose their state first.
  const byDistance = pages
    .map((page, i) => ({ distance: Math.abs(i - at), page }))
    .toSorted((a, b) => a.distance - b.distance);
  let budget = TAB_PAGE_STATE_MOST;
  for (const { page } of byDistance) {
    const size = page.pageState?.length ?? 0;
    if (size > budget) {
      delete page.pageState;
    } else {
      budget -= size;
    }
  }
  return { entries: pages, index: at, url: current.url };
}

/** The histories in a saved file's text, oldest first, each one that does not read left out; undefined for a text that is not a file of them. */
export function readSavedHistories(
  text: string,
): [BrowserTargetId, SavedHistory][] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const list =
    typeof value === "object" && value !== null && HISTORIES_KEY in value
      ? value[HISTORIES_KEY]
      : undefined;
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list.flatMap((item: unknown) => {
    const parsed = SavedHistorySchema.safeParse(item);
    if (!parsed.success) {
      return [];
    }
    const { entries, index, targetId } = parsed.data;
    const url = entries[index]?.url;
    return url === undefined
      ? []
      : [
          [targetId, { entries, index, url }] satisfies [
            BrowserTargetId,
            SavedHistory,
          ],
        ];
  });
}

/** A file's text for the histories given, oldest first. */
export function savedHistoriesText(
  histories: Iterable<[BrowserTargetId, SavedHistory]>,
): string {
  return `${JSON.stringify({
    [HISTORIES_KEY]: Array.from(
      histories,
      ([targetId, { entries, index }]) => ({
        entries,
        index,
        targetId,
      }),
    ),
  })}\n`;
}

/** How long after a page settles the histories are written, so a burst of navigation is one write. */
const WRITE_DELAY_MS = 1000;

/**
 * The tabs' histories kept on this computer across launches, in the
 * workspace's browser folder. Read once, as the first tab comes back; written
 * a beat after a page settles, off the main thread and replaced by rename, so
 * a crash or a power loss mid-write leaves the last whole file. `writeNow`
 * writes at once, for a quit. A file there that the read could not open
 * (another program holding it, a folder that refuses) is never written over,
 * since what this launch would write lacks every history in it. A damaged one
 * is copied aside (`copyUnreadable`) before the first write over it, but where
 * the person keeps no history, which takes the copies made before too.
 */
export function createSavedHistories({
  fileOf,
  keepsHistory,
}: {
  fileOf: () => string;
  keepsHistory: () => boolean;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isUnread = false;
  let isDamaged = false;
  let writes = 0;
  let temporaries = 0;
  const temporaryOf = (file: string) => {
    temporaries += 1;
    return `${file}.${process.pid.toString()}.${temporaries.toString()}.tmp`;
  };
  /** Sees to the copies of `file`, before a write replaces it. */
  const copyDamaged = (file: string) => {
    if (!keepsHistory()) {
      removeUnreadableCopies(file);
    } else if (isDamaged) {
      log.warn(
        `Kept the tabs' histories that would not read as ${String(copyUnreadable(file))}`,
      );
    }
    isDamaged = false;
  };
  return {
    read: (): [BrowserTargetId, SavedHistory][] => {
      try {
        // oxlint-disable-next-line studio/no-sync-content-read -- the machine folder is local disk, and the first tab to come back waits on it
        const text = fs.readFileSync(fileOf(), "utf8");
        isUnread = false;
        const saved = readSavedHistories(text);
        isDamaged = saved === undefined;
        return saved ?? [];
      } catch (error) {
        isUnread = !(
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        );
        if (isUnread) {
          log.warn(`Could not read the tabs' histories: ${String(error)}`);
        }
        return [];
      }
    },
    /** Writes what `histories` answers a beat from now, once for every call before then. */
    writeLater: (
      histories: () => Iterable<[BrowserTargetId, SavedHistory]>,
    ) => {
      if (isUnread) {
        return;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        writes += 1;
        const write = writes;
        void (async () => {
          const file = fileOf();
          copyDamaged(file);
          const temporary = temporaryOf(file);
          await fs.promises.mkdir(path.dirname(file), { recursive: true });
          await fs.promises.writeFile(
            temporary,
            savedHistoriesText(histories()),
            { flush: true },
          );
          if (write === writes) {
            fs.renameSync(temporary, file);
          } else {
            await fs.promises.rm(temporary, { force: true });
          }
        })().catch((error: unknown) => {
          log.warn(`Could not write the tabs' histories: ${String(error)}`);
        });
      }, WRITE_DELAY_MS);
    },
    writeNow: (histories: Iterable<[BrowserTargetId, SavedHistory]>) => {
      clearTimeout(timer);
      timer = undefined;
      writes += 1;
      if (isUnread) {
        return;
      }
      try {
        const file = fileOf();
        copyDamaged(file);
        const temporary = temporaryOf(file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // oxlint-disable-next-line studio/no-sync-write -- the quit's last write, which has to land before the process exits
        fs.writeFileSync(temporary, savedHistoriesText(histories), {
          flush: true,
        });
        fs.renameSync(temporary, file);
      } catch (error) {
        log.warn(`Could not write the tabs' histories: ${String(error)}`);
      }
    },
  };
}
