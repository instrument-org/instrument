import { MAX_RECENTLY_CLOSED } from "@/client/components/window/closed-entry";
import type { TabsModel } from "@/shared/tabs";

/**
 * The closed list, kept by main: each window's entries in its own tabs
 * (`APP_TABS_KEY`), as every build has kept them, and the closes no window
 * lists yet, which the next window to open takes. Main is the one writer:
 * a window's write of its tabs is merged entry by entry (`mergedClosed`), so
 * an entry main put there, an agent's close, stays until the window's own
 * write shows it has it. A window writes its tabs back as it takes in main's
 * (`kept()` in the window's `kept-state.ts`), so that write is the sign. One
 * kind of record serves a tab, a side and a whole group
 * (`TabsModel["recentlyClosed"]`).
 */

export type ClosedEntry = TabsModel["recentlyClosed"][number];

/**
 * The closed list in a window's kept tabs, or in a list of entries alone,
 * read by shape with no schema, so main reads it before its first window:
 * each entry an object with its id and address, kept whole with whatever
 * else it has. Undefined for a value that is neither.
 */
export function closedListOf(value: unknown): ClosedEntry[] | undefined {
  const list =
    typeof value === "object" && value !== null && "recentlyClosed" in value
      ? value.recentlyClosed
      : value;
  return Array.isArray(list) ? list.filter(isClosedEntry) : undefined;
}

function isClosedEntry(value: unknown): value is ClosedEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "pathname" in value &&
    typeof value.pathname === "string" &&
    (!("closedAt" in value) ||
      value.closedAt === undefined ||
      typeof value.closedAt === "number")
  );
}

/** Entries main put on an open window's closed list that no write of the window's has had yet, by window. */
const unheard = new Map<string, Set<string>>();

/** Notes entries main put on an open window's closed list, which stay there until a write of the window's has them. */
export function noteClosedTold(windowId: string, entries: readonly string[]) {
  if (entries.length === 0) {
    return;
  }
  const waiting = unheard.get(windowId) ?? new Set();
  for (const entry of entries) {
    waiting.add(entry);
  }
  unheard.set(windowId, waiting);
}

/** Forgets what a window had yet to hear: it loads its tabs whole as it opens, and a window that can no longer come back hears nothing. */
export function forgetClosedTold(windowId: string) {
  unheard.delete(windowId);
}

/**
 * A window's write of its tabs, with its closed list merged into the one
 * main keeps (`stored`): an entry main put on that the write does not have
 * yet stays, since the window wrote before it took it in, and an entry the
 * write has is heard. Everything else is as the window wrote it, so what it
 * took off goes. Newest first, as many as the list keeps. `isWindowBehind`
 * says the window should be told the result.
 */
export function mergedClosed(
  windowId: string,
  stored: unknown,
  written: unknown,
): { isWindowBehind: boolean; value: unknown } {
  const waiting = unheard.get(windowId);
  const writtenList =
    typeof written === "object" && written !== null && !Array.isArray(written)
      ? closedListOf(written)
      : undefined;
  const kept = closedListOf(stored);
  if (
    waiting === undefined ||
    writtenList === undefined ||
    kept === undefined
  ) {
    return { isWindowBehind: false, value: written };
  }
  for (const entry of writtenList) {
    waiting.delete(entry.id);
  }
  if (waiting.size === 0) {
    unheard.delete(windowId);
  }
  const missing = kept.filter((entry) => waiting.has(entry.id));
  if (missing.length === 0) {
    return { isWindowBehind: false, value: written };
  }
  const recentlyClosed = newestFirst([...missing, ...writtenList]);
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
