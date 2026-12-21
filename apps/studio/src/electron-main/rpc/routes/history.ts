import { recordPersonAction } from "@/electron-main/lib/actions";
import { siteNameOfTitles } from "@/electron-main/lib/site-app-name";
import {
  noteAppHome,
  noteHttpsByDefault as noteHttpsMark,
  noteTyped,
} from "@/electron-main/browser-view/history-intents";
import {
  getHistoryStore,
  recordFileOpen,
  touchesPage,
} from "@/electron-main/browser-view/history-store";
import {
  noteFieldPick,
  noteSearchPick,
  readFieldPicks,
  readSearchPicks,
} from "@/electron-main/stores/workspace/state";
import {
  countClosedSince,
  forgetClosedSince,
} from "@/electron-main/windows/app-window";
import { isPrivateWindowContents } from "@/electron-main/browser-view/private-browsing";
import { pickLogSchema } from "@/shared/remembered-picks";
import {
  distinct,
  getAppCatalog,
  liveRead,
  where,
} from "@instrument-org/workspace/electron";
import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { base } from "../base";

const SinceSchema = z.object({
  /** Epoch ms; absent means all time. */
  since: z.number().optional(),
});

/**
 * Removes every visit at or after `since`, the person's and an agent's, and
 * every page left with no visits. `removed` counts the visits. With
 * `closedTabs`, what closed in that time can no longer come back either, in
 * any window.
 */
const clear = base
  .input(SinceSchema.extend({ closedTabs: z.boolean().optional() }))
  .output(z.object({ removed: z.number() }))
  .handler(({ input }) => {
    if (input.closedTabs) {
      forgetClosedSince(input.since);
    }
    const cleared = getHistoryStore().clear(input.since);
    recordPersonAction({
      did: "cleared",
      kind: "change",
      name: "Browsing history",
      thing: "browsing data",
    });
    return cleared;
  });

/**
 * What clearing from `since` would take, as the person sees it: how many
 * pages they visited visibly in that time, and those pages' hosts,
 * most-visited first, and how many things closed in that time can come back.
 */
const summary = base
  .input(SinceSchema)
  .output(
    z.object({
      closedCount: z.number(),
      count: z.number(),
      hosts: z.array(z.string()),
    }),
  )
  .handler(({ input }) => ({
    ...getHistoryStore().summary(input.since),
    closedCount: countClosedSince(input.since),
  }));

const PageSchema = z.object({
  /** When the person last visited it, epoch ms. */
  at: z.number(),
  favicon: z.string().optional(),
  title: z.string(),
  typedCount: z.number(),
  url: z.string(),
  visitCount: z.number(),
});

/** Enough pages for the lists drawn from history to filter down to what they show. */
const LIMIT_MAX = 500;

/** How many to answer: as many as the caller shows, or enough to filter down from. */
const LimitSchema = z.object({
  limit: z.number().int().positive().max(LIMIT_MAX).default(LIMIT_MAX),
});

/**
 * Tells history the person is opening a page by its address, typed in the
 * address field or picked from a bookmark, which a guest's events cannot
 * say. Said before the load starts. Nothing from a private window, whose
 * visits are not recorded.
 */
const noteTypedPage = base
  .input(z.object({ url: z.string() }))
  .handler(({ context, input }) => {
    if (!isPrivateWindowContents(context.webContentsId)) {
      noteTyped(input.url);
    }
  });

/**
 * Tells history the person is opening a service's own site from its app in
 * Instrument, which the Apps page's suggestions don't count as using it.
 * Said before the load starts. Nothing from a private window.
 */
const noteAppHomePage = base
  .input(z.object({ url: z.string() }))
  .handler(({ context, input }) => {
    if (!isPrivateWindowContents(context.webContentsId)) {
      noteAppHome(input.url);
    }
  });

/**
 * The person is opening an address they typed without a scheme, which the
 * field gave `https`: a load of it that fails is tried over `http`. Said
 * before the load starts.
 */
const noteHttpsByDefault = base
  .input(z.object({ url: z.string() }))
  .handler(({ input }) => {
    noteHttpsMark(input.url);
  });

/**
 * The person opened a file in one of the app's tabs. Every way in lands on
 * the file screen, which says so once each time they stay on a file in a tab
 * they are looking at. Not recorded from a private window.
 */
const noteFileOpened = base
  .input(z.object({ path: z.string() }))
  .handler(({ context, input }) => {
    if (!isPrivateWindowContents(context.webContentsId)) {
      recordFileOpen(input.path, "tab");
    }
  });

/**
 * The person's visible pages whose title or address has every one of the
 * words in it, newest first, for the command menu to find pages older
 * than the recent ones it reads.
 */
const find = base
  .input(
    LimitSchema.extend({
      words: z.array(z.string().min(1)).min(1).max(8),
    }),
  )
  .output(z.array(PageSchema))
  .handler(({ context, input }) =>
    // A private window shows none of the history.
    isPrivateWindowContents(context.webContentsId)
      ? []
      : getHistoryStore().matching(input.words, input.limit),
  );

/** Takes a page off the person's history, for "Remove from Recent Pages". */
const remove = base
  .input(z.object({ url: z.string() }))
  .handler(({ input }) => {
    getHistoryStore().remove(input.url);
  });

