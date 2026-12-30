import { keptAtom } from "@/client/lib/kept-state";

/** The sections of the side panel, in the order they stand until the person moves one. */
export const PANEL_SECTIONS = [
  "apps",
  "outsideLinks",
  "scheduled",
  "chats",
  "files",
  "web",
  "bookmarks",
] as const;

export type PanelSectionId = (typeof PANEL_SECTIONS)[number];

/** The sections in the order the person dragged them into, the same in every window and group; empty until they move one. */
export const keptPanelOrderAtom = keptAtom<readonly string[]>(
  "view",
  "side-panel-section-order.v1",
  [],
  (value, initial) =>
    Array.isArray(value)
      ? value.filter((each) => typeof each === "string")
      : initial,
);

/** The sections the person folded to their first row, the same in every window and group. */
export const keptFoldedSectionsAtom = keptAtom<readonly string[]>(
  "view",
  "side-panel-folded-sections.v1",
  [],
  (value, initial) =>
    Array.isArray(value)
      ? value.filter((each) => typeof each === "string")
      : initial,
);

/**
 * Every section once, in the order kept. One the kept order does not name,
 * added by a later release, stands after the section it follows by default.
 */
export function panelOrderOf(kept: readonly string[]): PanelSectionId[] {
  const order = [...new Set(kept)].flatMap(
    (name) => PANEL_SECTIONS.find((section) => section === name) ?? [],
  );
  for (const [at, section] of PANEL_SECTIONS.entries()) {
    if (!order.includes(section)) {
      const previous = PANEL_SECTIONS[at - 1];
      order.splice(
        previous === undefined ? 0 : order.indexOf(previous) + 1,
        0,
        section,
      );
    }
  }
  return order;
}

/** The order with `section` in front of `before`, or last without one. */
export function withSectionMoved(
  order: readonly PanelSectionId[],
  section: PanelSectionId,
  before: PanelSectionId | undefined,
): PanelSectionId[] {
  const rest = order.filter((each) => each !== section);
  const at = before === undefined ? rest.length : rest.indexOf(before);
  return [...rest.slice(0, at), section, ...rest.slice(at)];
}

/**
 * Which place among the other sections is nearest a held one whose top edge
 * is at `top`, 0 being ahead of them all. `heights` are the others' in order,
 * each with the gap under it.
 */
export function nearestPlace(top: number, heights: readonly number[]): number {
  let edge = 0;
  let place = 0;
  for (const height of heights) {
    if (top < edge + height / 2) {
      break;
    }
    edge += height;
    place += 1;
  }
  return place;
}
