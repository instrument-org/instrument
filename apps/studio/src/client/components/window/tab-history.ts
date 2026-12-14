import {
  NEW_TAB_HREF,
  type TabLife,
  type TabVisit,
  type WindowTab,
} from "@/client/atoms/window";
import { hostPathOfFileUrl } from "@/client/lib/file-url";
import {
  StoreId,
  type VisitId,
  VisitIdSchema,
} from "@instrument-org/workspace/client";
import { omit, pick } from "radashi";

/**
 * Where a screen tab's router has been, oldest first, and where along it the
 * tab stands: only the address it is at, until it has moved.
 */
export function historyOf(tab: Extract<WindowTab, { kind: "screen" }>): {
  entries: string[];
  index: number;
} {
  return tab.history ?? { entries: [tab.href], index: 0 };
}

/**
 * The id what a tab shows goes by: a page's guest's session id, which its
 * browser target is named by, or the id a screen's router goes by. A tab's
 * first visit goes by the tab's own id.
 */
export function visitIdOf(
  visit: Pick<TabVisit, "visitId"> | Pick<WindowTab, "id" | "visitId">,
): VisitId {
  // Kept as a plain string; the brand says which of the tab's ids it is.
  return (
    "id" in visit ? (visit.visitId ?? visit.id) : visit.visitId
  ) as VisitId;
}

/** The visit of a tab opened just now: its first, which goes by the tab's id. */
export function firstVisitOf(tabId: string): VisitId {
  return visitIdOf({ id: tabId });
}

/** An id for a visit a tab is about to make. */
export function newVisitId(): VisitId {
  return VisitIdSchema.parse(StoreId.newTabId());
}

/** Every field that describes the tab rather than what it shows. */
const TAB_LIFE_KEYS = {
  group: true,
  id: true,
  movedFrom: true,
  openedBy: true,
  promptedAt: true,
  reopenedFrom: true,
  shownToPerson: true,
  side: true,
  signIn: true,
} satisfies Record<keyof TabLife, true>;

// The record's keys, which the type above checks are every one of TabLife's.
const LIFE_KEYS = Object.keys(TAB_LIFE_KEYS) as (keyof TabLife)[];

/** The tab's own fields, which go with it to whatever it visits. */
export function lifeOf(tab: WindowTab): TabLife {
  return pick(tab, LIFE_KEYS);
}

/**
 * What a tab shows, under the id it goes by, with nothing of the tab's: a
 * visit kept in a tab's past or future never brings back what the tab was.
 */
export function visitOf(tab: WindowTab): TabVisit {
  // `omit` over a union loses which kind each member is; dropping keys no
  // TabVisit has leaves one.
  const shown = omit(tab, [...LIFE_KEYS, "future", "past"]) as TabVisit;
  return { ...shown, visitId: visitIdOf(tab) };
}

/** The tab showing `visit`, as it was in everything of its own. */
function tabAt(current: WindowTab, visit: TabVisit): WindowTab {
  const { visitId, ...shown } = visit;
  // Spread apart, the visit's fields lose which kind they are of; they are
  // one visit's, with the tab's own fields in place of any it carried (as a
  // visit an earlier build kept can).
  return {
    ...omit(shown as WindowTab, LIFE_KEYS),
    ...lifeOf(current),
    // A tab's first visit goes by the tab's own id.
    ...(visitId === current.id ? {} : { visitId }),
  } as WindowTab;
}

/**
 * Restore a visit while retaining its browser session or screen trail. A page
 * with nothing behind it has a new tab behind it: back from its start is the
 * page going back to being a new tab.
 */
export function stepTabVisit(
  current: WindowTab,
  direction: -1 | 1,
): undefined | WindowTab {
  const from =
    direction === 1
      ? current.future
      : current.kind === "page" && !current.past?.length
        ? [newTabVisit()]
        : current.past;
  const visit = from?.at(-1);
  if (!visit || !from) return undefined;
  return {
    ...tabAt(current, visit),
    future:
      direction === 1
        ? from.slice(0, -1)
        : [...(current.future ?? []), visitOf(current)],
    past:
      direction === -1
        ? from.slice(0, -1)
        : [...(current.past ?? []), visitOf(current)],
  };
}

/** Navigate across the screen/browser boundary without adding a tab. */
export function visitInTab(current: WindowTab, visit: TabVisit): WindowTab {
  const previous = leftBehind(current, visit);
  return {
    ...tabAt(current, visit),
    future: [],
    past: [...(current.past ?? []), ...(previous ? [visitOf(previous)] : [])],
  };
}

/**
 * Whether a screen at that address shows nothing itself but hands its file to
 * the page arriving: the file view at exactly the page's file, asked for as
 * the page rather than as its text.
 */
function handsOff(href: string, visit: TabVisit): boolean {
  const filePath =
    visit.kind === "page" ? hostPathOfFileUrl(visit.url) : undefined;
  if (filePath === undefined) {
    return false;
  }
  const search = new URL(href, "http://tabs").searchParams;
  return search.get("file") === filePath && !search.has("source");
}

/**
 * What back from the arriving visit lands on: the tab as it stands, with
 * anything ahead of its mark dropped. A screen at a file the arriving page
 * shows is no stop of its own, since it exists only to hand the file to the
 * browser and would hand it over again the moment back showed it; back skips
 * it, to where the file was opened from, or past it when it began the tab.
 */
function leftBehind(
  current: WindowTab,
  visit: TabVisit,
): undefined | WindowTab {
  if (current.kind === "page") {
    return current;
  }
  const { entries, index } = historyOf(current);
  if (!handsOff(entries[index] ?? current.href, visit)) {
    return {
      ...current,
      history: { entries: entries.slice(0, index + 1), index },
    };
  }
  if (index <= 0) {
    return undefined;
  }
  return {
    ...current,
    history: { entries: entries.slice(0, index), index: index - 1 },
    href: entries[index - 1] ?? current.href,
  };
}

function newTabVisit(): TabVisit {
  return {
    href: NEW_TAB_HREF,
    kind: "screen",
    visitId: StoreId.newTabId(),
  };
}
