import { z } from "zod";

import { defineTool, type MacAppDefinition } from "./tool";

const DEFAULT_LIMIT = 50;

const Limit = z
  .int()
  .positive()
  .optional()
  .meta({ description: `At most this many, ${DEFAULT_LIMIT} by default.` });

export const SAFARI_APP: MacAppDefinition = {
  about:
    "Safari's bookmarks, Reading List and history on this Mac: finds pages the person saved or visited. It only reads them. It can't open, close or control Safari, add or change a bookmark, or see the tabs open now, and private windows leave no history.",
  bundleId: "com.apple.Safari",
  name: "Safari bookmarks and history",
  server: "apple-safari",
  through: "script",
  tools: [
    defineTool({
      description:
        "Pages the person visited in Safari, last visited first: each its title, address, when it was last visited and how many times, within the dates asked for. Codes that signing in left in an address are taken out of it. history is the dates of the oldest and newest visits Safari still has: it isn't everything they ever visited, so say how far back it goes when nothing is found or they ask about something older. It covers Safari's main profile, with other devices' pages where iCloud syncs Safari.",
      input: {
        from: z.string().min(1).optional().meta({
          description:
            "Only from this date on, as 2026-10-06 or 2026-10-06T14:30.",
        }),
        limit: Limit,
        site: z.string().min(1).optional().meta({
          description:
            "Only this site's pages, as example.com, its subdomains included.",
        }),
        to: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "The last day, included." }),
        words: z.string().min(1).optional().meta({
          description:
            "Only pages whose title and address together have every one of these words. It doesn't look in what the page said, so try few words, and others when none match.",
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "pages" },
      name: "search_history",
      output: {
        history: z.object({
          newest: z.string().nullable(),
          oldest: z.string().nullable(),
        }),
        pages: z.array(
          z.object({
            last_visit: z.string(),
            title: z.string().nullable(),
            url: z.string(),
            visits: z.number(),
          }),
        ),
      },
      reachesApp: false,
      readOnly: true,
      run: ({ limit: _, ...search }, { backend }) => {
        const { coverage, notes, pages } = backend.safari.searchHistory(
          backend.safariFolder,
          search,
        );
        return Promise.resolve({
          ...(notes.length > 0 && { missed: notes.join(" ") }),
          structured: { history: coverage, pages },
          total: pages.length,
        });
      },
    }),
    defineTool({
      description:
        "Safari's bookmarks and Reading List, in Safari's order, or only those that match: each its title, address, when it was added (null on an older one, which Safari has no date for) and the folder it is in: Favorites, Reading List, or the person's own, as Favorites / Recipes, and null for one in no folder. A Reading List item also says whether it was opened from there (read).",
      input: {
        folder: z.string().min(1).optional().meta({
          description: "Only what is in a folder with this in its name.",
        }),
        in: z.enum(["bookmarks", "reading_list"]).optional().meta({
          description: "Only one of the two. Both without it.",
        }),
        limit: Limit,
        words: z.string().min(1).optional().meta({
          description:
            "Only those whose title, address and the start of the page's text together have every one of these words.",
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "bookmarks" },
      name: "find_bookmarks",
      output: {
        bookmarks: z.array(
          z.object({
            added: z.string().nullable(),
            folder: z.string().nullable(),
            read: z.boolean().optional(),
            title: z.string(),
            url: z.string(),
          }),
        ),
      },
      reachesApp: false,
      readOnly: true,
      run: async ({ limit: _, ...search }, { backend }) => {
        const bookmarks = await backend.safari.findBookmarks(
          backend.safariFolder,
          search,
        );
        return { structured: { bookmarks }, total: bookmarks.length };
      },
    }),
  ],
};
