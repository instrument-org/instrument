import { type BookmarkOp } from "@/shared/bookmarks";
import {
  type BookmarkAsk,
  type ChatState,
  type LayoutTab,
  type ListedGroup,
  type ListFacts,
  type PageMark,
  type WindowTabAction,
} from "@instrument-org/workspace/client";

import { type LineTone, type RowLines } from "./row-lines";
import { type GroupOwn } from "@/shared/window/tab-model";
import { type TabOp } from "@/shared/window/tab-ops";

/**
 * How the agent answers one thing the person can do or see: by what covers
 * it (one anchor, or several that do between them), by why it is not the
 * agent's (`not`), or by what is missing for a person's action no agent
 * command covers yet (`gap`).
 *
 * Each table here is checked against the type it answers for, so a new tab
 * change, group field, bookmark change or row fact, and a renamed agent
 * action or list field, fails to build until its row is answered.
 */
export type AgentAnswer<Anchor extends string> =
  | Anchor
  | readonly [Anchor, ...Anchor[]]
  | { gap: string }
  | { not: string };

/** Every change a window can make: a tab change, a group's own field, a bookmark change. */
type WindowChange =
  | TabOp
  | `bookmark.${BookmarkOp["type"]}`
  | `group.${keyof GroupOwn}`;

const FOLLOWING = {
  not: "the window following what a page, a router or a chat did, not a person’s action",
} as const;

const AGENTS_OWN = {
  not: "where a task’s pages or an agent’s own land, which the agent asks for by opening them",
} as const;

/**
 * Every change a window can make to its tabs, groups and bookmarks, answered
 * by the agent's window action (`WindowTabAction["kind"]`) or its change to
 * the bookmarks (`BookmarkAsk["type"]`) that makes it.
 */
export const WINDOW_CHANGE_ANSWERS = {
  addPages: AGENTS_OWN,
  adoptPageBesideChat: "show",
  arriveAt: "show",
  // Tab by tab: History reopens a side whole.
  closeSide: "close",
  closeTab: "close",
  dropGroup: "closeGroup",
  fileTabWalked: FOLLOWING,
  focusSide: {
    not: "the keyboard is the person’s: an agent shows a tab and leaves the keyboard where it is",
  },
  handOverBeside: "handOver",
  joinSides: "joinSides",
  keepPageWithNoGroup: AGENTS_OWN,
  linkedOver: FOLLOWING,
  pageBackToNoGroup: AGENTS_OWN,
  // Each side's tabs moved to the other side.
  swapSides: "moveTabs",
  markOpenedBy: FOLLOWING,
  markPrompted: FOLLOWING,
  markSignIn: FOLLOWING,
  moveTabTo: "moveTabs",
  moveToGroup: "moveTabs",
  navigateScreenUp: "replace",
  openScreenInNewTab: "open",
  openInGroup: "open",
  openOrFocusScreen: "open",
  openPageBesideChat: "open",
  openPageTab: "open",
  openScreen: "open",
  openScreenBesideChat: "open",
  pageBecameDownload: FOLLOWING,
  pageBecomesFile: FOLLOWING,
  pageNavigated: FOLLOWING,
  pageNavigatedUp: FOLLOWING,
  pageTakesOver: FOLLOWING,
  popupClosed: FOLLOWING,
  patchPage: FOLLOWING,
  pickTab: "show",
  putUpBack: { not: "puts tabs back after a canceled drag" },
  raiseTab: "show",
  reopenSide: "reopenClosed",
  reopenTab: "reopenClosed",
  reorderGroup: "moveTabs",
  replaceTab: "replace",
  restoreGroup: "reopenClosed",
  screenMoved: FOLLOWING,
  selectShowing: "show",
  selectTab: "show",
  startedOver: FOLLOWING,
  stepTrail: "step",
  stepVisit: "step",
  tabToScreen: "replace",
  withGroupOwn: { not: "each field it sets has its own row, group.<field>" },

  "group.chatSide": FOLLOWING,
  "group.lead": FOLLOWING,
  "group.name": "nameGroup",
  "group.namedByLink": FOLLOWING,
  "group.forOutsideLinks": FOLLOWING,
  "group.namedForDraft": FOLLOWING,
  "group.pinned": "pinGroup",
  "group.project": "setGroupProject",
  "group.share": {
    not: "how wide each side of a split is, which is the person’s to drag",
  },
  "group.shownAt": FOLLOWING,
  "group.sideWidth": {
    not: "how wide each side of a split is, which is the person’s to drag",
  },
  "group.showsOnly": {
    not: "the group the sidebar’s Projects row stands for, which the person opens from that row",
  },
  "group.sidePanel": {
    not: "the side panel open or closed, which is the person’s to choose",
  },

  "bookmark.add": "bookmarks.add",
  "bookmark.addFolder": "bookmarks.newFolder",
  "bookmark.move": "bookmarks.move",
  "bookmark.remove": "bookmarks.remove",
  "bookmark.rename": "bookmarks.rename",
  "bookmark.setUrl": "bookmarks.setUrl",
} as const satisfies Record<
  WindowChange,
  AgentAnswer<WindowTabAction["kind"] | `bookmarks.${BookmarkAsk["type"]}`>
>;

/**
 * What a sidebar row shows: the fields of its lines (`RowLines`) but the
 * line itself, its line in each tone, and the unread dot and working glint
 * on a chat's mark.
 */
type RowFact =
  | Exclude<keyof RowLines, "line" | "tone">
  | "dot.unread"
  | "glint.working"
  | `line.${LineTone}`;

/** Where `instrument window list` says it: a field of a group, a tab, a page's mark, a chat's state, or the list's other facts. */
type ListField =
  | `chat.${keyof ChatState}`
  | `facts.${keyof ListFacts}`
  | `group.${keyof ListedGroup}`
  | `mark.${keyof PageMark}`
  | `tab.${keyof LayoutTab}`;

/** What a sidebar row shows, answered by where `instrument window list` says the same. */
export const ROW_FACT_ANSWERS = {
  "dot.unread": "chat.unread",
  "glint.working": "chat.working",
  isDraft: "group.drafts",
  "line.ask": ["chat.status", "chat.latest"],
  "line.fail": ["chat.status", "mark.failed", "mark.stopped"],
  "line.news": ["chat.latest", "chat.unread"],
  "line.quiet": ["tab.address", "chat.latest", "chat.stopped_for"],
  "line.work": ["chat.latest", "facts.steps"],
  strong: "chat.unread",
  title: "group.title",
  trail: "tab.address",
} as const satisfies Record<RowFact, AgentAnswer<ListField>>;
