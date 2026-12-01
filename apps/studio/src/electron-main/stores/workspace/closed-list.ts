import { MAX_RECENTLY_CLOSED } from "@/client/lib/tabs-model";
import { type TabsModel, TabsModelSchema } from "@/shared/tabs";

/**
 * The closed list, kept by main: each window's entries in its own tabs
 * (`APP_TABS_KEY`), as every build has kept them, and the closes no window
 * lists yet, which the next window to open takes. Main is the one writer:
 * a window's write of its tabs is merged entry by entry (`mergedClosed`), so
 * an entry main put there meanwhile, an agent's close, is never written
 * over. One kind of record serves a tab, a side and a whole group
 * (`TabsModel["recentlyClosed"]`).
 */

export type ClosedEntry = TabsModel["recentlyClosed"][number];

/** What each open window was last known to hold on its closed list, by entry id: what it was told, or what it wrote. */
const heard = new Map<string, ReadonlySet<string>>();

/** Notes what a window holds on its closed list, as main tells it its tabs or hears them from it. */
export function noteClosedHeard(windowId: string, tabs: unknown) {
  const closed = closedOf(tabs);
  if (closed !== undefined) {
    heard.set(windowId, new Set(closed.map((entry) => entry.id)));
  }
}

/** Forgets what a window held, for a window that closed. */
export function forgetClosedHeard(windowId: string) {
  heard.delete(windowId);
}

/** The closed list in a window's kept tabs, or undefined for a value that is not its tabs. */
function closedOf(tabs: unknown): ClosedEntry[] | undefined {
  return TabsModelSchema.safeParse(tabs).data?.recentlyClosed;
}

/**
 * A window's write of its tabs, with its closed list merged into the one
 * main keeps (`stored`): what the window took off since it last heard the
 * list goes, what it put on comes on, and what main put on that the window
 * had not heard of stays. Newest first, as many as the list keeps.
 * `isWindowBehind` says the window should be told the result.
 */
export function mergedClosed(
  windowId: string,
  stored: unknown,
  written: unknown,
): { isWindowBehind: boolean; value: unknown } {
  const writtenModel = TabsModelSchema.safeParse(written).data;
  const kept = closedOf(stored);
  if (writtenModel === undefined || kept === undefined) {
    return { isWindowBehind: false, value: written };
  }
  const writtenIds = new Set(
    writtenModel.recentlyClosed.map((entry) => entry.id),
  );
  const known = heard.get(windowId) ?? new Set(kept.map((entry) => entry.id));
  const unheard = kept.filter(
    (entry) => !known.has(entry.id) && !writtenIds.has(entry.id),
  );
  if (unheard.length === 0) {
    return { isWindowBehind: false, value: written };
  }
  const recentlyClosed = newestFirst([
    ...unheard,
    ...writtenModel.recentlyClosed,
  ]);
  // The window's own object, which keeps what a later build added to it.
  const base = typeof written === "object" && written !== null ? written : {};
  return { isWindowBehind: true, value: { ...base, recentlyClosed } };
}

/** Entries newest first by when each closed, one never timed last, as many as the list keeps. */
export function newestFirst(entries: readonly ClosedEntry[]): ClosedEntry[] {
  return entries
    .map((entry, at) => ({ at, entry }))
    .toSorted(
      (a, b) =>
        (b.entry.closedAt ?? Number.NEGATIVE_INFINITY) -
          (a.entry.closedAt ?? Number.NEGATIVE_INFINITY) || a.at - b.at,
    )
    .map(({ entry }) => entry)
    .slice(0, MAX_RECENTLY_CLOSED);
}
