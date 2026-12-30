import { TabIconsSchema } from "@instrument-org/shared/icons";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/browser-target-id";
import { z } from "zod";

// A tab's memory-history stack, captured on close so reopening restores the
// tab's back/forward history, not just its last location.
export const TabHistorySchema = z.object({
  entries: z.array(z.string()),
  index: z.number(),
});
export type TabHistory = z.output<typeof TabHistorySchema>;

// A tab's stable identity. Distinct from `chatId`: a tab is a window into a
// route (which may be a task, a project, the new-tab page, ...), so the brand
// keeps the two from being passed interchangeably even though both are strings.
export const TabIdSchema = z.string().brand("TabId");
export type TabId = z.output<typeof TabIdSchema>;

// Where the keyboard and the scrolling stand in a tab on its way to another
// window, which starts with none of the elements they stood on. Each path is
// the place an element stands at each step down from what the tab draws into.
const TabViewSchema = z.object({
  focus: z.array(z.number()).nullable(),
  scrolls: z.array(
    z.object({
      left: z.number(),
      path: z.array(z.number()),
      top: z.number(),
    }),
  ),
});
export type TabView = z.output<typeof TabViewSchema>;

export const TabSchema = z.object({
  /** Gone once the window it arrives in has put it back. */
  arrivingView: TabViewSchema.optional(),
  history: TabHistorySchema.optional(),
  iconName: TabIconsSchema.optional(),
  id: TabIdSchema,
  pathname: z.string(),
  title: z.string().optional(),
});

export type Tab = z.output<typeof TabSchema>;

/**
 * A closed tab, with where it stood in the strip so a reopen puts it back
 * there, and when it closed, so a window closed since comes back before it.
 * A tab group's tab stands on its group's address and holds the tab as the
 * group had it (`groupTab`), with its place among the group's tabs. A
 * whole tab group closed holds every tab it had (`groupTabs`), with the
 * places among them of the tab it had up on the side with the keyboard and
 * of the one up on the other side (`ups`), and the project it was in
 * (`project`), none for the root, whether it was `pinned`, whether its side
 * panel was open (`sidePanel`), how wide the person dragged its split
 * (`share`, `sideWidth`), and the `name`
 * it was given, with whether a link gave it (`namedByLink`), it is the group for links from outside (`forOutsideLinks`) or it stood for
 * the id of a draft (`namedForDraft`); one side of a group closed holds
 * that side's tabs the same way, with which side it was (`side`), as
 * `index` the place among them of the tab it had up, and whether it had the
 * keyboard (`focused`). Each of the three holds the groups listed just above
 * and below its group in the sidebar (`sidebarPlace`), where a reopen that
 * makes a group lists it again.
 */
const ClosedTabSchema = TabSchema.extend({
  closedAt: z.number().optional(),
  focused: z.boolean().optional(),
  groupTab: z.unknown().optional(),
  groupTabs: z.unknown().optional(),
  index: z.number().optional(),
  name: z.string().optional(),
  namedByLink: z.literal(true).optional().catch(undefined),
  forOutsideLinks: z.literal(true).optional().catch(undefined),
  namedForDraft: z.string().optional().catch(undefined),
  pinned: z.boolean().optional(),
  project: z.string().optional(),
  share: z.number().optional().catch(undefined),
  // Any side past the first reopens on the right, so a later layout's
  // closed side still reads here.
  side: z
    .number()
    .int()
    .min(0)
    .transform((side): 0 | 1 => (side >= 1 ? 1 : 0))
    .optional(),
  sidebarPlace: z
    .object({ after: z.string().optional(), before: z.string().optional() })
    .optional(),
  sidePanel: z.boolean().optional().catch(undefined),
  sideWidth: z
    .object({ at: z.union([z.literal(0), z.literal(1)]), width: z.number() })
    .optional()
    .catch(undefined),
  ups: z
    .object({ active: z.number(), beside: z.number().optional() })
    .optional(),
});

export const TabsModelSchema = z.object({
  recentlyClosed: z.array(ClosedTabSchema),
  selectedId: TabIdSchema.nullable(),
  tabs: z.array(TabSchema),
});
export type TabsModel = z.output<typeof TabsModelSchema>;

/** Whether a tab or tab group closed at or after `since`; with none, that is every one. One closed before closes were timed is older than any time. */
export function closedSince(
  { closedAt }: TabsModel["recentlyClosed"][number],
  since: number | undefined,
) {
  return since === undefined || (closedAt !== undefined && closedAt >= since);
}

/** What comes up in place of the tab at a place along a strip: the one to its right, or else its left. */
export function neighborAt<T>(tabs: readonly T[], at: number): T | undefined {
  return tabs[at + 1] ?? tabs[at - 1];
}

/**
 * A link or a folder of the bookmarks bar held by the pointer and carried to
 * another window, whole, since no record every window shares names it: that
 * window opens it or keeps it there, and it stays where it was pressed.
 */
const CarriedLinkSchema = z.discriminatedUnion("kind", [
  z.object({
    bookmark: z.string().optional(),
    id: z.string(),
    kind: z.literal("link"),
    place: z
      .object({
        favorites: z.array(z.string()).readonly().optional(),
        path: z.string(),
      })
      .optional(),
    shortcut: z.literal(true).optional(),
    title: z.string(),
    url: z.string(),
  }),
  z.object({
    folder: z.string(),
    kind: z.literal("folder"),
    links: z
      .array(z.object({ id: z.string(), title: z.string(), url: z.string() }))
      .readonly(),
    title: z.string(),
  }),
]);
export type CarriedLink = z.output<typeof CarriedLinkSchema>;

