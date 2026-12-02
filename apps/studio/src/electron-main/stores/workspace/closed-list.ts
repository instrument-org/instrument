import type { TabsModel } from "@/shared/tabs";

/**
 * The closed list, kept by main: each window's entries in its own tabs
 * (`APP_TABS_KEY`), as every build has kept them, and the closes no window
 * lists yet, which the next window to open takes. Main is the one writer of
 * a window's tabs, its list among them: a window's closes and reopens, an
 * agent's closes and another window's merged in are each one change, applied
 * in the order they arrive (`changeAppTabs`). One kind of record serves a
 * tab, a side and a whole group (`TabsModel["recentlyClosed"]`).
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
