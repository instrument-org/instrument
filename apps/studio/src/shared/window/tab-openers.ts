import { type WindowTab } from "./window-tab";

/**
 * Which tab each tab was opened from, after Chromium's `TabStripModel` and
 * `BackToOpenerController`: where the next link opened behind a tab lands,
 * what comes up as a tab closes, and where Back goes from the start of a tab
 * a link opened, which may be across the split from it. A strip here is one
 * side of a tab group, and every function takes that side's tabs in order. Tabs are named by their ids, which a
 * tab keeps as it turns from a screen to a page.
 */
export interface TabOpeners {
  /** What a close goes by, dropped as the person starts on something else. */
  openers: Record<string, TabOpener>;
  /** What Back goes by, kept while the tab opened from stays where it was. */
  sources: Record<string, TabSource>;
}

interface TabOpener {
  /** One that came up in front of its opener, the tab the person was on, which a close goes back to. */
  front?: true;
  /** A new tab's, which holds only until the person switches away from it. */
  once?: true;
  opener: string;
}

interface TabSource {
  /** The address the tab opened from stood at. */
  at: string;
  tab: string;
}

/**
 * Why the person opened a tab: a link followed from a tab, a copy of a tab or
 * something asked of the window while a tab was up (`asked`), or a new tab of
 * their own. Back returns only along a link. An open with no reason (a
 * bookmark's, an agent's, a drop) is as one `asked` in front, and behind is
 * linked to nothing.
 */
export type Opening =
  | { reason: "asked" | "link"; tab?: string }
  | { reason: "newTab"; tab?: never };

export const NO_OPENERS: TabOpeners = { openers: {}, sources: {} };

/** Where a tab stands, as its source's address is compared. */
export function addressOfTab(tab: WindowTab): string | undefined {
  return tab.kind === "screen" ? tab.href : (tab.url ?? tab.openedUrl);
}

/**
 * The tab up on a side once the one at `id` goes: the nearest it opened; else
 * the one it came up in front of; else the nearest opened from where it was,
 * right before left in both; else the one it was opened from, else its right
 * neighbor, else its left.
 */
export function nextUpAfter(
  side: readonly WindowTab[],
  id: string,
  { openers }: TabOpeners,
): undefined | WindowTab {
  const at = side.findIndex((tab) => tab.id === id);
  const closing = side[at];
  if (!closing) {
    return undefined;
  }
  const outward = [...side.slice(at + 1), ...side.slice(0, at).toReversed()];
  const openedFrom = (key: string) =>
    outward.find((tab) => openers[tab.id]?.opener === key);
  const link = openers[closing.id];
  const opener = link && outward.find((tab) => tab.id === link.opener);
  return (
    openedFrom(closing.id) ??
    (link?.front === true ? opener : undefined) ??
    (link && openedFrom(link.opener)) ??
    opener ??
    outward[0]
  );
}

/**
 * The tab the next link opened behind `id` goes right after: the last of the
 * unbroken run of tabs opened from it, or from those, else the tab itself.
 */
export function lastOpenedFrom(
  side: readonly WindowTab[],
  id: string,
  { openers }: TabOpeners,
): string {
  const at = side.findIndex((tab) => tab.id === id);
  const start = side[at];
  if (!start) {
    return id;
  }
  const family = new Set([start.id]);
  let last = id;
  for (const tab of side.slice(at + 1)) {
    const opener = openers[tab.id]?.opener;
    if (opener === undefined || !family.has(opener)) {
      break;
    }
    family.add(tab.id);
    last = tab.id;
  }
  return last;
}

/**
 * With every opener on a side forgotten: the person started on something
 * else. `keepsFront` leaves those of the tabs that came up in front, which
 * still go back to the tab the person was on.
 */
export function forgetOpeners(
  links: TabOpeners,
  side: readonly WindowTab[],
  { keepsFront = false }: { keepsFront?: boolean } = {},
): TabOpeners {
  const keys = new Set(side.map((tab) => tab.id));
  const kept = Object.entries(links.openers).filter(
    ([key, { front }]) => !keys.has(key) || (keepsFront && front === true),
  );
  return kept.length === Object.keys(links.openers).length
    ? links
    : { ...links, openers: Object.fromEntries(kept) };
}

