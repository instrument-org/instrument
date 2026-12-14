/**
 * A page's own sidebar beside what it shows (Settings, History, Files): a
 * shade darker than the page, with a hairline at its edge. The side the
 * line is on is the page's to give (`border-r`, `border-b`). The fill is
 * see-through, so a sidebar that slides over the page keeps its own.
 */
export const PAGE_SIDEBAR_CLASS =
  "border-foreground/7 bg-foreground/2.5 dark:bg-black/20";

/** The hairline under the tab's bar on a page with a sidebar of its own. */
export const PAGE_TOP_RULE_CLASS = "border-t border-foreground/7";
