import type { TabVisit, WindowTab } from "@/client/atoms/window";
import type { VisitId } from "@instrument-org/workspace/client";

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
