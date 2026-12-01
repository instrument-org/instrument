import { newestFirst } from "@/client/components/window/closed-entry";
import type { TabsModel } from "@/shared/tabs";

/**
 * The closed list, kept by main: each window's entries in its own tabs
 * (`APP_TABS_KEY`), as every build has kept them, and the closes no window
 * lists yet, which the next window to open takes. A window's own write of
 * its tabs is its list. Main tells a window only what it adds or takes off
 * (`ClosedChange`), which the window merges into its own list and writes
 * back with the rest of its tabs, so nothing main sends can stand in for a
 * newer list of the window's. Until a write of the window's has an entry
 * main added, main keeps it on the stored list (`mergedClosed`): the window
 * may never hear of it, reloading or closing first, and the next load reads
 * what is stored. One kind of record serves a tab, a side and a whole group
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

/**
 * Forgets what a window had yet to hear: every entry, as it loads its tabs
 * whole or can no longer come back, or the `entries` main took off its list.
 */
export function forgetClosedTold(
  windowId: string,
  entries?: readonly string[],
) {
  const waiting = unheard.get(windowId);
  if (entries === undefined || waiting === undefined) {
    unheard.delete(windowId);
    return;
  }
  for (const entry of entries) {
    waiting.delete(entry);
  }
  if (waiting.size === 0) {
    unheard.delete(windowId);
  }
}

/**
 * A window's write of its tabs, with its closed list merged into the one
 * main keeps (`stored`): an entry main put on that the write does not have
 * yet stays, since the window wrote before it took it in, and an entry the
 * write has is heard. Everything else is as the window wrote it, so what it
 * took off goes. Newest first, as many as the list keeps. The window is told
 * nothing: what it has yet to take in is on its way to it.
 */
export function mergedClosed(
  windowId: string,
  stored: unknown,
  written: unknown,
): unknown {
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
    return written;
  }
  for (const entry of writtenList) {
    waiting.delete(entry.id);
  }
  if (waiting.size === 0) {
    unheard.delete(windowId);
  }
  const missing = kept.filter((entry) => waiting.has(entry.id));
  if (missing.length === 0) {
    return written;
  }
  const recentlyClosed = newestFirst([...missing, ...writtenList]);
  // The window's own object, which keeps what a later build added to it.
  const base = typeof written === "object" && written !== null ? written : {};
  return { ...base, recentlyClosed };
}
