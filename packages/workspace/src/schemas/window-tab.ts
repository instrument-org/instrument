import { z } from "zod";

import { BookmarkChangeSchema } from "./bookmark-change";
import { ChatIdSchema } from "./chat-id";
import { LayoutReadSchema, ListedGroupSchema } from "./group-layout";
import { WindowLookSchema } from "./window-look";

/**
 * What a tab is asked to show: a page by its address, a file or folder of
 * the user's by its path, or a chat, a built-in page, an app or a task by its
 * `instrument://` address.
 */
const WindowTabTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), url: z.string().optional() }),
  z.object({ address: z.string(), kind: z.literal("app") }),
  z.object({
    kind: z.literal("path"),
    /** The path as the agent wrote it; a folder's ends with a slash. */
    path: z.string(),
  }),
]);

export type WindowTabTarget = z.output<typeof WindowTabTargetSchema>;

/**
 * Acts even on the tab the user is working in, which is otherwise left as it
 * is (`workedIn`): up on the side with the keyboard of a group on screen, and
 * not an agent's own tab of this chat the user never used.
 */
const AnywaySchema = z.boolean().optional();

/**
 * An agent's ask of the window's tabs. Opening makes a tab, on screen or
 * behind; the rest act on a tab already open, by its id.
 */
const WindowTabActionSchema = z.discriminatedUnion("kind", [
  z.object({
    /** Opens what is shown behind the tab up on the side the user is working on, where it otherwise does not open. */
    behind: z.boolean().optional(),
    /** Opens what is shown up over the tab up on the side the user is working on, where it otherwise does not open. */
    front: z.boolean().optional(),
    /** A tab group to open it in, by its id, in place of beside the chat; the window stays on the group it shows. */
    group: z.string().optional(),
    kind: z.literal("open"),
    show: z.boolean(),
    target: WindowTabTargetSchema,
  }),
  /**
   * A file a chat's reply handed over, opened beside the chat as the turn
   * ends: in a tab of the agent's own, or the chat's group's tab already
   * showing it brought up. By its path as the reply wrote it. None opens
   * or comes up over a tab the user opened.
   */
  z.object({ kind: z.literal("handOver"), path: z.string() }),
  z.object({
    anyway: AnywaySchema,
    kind: z.literal("replace"),
    tabId: z.string(),
    target: WindowTabTargetSchema,
  }),
  z.object({
    anyway: AnywaySchema,
    kind: z.literal("close"),
    tabId: z.string(),
  }),
  /**
   * Brings a tab up on its side of its group. One that would come up over
   * the tab the user is working in stays where it is, unless `front`.
   */
  z.object({
    front: z.boolean().optional(),
    kind: z.literal("show"),
    tabId: z.string(),
  }),
  /**
   * Moves a tab behind its chat, on the chat's own side of a group of one
   * side, across to a side made for it and up there, as an agent first
   * clicks or types in it; any other tab stays where it is.
   */
  z.object({ kind: z.literal("bringAcross"), tabId: z.string() }),
  /**
   * Brings up the tab the chat's own agent just clicked or typed in, on its
   * side of its group, only over another page that agent opened to work in
   * that the user has not used, nor picked since `since`, when its turn
   * began. Any other tab up there stays, and so does the group on screen.
   */
  z.object({
    kind: z.literal("follow"),
    since: z.number(),
    tabId: z.string(),
  }),
  /**
   * Steps a tab back or forward as its Back and Forward buttons do: through
   * its page's own history first, then its screen's, then between the pages
   * and screens it showed. Never past a tab's start into the tab a link
   * opened it from, which closing it returns to.
   */
  z.object({
    anyway: AnywaySchema,
    direction: z.enum(["back", "forward"]),
    kind: z.literal("step"),
    tabId: z.string(),
  }),
  /** Closes a tab group whole, as the sidebar's X does: onto the closed list, with an Undo, unless it is unpinned and every tab is an agent's own the person never used. */
  z.object({
    anyway: AnywaySchema,
    group: z.string(),
    kind: z.literal("closeGroup"),
  }),
  /** Makes a new tab group of tabs, moved there as Move to New Tab Group moves one; the window stays on the group it shows. */
  z.object({
    anyway: AnywaySchema,
    kind: z.literal("groupTabs"),
    tabIds: z.array(z.string()),
  }),
  /**
   * Moves tabs: into a tab group, as dropping each on its row does; onto a
   * side of one, as Move to Other Side does; or to just before or after a
   * tab, as dragging along a strip does, in the order given.
   */
  z.object({
    anyway: AnywaySchema,
    /** The group they go into; without one, each stays in its own, or goes into the anchor's. */
    group: z.string().optional(),
    kind: z.literal("moveTabs"),
    place: z
      .object({ anchor: z.string(), where: z.enum(["after", "before"]) })
      .optional(),
    side: z.enum(["left", "right"]).optional(),
    tabIds: z.array(z.string()),
  }),
  /** Makes a split tab group's two sides one, as Join Sides does. */
  z.object({ group: z.string(), kind: z.literal("joinSides") }),
  /**
   * Puts a tab group, or tabs in one made of them, in a window of its own,
   * as Open in New Window and Move to New Window do.
   */
  z.object({
    group: z.string().optional(),
    kind: z.literal("newWindow"),
    tabIds: z.array(z.string()),
  }),
  /** Pins a tab group above its window's other groups, or takes its pin off, as its menu does. */
  z.object({
    group: z.string(),
    kind: z.literal("pinGroup"),
    pinned: z.boolean(),
  }),
  /** Gives a tab group a name, shown under its row's title, or takes its name off where none is given, as its menu's Name Tab Group does. */
  z.object({
    group: z.string(),
    kind: z.literal("nameGroup"),
    name: z.string().optional(),
  }),
  /**
   * Lists a tab group in a project's well in the sidebar, by the project's
   * id, pinning the well where it is not, or at the root where none is
   * given, as dropping its row there does. It files no chat.
   */
  z.object({
    group: z.string(),
    kind: z.literal("setGroupProject"),
    project: z.string().optional(),
  }),
  /** Moves a tab group to just before or after another in the sidebar, both of the window's own and in the same part of it. */
  z.object({
    anchor: z.string(),
    group: z.string(),
    kind: z.literal("placeGroup"),
    where: z.enum(["after", "before"]),
  }),
  /** The window's History, newest first: what was closed, and with `closedOnly` false the places visited too. */
  z.object({
    closedOnly: z.boolean(),
    kind: z.literal("history"),
    limit: z.number().int().min(1),
  }),
  /**
   * One entry of the window's closed list back, as History's restore and
   * Shift+Cmd+T bring it. Asked in a turn the person started
   * (`isPersonsTurn`), it comes back as their own restore does, switching
   * to it; otherwise what is in front stays as it is.
   */
  z.object({
    entry: z.string(),
    isPersonsTurn: z.literal(true).optional(),
    kind: z.literal("reopenClosed"),
  }),
  /** Reads the text of the page in a page tab, as the person sees it. */
  z.object({ kind: z.literal("read"), tabId: z.string() }),
  /**
   * Brings a page tab's guest back, at the page it last showed, without
   * showing it: the window makes a tab's guest again only when the tab is
   * next shown after a launch, and a task working in the tab needs it before.
   */
  z.object({ kind: z.literal("restore"), tabId: z.string() }),
  /**
   * Gives a page an agent made with no tab its tab in the chat, right after
   * the chat's tab and behind, as the page goes somewhere: the guest is
   * already there, so the tab takes its id and nothing loads again. With
   * `waits`, it stays behind even another page the agent opened to work in,
   * for `follow` to bring up.
   */
  z.object({
    kind: z.literal("adopt"),
    tabId: z.string(),
    url: z.string(),
    waits: z.boolean().optional(),
  }),
  /**
   * A tab group as the chat reads it, by its id: by default the group of the
   * chat's tab the person last sent from. Asked at the moment a tab is named
   * and as a wake starts a turn, so it is never a copy that could be out of
   * date, and answered whether or not a page's guest is up.
   */
  z.object({ group: z.string().optional(), kind: z.literal("list") }),
  /** What the window draws where, for blanking a picture of it. */
  z.object({ kind: z.literal("look") }),
  /** Every bookmark and bookmark folder, as the Bookmarks page lists them. */
  z.object({ kind: z.literal("bookmarks") }),
  /**
   * Keeps an address as a bookmark the way a menu's Add to Bookmarks does:
   * first in All Bookmarks, or left where it is when it is kept already.
   */
  z.object({
    kind: z.literal("addBookmark"),
    title: z.string(),
    url: z.string(),
  }),
  /**
   * Changes the bookmarks and folders as the Bookmarks page does, through
   * the window's own store. Each is named by its id.
   */
  z.object({
    change: z.discriminatedUnion("type", [
      /** Into a place (the bar, All Bookmarks or a folder by its id), last or beside one already there, whose place it is where none is named. */
      z.object({
        after: z.string().optional(),
        before: z.string().optional(),
        ids: z.array(z.string()),
        to: z.string().optional(),
        type: z.literal("move"),
      }),
      z.object({
        id: z.string(),
        title: z.string(),
        type: z.literal("rename"),
      }),
      z.object({ id: z.string(), type: z.literal("setUrl"), url: z.string() }),
      /** In a root, or in the folder named by its id. */
      z.object({
        folder: z.string().optional(),
        root: z.enum(["all", "bar"]),
        title: z.string(),
        type: z.literal("newFolder"),
      }),
      /** A folder goes with everything in it. */
      z.object({ ids: z.array(z.string()), type: z.literal("remove") }),
    ]),
    kind: z.literal("changeBookmarks"),
  }),
]);

