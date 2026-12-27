import { z } from "zod";

import { type Refused } from "./refused";

/** A bookmark or a folder as it stood on one side of a change. */
const BookmarkSideSchema = z.object({
  /** The folder it was in, by id. */
  folder: z.string().optional(),
  kind: z.enum(["bookmark", "folder"]),
  /** Where it sorted among the others in its place. */
  order: z.number(),
  /** Where it was, as the app names it: `All Bookmarks`, `Bookmarks bar/Work`. */
  place: z.string(),
  /** The root it was in: the bar, or All Bookmarks. */
  root: z.enum(["all", "bar"]),
  title: z.string(),
  /** A bookmark's address. */
  url: z.string().optional(),
});

export type BookmarkSide = z.output<typeof BookmarkSideSchema>;

/** A bookmark or folder a turn added, changed or removed, as it stood on either side: null where it was not kept. */
export const BookmarkChangeSchema = z.object({
  after: BookmarkSideSchema.nullable(),
  before: BookmarkSideSchema.nullable(),
  id: z.string(),
});

export type BookmarkChange = z.output<typeof BookmarkChangeSchema>;

/**
 * A bookmark or a bookmark folder as the app names it to the agent: the
 * root it is in (the bar, or All Bookmarks), the folder it is in, its id,
 * its name, and a bookmark's address.
 */
export const ListedBookmarkSchema = z.object({
  /** The folder it is in by name, with the folders that one is in: `Work/Clients`. */
  folder: z.string().optional(),
  id: z.string(),
  kind: z.enum(["bookmark", "folder"]),
  root: z.enum(["bar", "all"]),
  title: z.string(),
  url: z.string().optional(),
});

export type ListedBookmark = z.output<typeof ListedBookmarkSchema>;

/** What an agent asks of the bookmarks and folders, as the Bookmarks page changes them. Each is named by its id. */
export type BookmarkAsk =
  /** Keeps an address the way a menu's Add to Bookmarks does: first in All Bookmarks, or left where it is when it is kept already. */
  | { title: string; type: "add"; url: string }
  /** Into a place (the bar, All Bookmarks or a folder by its id), last or beside one already there, whose place it is where none is named. */
  | {
      after?: string;
      before?: string;
      ids: string[];
      to?: string;
      type: "move";
    }
  | { id: string; title: string; type: "rename" }
  | { id: string; type: "setUrl"; url: string }
  /** In a root, or in the folder named by its id. */
  | { folder?: string; root: "all" | "bar"; title: string; type: "newFolder" }
  /** A folder goes with everything in it. */
  | { ids: string[]; type: "remove" };

/** The bookmarks the app keeps, as an agent reads and changes them, with or without a window open. */
export interface AgentBookmarks {
  /**
   * Makes a change and answers once it is on disk, with each bookmark and
   * folder it added, changed or removed, and for an add the bookmark, and
   * whether it was kept already. Finished even where whoever asked is gone.
   */
  change(ask: BookmarkAsk): Promise<
    | Refused
    | {
        bookmark?: ListedBookmark & { isNew: boolean };
        changes: BookmarkChange[];
      }
  >;
  /** Every folder and bookmark, the bar's then All Bookmarks', each folder before what is filed in it. */
  list(): Promise<Refused | { bookmarks: ListedBookmark[] }>;
}
