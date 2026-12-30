import { z } from "zod";

import { ActionSchema } from "../lib/actions/schema";
import { type ChatId, ChatIdSchema } from "./chat-id";
import { LayoutReadSchema, ListedGroupSchema } from "./group-layout";
import { type Refused } from "./refused";
import { type PageToOpen } from "../types";
import { StoreId } from "./store-id";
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

/** Something an agent reads from the window's tabs, which changes nothing. */
const TabReadSchema = z.discriminatedUnion("kind", [
  /**
   * A tab group as the chat reads it, by its id: by default the group of the
   * chat's tab the person last sent from. Asked at the moment a tab is named
   * and as a wake starts a turn, so it is never a copy that could be out of
   * date, and answered whether or not a page's guest is up.
   */
  z.object({ group: z.string().optional(), kind: z.literal("list") }),
  /** Reads the text of the page in a page tab, as the person sees it. */
  z.object({ kind: z.literal("read"), tabId: z.string() }),
  /**
   * The window's History, newest first: what was closed, among the places
   * the person visited, which the chat's agent sends as it read them
   * (`readActionsNewestFirst`), `isComplete` where nothing older is left
   * unread. Only what was closed where it sends none.
   */
  z.object({
    kind: z.literal("history"),
    limit: z.number().int().min(1),
    visited: z
      .object({ actions: z.array(ActionSchema), isComplete: z.boolean() })
      .optional(),
  }),
  /** What the window draws where, for blanking a picture of it. */
  z.object({ kind: z.literal("look") }),
]);

export type TabRead = z.output<typeof TabReadSchema>;

/**
 * One thing an agent does to the window's tabs. Opening makes a tab, on
 * screen or behind; the rest act on a tab already open, by its id.
 */
const TabActSchema = z.discriminatedUnion("kind", [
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
   * showing it brought up, its page with no tab (`page`) given one first.
   * By its path as the reply wrote it. None opens or comes up over a tab
   * the user opened.
   */
  z.object({
    kind: z.literal("handOver"),
    page: z.string().optional(),
    path: z.string(),
  }),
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
  /**
   * Brings a page tab's guest back, at the page it last showed, without
   * showing it: the window makes a tab's guest again only when the tab is
   * next shown after a launch, and a task working in the tab needs it before.
   */
  z.object({ kind: z.literal("restore"), tabId: z.string() }),
]);

export type TabAct = z.output<typeof TabActSchema>;

/** Any ask an agent makes of the window's tabs. */
export type WindowTabAction = TabAct | TabRead;

/** Where a path an ask names is on this computer, which the workspace finds before it asks. */
export interface TabFile {
  isFolder: boolean;
  path: string;
  /** The file it is a kept copy of, for a version a chat kept, which opens over its file. */
  versionOf?: string;
}

/** One ask of the app's tabs, and whose it is. */
export interface TabAsk<Action extends WindowTabAction = WindowTabAction> {
  action: Action;
  /** The chat whose agent asks, by the id it had where it is gone. */
  askedBy: ChatId;
  /** The chat whose tabs it is about; absent for a chat that is gone. */
  chatId?: ChatId;
  /** When the asker stops waiting on a window, in milliseconds since the epoch on this computer's clock: a window does nothing for it from then on. */
  deadline: number;
  /** Where the path the action names is; absent for one that names none, or one with no place here. */
  file?: TabFile;
  /** For a page opened or put in a tab: the session it is for, and where what it downloads goes, which its address can be. */
  opensFor?: Pick<PageToOpen, "by" | "downloadsTo">;
  /** The window to ask, by its web contents, in place of the chat's. */
  window?: number;
}

/**
 * The app's tabs, as an agent reads and changes them: the app answers from
 * what it keeps, or has the window that shows the chat do it. A call that
 * aborts takes the ask back: what no window has begun is not done.
 */
export interface AgentTabs {
  /** One thing done to them, answered once it is done. `noAnswer` is a window that said nothing in time, and may have begun. */
  act: (
    ask: TabAsk<TabAct>,
    signal?: AbortSignal,
  ) => Promise<Refused | { answer: WindowTabAnswer } | { noAnswer: true }>;
  /** Something read from them; one a window did not answer in time is refused. */
  read: (
    ask: TabAsk<TabRead>,
    signal?: AbortSignal,
  ) => Promise<Refused | { answer: WindowTabAnswer }>;
}

/** Why an ask that needs a window on screen did nothing while none is open. */
export const NO_WINDOW_OPEN =
  "no window is open, so that waits until the user opens one.";

/** Why an agent that asked for a page has none. */
export const NO_PAGE_OPENED = "The browser did not open a page. Try again.";

/** Why nothing was read, or done, where no window heard the ask or said what it reads. */
export const WINDOW_DID_NOT_ANSWER = "the window did not answer.";

/** Page tabs as a list answers them. */
const ListedPagesSchema = z.array(
  z.object({
    id: z.string(),
    targetId: z.string().optional(),
    title: z.string(),
    url: z.string(),
  }),
);

/** What an ask came to: the tab acted on or made, or what was read. */
export const WindowTabAnswerSchema = z.object({
  /** For an open: the tab waits behind what is up on its side, since the user is working there. */
  behind: z.boolean().optional(),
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
   * For a list: the file whose own title a tab group goes by, as its row in
   * the sidebar does, by the group's id, for the workspace to read.
   */
  leadFiles: z.record(z.string(), z.string()).optional(),
  /** For a list: the task each task's tab stands on, by the tab's id, for the workspace to say which stopped. */
  taskTabs: z
    .record(
      z.string(),
      z.object({ chat: ChatIdSchema, task: StoreId.SessionSchema }),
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
});

export type WindowTabAnswer = z.output<typeof WindowTabAnswerSchema>;
