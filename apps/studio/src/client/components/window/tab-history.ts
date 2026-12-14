import {
  NEW_TAB_HREF,
  type TabLife,
  type TabVisit,
  type WindowTab,
} from "@/client/atoms/window";
import { hostPathOfFileUrl } from "@/client/lib/file-url";
import { StoreId } from "@instrument-org/workspace/client";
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

/** The id agents name a tab by: the one it opened with, kept through every visit since (`agentId`). */
export function agentIdOf(tab: Pick<WindowTab, "agentId" | "id">): string {
  return tab.agentId ?? tab.id;
}

/** The agent id `current` hands on to a visit with the id `id` in its place. */
function agentIdFor(current: WindowTab, id: string) {
  const agentId = agentIdOf(current);
  return agentId === id ? {} : { agentId };
}

/** Every field that describes the tab rather than what it shows. */
const TAB_LIFE_KEYS = {
  agentId: true,
  group: true,
  movedFrom: true,
  openedBy: true,
  promptedAt: true,
  reopenedFrom: true,
  shownToPerson: true,
  side: true,
  signIn: true,
  stripKey: true,
} satisfies Record<keyof TabLife, true>;

// The record's keys, which the type above checks are every one of TabLife's.
const LIFE_KEYS = Object.keys(TAB_LIFE_KEYS) as (keyof TabLife)[];

/** The tab's own fields, which go with it to whatever it visits. */
export function lifeOf(tab: WindowTab): TabLife {
  return pick(tab, LIFE_KEYS);
}

/**
 * What a visit shows, with nothing of a tab's: a visit kept in a tab's past
 * or future, or one handed to a tab, never brings back or carries what the
 * tab was.
 */
export function visitOf(visit: TabVisit | WindowTab): TabVisit {
  // `omit` over a union loses which kind each member is; dropping keys no
  // TabVisit has leaves a TabVisit.
  return omit(visit as WindowTab, [...LIFE_KEYS, "future", "past"]) as TabVisit;
}

/**
 * The tab showing `visit`: the visit's fields, the tab's own fields as they
 * were, and the agent id and strip key it had.
 */
function tabAt(current: WindowTab, visit: TabVisit): WindowTab {
  const { agentId: _agentId, ...life } = lifeOf(current);
  return {
    ...visitOf(visit),
    ...life,
    ...agentIdFor(current, visit.id),
    stripKey: current.stripKey ?? current.id,
  };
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
    id: StoreId.newTabId(),
    kind: "screen",
  };
}
