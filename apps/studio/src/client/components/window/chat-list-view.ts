import { keptAtom } from "@/client/lib/kept-state";

/**
 * How much of each chat its row in the list shows: two lines (the title, then
 * the project, or the latest line for a chat under none), or the title alone.
 */
export type RowDensity = "one" | "two";

/** A kept density as this build reads it: the three lines earlier builds kept are two. */
function readDensity(value: unknown, initial: RowDensity): RowDensity {
  return value === "three"
    ? "two"
    : value === "one" || value === "two"
      ? value
      : initial;
}

/** How the side panel's All chats shows its rows, apart from the list's: the title alone until changed. */
export const sidePanelRowDensityAtom = keptAtom<RowDensity>(
  "view",
  "side-panel-chat-row-density.v1",
  "one",
  readDensity,
);

/** How the person likes the list's rows, the same in every window. */
export const rowDensityAtom = keptAtom<RowDensity>(
  "view",
  "chat-row-density.v1",
  "two",
  readDensity,
);

/** Whether the list puts a heading over each day's chats. */
export const groupByDayAtom = keptAtom(
  "view",
  "chat-list-day-groups.v1",
  false,
);