/**
 * The person switched from one tab of a side to another: a new tab left
 * behind forgets its opener, and a switch to a tab of no relation forgets
 * every opener on the side.
 */
export function switchedTabs(
  links: TabOpeners,
  side: readonly WindowTab[],
  from: WindowTab,
  to: WindowTab,
): TabOpeners {
  const [fromKey, toKey] = [from.id, to.id];
  if (fromKey === toKey) {
    return links;
  }
  const left = links.openers[fromKey];
  const come = links.openers[toKey]?.opener;
  if (come !== left?.opener && come !== fromKey && left?.opener !== toKey) {
    return forgetOpeners(links, side);
  }
  return left?.once === true ? withoutOpener(links, fromKey) : links;
}

/** A tab closed or taken off its side: what it opened is its opener's. */
export function handOnOpener(
  links: TabOpeners,
  gone: { id: string },
): TabOpeners {
  const key = gone.id;
  const opener = links.openers[key]?.opener;
  const openers = Object.fromEntries(
    Object.entries(links.openers).flatMap(([child, link]) => {
      if (child === key) {
        return [];
      }
      if (link.opener !== key) {
        return [[child, link] as const];
      }
      return opener === undefined || opener === child
        ? []
        : [[child, { ...link, opener }] as const];
    }),
  );
  return { ...links, openers };
}

/**
 * A tab that was open came up in front of another on its side, by anything
 * but the person's own pick of it, so a close goes back to that one. What was
 * opened from it before is its opener's.
 */
export function cameUpOver(
  links: TabOpeners,
  tab: WindowTab,
  up: WindowTab,
): TabOpeners {
  const { openers, sources } = handOnOpener(links, tab);
  return {
    openers: { ...openers, [tab.id]: { front: true, opener: up.id } },
    sources,
  };
}

/** A tab just opened on a side, linked to what it opened from. */
export function withOpened(
  links: TabOpeners,
  {
    isFront,
    linkedFrom,
    opening,
    side,
    source,
    tab,
    up,
  }: {
    isFront: boolean;
    /** The tab a link in which opened it, on either side of the group: where Back from its start returns (`backToOpenerOf`). */
    linkedFrom: undefined | WindowTab;
    opening: Opening;
    /** The side as it stood before the tab. */
    side: readonly WindowTab[];
    /** The tab it was opened from, where it stands on this side. */
    source: undefined | WindowTab;
    tab: WindowTab;
    /** The tab that was up on this side. */
    up: undefined | WindowTab;
  },
): TabOpeners {
  const key = tab.id;
  // One in front starts a task of its own, as Chromium has it.
  const kept = isFront
    ? forgetOpeners(links, side, { keepsFront: true })
    : links;
  const opener = isFront ? up : source;
  const at = linkedFrom && addressOfTab(linkedFrom);
  return {
    openers:
      opener === undefined
        ? kept.openers
        : {
            ...kept.openers,
            [key]: {
              opener: opener.id,
              ...(isFront ? { front: true } : {}),
              ...(opening.reason === "newTab" ? { once: true } : {}),
            },
          },
    sources:
      opening.reason === "link" && linkedFrom && at !== undefined
        ? { ...kept.sources, [key]: { at, tab: linkedFrom.id } }
        : kept.sources,
  };
}

/** With links of tabs no longer open dropped, what each opened handed on to its opener (`handOnOpener`). */
export function prunedOpeners(
  links: TabOpeners,
  tabs: readonly WindowTab[],
): TabOpeners {
  const open = new Set(tabs.map((tab) => tab.id));
  const gone = Object.entries(links.openers)
    .flatMap(([key, { opener }]) => [key, opener])
    .filter((id) => !open.has(id));
  const { openers } = gone.reduce(
    (left, id) => handOnOpener(left, { id }),
    links,
  );
  const sources = Object.entries(links.sources).filter(([key]) =>
    open.has(key),
  );
  return gone.length === 0 &&
    sources.length === Object.keys(links.sources).length
    ? links
    : { openers, sources: Object.fromEntries(sources) };
}

function withoutOpener(links: TabOpeners, key: string): TabOpeners {
  const { [key]: _gone, ...openers } = links.openers;
  return { ...links, openers };
}