/**
 * Takes a page's site off the browser start's Frequently visited, or puts it
 * back, for "Remove from Frequently visited" and its Undo. History keeps the
 * visits.
 */
const setFrequentHidden = base
  .input(z.object({ isHidden: z.boolean(), url: z.string() }))
  .handler(({ input }) => {
    getHistoryStore().setFrequentHidden(input.url, input.isHidden, Date.now());
  });

/**
 * What the person picked for what they typed in the command menu and a new
 * tab's box, oldest first, for a search to put first again.
 */
const searchPicks = base.output(pickLogSchema).handler(() => readSearchPicks());

/** The person ran a search's row after typing words: `picked` is the row's id. Not kept from a private window. */
const noteSearchPicked = base
  .input(z.object({ picked: z.string(), typed: z.string() }))
  .handler(({ context, input }) => {
    if (!isPrivateWindowContents(context.webContentsId)) {
      noteSearchPick(input);
    }
  });

/**
 * What the person picked for what they typed in the address field, oldest
 * first, for the field to list under its first row again.
 */
const fieldPicks = base.output(pickLogSchema).handler(() => readFieldPicks());

/** The person ran a row of the address field after typing words: `picked` is the row's id. Not kept from a private window. */
const noteFieldPicked = base
  .input(z.object({ picked: z.string(), typed: z.string() }))
  .handler(({ context, input }) => {
    if (!isPrivateWindowContents(context.webContentsId)) {
      noteFieldPick(input);
    }
  });

const OpenedFileSchema = z.object({
  /** When the person last opened it, epoch ms. */
  at: z.number(),
  openCount: z.number(),
  path: z.string(),
});

const live = {
  /** Selections for the browser start, excluding destinations already bookmarked and, from the frequent sites, the person's apps' sites. */
  startPages: base
    .input(
      z.object({
        appSites: z.array(z.string()).default([]),
        excludedUrls: z.array(z.string()),
      }),
    )
    .output(
      eventIterator(
        z.object({
          frequent: z.array(PageSchema.extend({ name: z.string() })),
          recent: z.array(PageSchema),
        }),
      ),
    )
    .handler(async function* ({ context, input, signal }) {
      const store = getHistoryStore();
      // A private window's start shows no history, as an Incognito new tab
      // shows none.
      const isPrivate = isPrivateWindowContents(context.webContentsId);
      yield* distinct(
        liveRead({
          changes: [store.changes.subscribe("pages", { signal })],
          read: () => {
            const pages = store.startPages(
              input.excludedUrls,
              Date.now(),
              input.appSites,
              {
                nameSite: siteNameOfTitles,
                services: getAppCatalog().flatMap(({ home, name }) =>
                  home === undefined ? [] : [{ home, name }],
                ),
              },
            );
            return isPrivate ? { frequent: [], recent: [] } : pages;
          },
        }),
      );
    }),
  /** The files the person opened, most recently opened first. */
  files: base
    .input(LimitSchema)
    .output(eventIterator(z.array(OpenedFileSchema)))
    .handler(async function* ({ input, signal }) {
      const store = getHistoryStore();
      yield* distinct(
        liveRead({
          changes: [store.changes.subscribe("files", { signal })],
          read: () => store.openedFiles(input.limit),
        }),
      );
    }),
  /**
   * The pages the address field completes to: Chromium's significant ones,
   * typed at least once, visited four times, or visited in the last three
   * days, counting the last 90 days of visits. Most typed first, then most
   * visited, then newest.
   */
  completions: base
    .input(LimitSchema)
    .output(eventIterator(z.array(PageSchema)))
    .handler(async function* ({ input, signal }) {
      const store = getHistoryStore();
      // An agent's visit is a change that no completion shows.
      yield* distinct(
        liveRead({
          changes: [store.changes.subscribe("pages", { signal })],
          read: () => store.significant(input.limit, Date.now()),
        }),
      );
    }),
  /**
   * The title a page set when last opened in the app's browser, for a link
   * written as its address; null when no tab has opened it.
   */
  title: base
    .input(z.object({ url: z.string() }))
    .output(eventIterator(z.string().nullable()))
    .handler(async function* ({ input, signal }) {
      const store = getHistoryStore();
      // Read again only for a write to this page; a visit to it can still
      // leave its title as it was.
      yield* distinct(
        liveRead({
          changes: [
            where(store.changes.subscribe("pages", { signal }), (change) =>
              touchesPage(change, input.url),
            ),
          ],
          read: () => store.titleOf(input.url) ?? null,
        }),
      );
    }),
  /** The person's visible pages, newest first. */
  recent: base
    .input(LimitSchema)
    .output(eventIterator(z.array(PageSchema)))
    .handler(async function* ({ input, signal }) {
      const store = getHistoryStore();
      // An agent's visit is a change that no recent page shows.
      yield* distinct(
        liveRead({
          changes: [store.changes.subscribe("pages", { signal })],
          read: () => store.recent(input.limit),
        }),
      );
    }),
};

export const history = {
  clear,
  fieldPicks,
  find,
  live,
  noteFieldPicked,
  noteAppHomePage,
  noteFileOpened,
  noteHttpsByDefault,
  noteSearchPicked,
  noteTypedPage,
  remove,
  searchPicks,
  setFrequentHidden,
  summary,
};