/** A tab as another window would take it: the tab, the pages that go with it, and those of the tab that comes up in its place. */
export const TabStandingSchema = z.object({
  /** Pages drawn inside the tab's screens, which are this window's and go nowhere, but can make it stay with the tab. */
  hostedPages: z.array(BrowserTargetIdSchema),
  /**
   * A tab of a tab group, named by its strip key (`tab.id`), whose record every
   * window shares: the window it goes to takes it into one of its groups
   * (`GroupTabLanding`) rather than its strip.
   */
  isGroupTab: z.boolean().optional(),
  /** What is carried, where it is no tab: it lands as a tab group's tab does, over another window alone. */
  link: CarriedLinkSchema.optional(),
  neighborPages: z.array(BrowserTargetIdSchema),
  pages: z.array(BrowserTargetIdSchema),
  tab: TabSchema,
});
export type TabStanding = z.output<typeof TabStandingSchema>;

/** Where a tab can go: a new window beside this one, or one open already. */
export const TabMoveDestinationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new") }),
  z.object({ id: z.string(), kind: z.literal("window") }),
]);
export type TabMoveDestination = z.output<typeof TabMoveDestinationSchema>;

/** The prefix of the key a whole tab group is carried under, which no tab's key has. */
const WHOLE_GROUP = "group:";

/** The key a whole tab group is carried under between windows, as a tab is under its own. */
export function wholeGroupKey(group: string): string {
  return `${WHOLE_GROUP}${group}`;
}

/** The tab group a carried key names whole, if it names one rather than a tab. */
export function groupOfWholeKey(key: string): string | undefined {
  return key.startsWith(WHOLE_GROUP)
    ? key.slice(WHOLE_GROUP.length)
    : undefined;
}

/** The prefix of the key a split's side is carried under, which no tab's key has. */
const SPLIT_SIDE = "side:";

/** The key a split's side is carried under between windows, by the tab up on it. */
export function splitSideKey(tabUp: string): string {
  return `${SPLIT_SIDE}${tabUp}`;
}

/** The tab up on the split's side a carried key names, if it names one. */
export function tabUpOfSideKey(key: string): string | undefined {
  return key.startsWith(SPLIT_SIDE) ? key.slice(SPLIT_SIDE.length) : undefined;
}

/**
 * Where in a window's sidebar a tab group lands: just before one listed
 * group, or else just after another, among the pinned rows or the rest, in
 * the list of a project or the root's (`project`, null for the root). The
 * project is where the group is listed alone, and files no chat.
 */
const SidebarPlaceSchema = z.object({
  after: z.string().optional(),
  before: z.string().optional(),
  pinned: z.boolean().optional(),
  project: z.string().nullable().optional(),
});
export type SidebarPlace = z.output<typeof SidebarPlaceSchema>;

/**
 * Where a tab group's tab, a split's side (`splitSideKey`) or a whole group
 * (`wholeGroupKey`), let go over a window lands there: among the tabs of a side of the group it shows, at a
 * place (the end when none is named); on a side's page, as that side's last
 * tab or as a side of its own (`split`); in a group its sidebar lists; or as
 * a group of its own, at a place in the sidebar (`at`, the top when none is
 * named), which a window come up for it (`isWindowOfItsOwn`) lists alone.
 */
const GroupTabLandingSchema = z.discriminatedUnion("kind", [
  z.object({
    index: z.number().optional(),
    kind: z.literal("tabs"),
    side: z.union([z.literal(0), z.literal(1)]).optional(),
  }),
  z.object({
    kind: z.literal("side"),
    side: z.union([z.literal(0), z.literal(1)]),
    split: z.boolean(),
  }),
  z.object({ group: z.string(), kind: z.literal("group") }),
  z.object({
    at: SidebarPlaceSchema.optional(),
    isWindowOfItsOwn: z.boolean().optional(),
    kind: z.literal("new"),
  }),
]);
export type GroupTabLanding = z.output<typeof GroupTabLandingSchema>;

/**
 * Where a window says what is held over it from another lands: where main
 * passes it on to land, or "here", which that window lands itself as it is
 * let go (`letGo`), with nothing leaving the window it was pressed in: a tab
 * kept as a bookmark, or a link.
 */
export const HeldLandingSchema = z.discriminatedUnion("kind", [
  ...GroupTabLandingSchema.options,
  z.object({ kind: z.literal("here") }),
]);
export type HeldLanding = z.output<typeof HeldLandingSchema>;

/** A tab held over a window's strip, which stands among its tabs at the pointer until it is let go. */
export interface IncomingTab {
  clientX: number;
  /** How far down the window the pointer is, which a tab group's tab lands by. */
  clientY: number;
  kind: "incoming";
  link?: CarriedLink | undefined;
  pointInTab: number;
  tab: { id: TabId; pathname: string };
}

/**
 * What main has a window's strip show of a tab's drag, which is otherwise its own
 * tabs. A spare window waiting for the release shows its tabs with nobody looking at
 * them. A window being given other tabs out of sight does not animate them, and one
 * coming up in place of a strip showing a tab held over it draws that tab where the
 * strip it replaces has it. One that said what is held over it lands "here" lands it
 * once it is let go (`letGo`).
 */
export type TabCarryView =
  | IncomingTab
  | { kind: "beneath" }
  | { kind: "letGo" }
  | { held?: IncomingTab; kind: "reshaping" }
  | { kind: "row" };