export type WindowTabAction = z.output<typeof WindowTabActionSchema>;

/** One ask as the window receives it: the action, a request id its answer comes back under, and the chat it belongs to. */
export const WindowTabRequestSchema = z.object({
  action: WindowTabActionSchema,
  requestId: z.string(),
  /** The chat the tab belongs to; absent outside one. */
  chatId: ChatIdSchema.optional(),
  /** The chat's tab its agent works from, by its id, as the host reads it (`WorkspaceConfig.chatTabOf`); absent for a chat with none. */
  chatTab: z.string().optional(),
});

export type WindowTabRequest = z.output<typeof WindowTabRequestSchema>;

/**
 * A bookmark or a bookmark folder as the window names it to the agent: the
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

/** Page tabs as a list answers them. */
const ListedPagesSchema = z.array(
  z.object({
    id: z.string(),
    targetId: z.string().optional(),
    title: z.string(),
    url: z.string(),
  }),
);

/** The window's answer: the tab acted on or made, or why nothing was done. */
export const WindowTabAnswerSchema = z.object({
  /** For an open: the tab waits behind what is up on its side, since the user is working there. */
  behind: z.boolean().optional(),
  error: z.string().optional(),
  /** For a group of tabs, or a new window: the group made, or the one it opened on. */
  group: z.string().optional(),
  /** For a group's close: whether it went on the closed list, which leaves off an unpinned group of only an agent's own tabs the person never used. */
  isListed: z.boolean().optional(),
  /** For a history: its entries, newest first. */
  history: z
    .array(
      z.object({
        /** Where a visit went: a page's URL, a file's or folder's path, a chat's address. */
        address: z.string().optional(),
        /** When, in milliseconds since the epoch. */
        at: z.number(),
        /** A closed entry's id, which a reopen takes; a visit's, for telling rows apart. */
        id: z.string(),
        /** What it was: a tab, a side or a whole group closed, or a place visited. */
        kind: z.enum(["closedGroup", "closedSide", "closedTab", "visit"]),
        /** The row's words, as History shows them. */
        title: z.string(),
        context: z.string(),
      }),
    )
    .optional(),
  requestId: z.string(),
  /** For a step: whether the page stepped through its own history, which lands after the answer, or the tab moved to another page or screen. */
  stepped: z.enum(["page", "tab"]).optional(),
  /** The tab acted on or made, by the id agents name it by for its whole life. */
  tabId: z.string().optional(),
  /**
   * For a step, a close, a page shown in a tab's place or a move out of a
   * group: nothing changed, since the tab named here, by the id agents name
   * it by, is the one the user is working in (`anyway` acts all the same).
   */
  workedIn: z.string().optional(),
  /** For a show: the tab was not brought up. It would come up over the tab the user is working in, on a side of a group on screen. */
  unshown: z.boolean().optional(),
  /** For an open or a file handed over: no tab opened. What is shown would wait behind the tab up on the side the user is working on, or split the window beside a tab up over the chat in a group of one side; a file handed over would cover a tab the user opened. */
  unopened: z.boolean().optional(),
  /**
   * The page an agent drives in that tab, by the page's own id, which a
   * page's browser view and its CDP target go by: a page tab's own, or the
   * page a tab on an HTML file draws. Never told to an agent.
   */
  targetId: z.string().optional(),
  /** For a list: the group as the chat reads it, the shape of its log's layout part. */
  read: LayoutReadSchema.optional(),
  /**
   * For a list: every open window, the one in front first, each with its
   * tab groups in sidebar order, pinned first, every group's layout marked shown where its
   * window shows it.
   */
  windows: z
    .array(
      z.object({
        /** The window that answered, which the chat works in. */
        isThisWindow: z.boolean().optional(),
        groups: z.array(ListedGroupSchema),
      }),
    )
    .optional(),
  /**
   * For a list: the group's page tabs, a tab on an HTML file among them,
   * each with the address its page shows: by the id agents name the tab by,
   * and its page's own id (`targetId`, the same id for most page tabs).
   */
  pages: ListedPagesSchema.optional(),
  /**
   * For a list by a chat with no tab in any group, in place of `pages`: the
   * page tabs its agents opened, whichever group each is in.
   */
  opened: ListedPagesSchema.optional(),
  /** For a look: what the window draws where. */
  look: WindowLookSchema.optional(),
  /** The page's text, for a read. */
  text: z.string().optional(),
  /** For a bookmarks list: every folder and bookmark, the bar's then All Bookmarks', each folder before what is filed in it. */
  bookmarks: z.array(ListedBookmarkSchema).optional(),
  /** For a bookmark's add: the bookmark, and whether it was kept already. */
  bookmark: ListedBookmarkSchema.extend({ isNew: z.boolean() }).optional(),
  /** For an ask that changed the bookmarks: each one added, changed or removed. */
  bookmarkChanges: z.array(BookmarkChangeSchema).optional(),
});

export type WindowTabAnswer = z.output<typeof WindowTabAnswerSchema>;
