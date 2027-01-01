/**
 * The list of what links from outside the app opened, as every window shows
 * it: the files, folders and web pages those links named, each once, newest
 * first. The main process owns it (`electron-main/outside-links/`), over a
 * synced store. It is behind the `outside_links` flag.
 */

/** The words that name the list wherever a person reads them. Nothing stored is made from these. */
export const OUTSIDE_LINKS_LABELS = {
  /** The whole list, over it. */
  all: "All links",
  /** The menu row that empties the list. */
  clear: "Clear All Links",
  /** The tab group links open in. */
  group: "Recent links",
  /** The side panel's section of the newest. */
  recent: "Recent links",
  /** What a screen reader calls the section's See all. */
  seeAll: "See all links",
  /** The menu row that takes one off the list. */
  remove: "Remove from Links",
} as const;

/** One file, folder or web page a link opened. */
export interface OutsideLinkItem {
  /** When a link last opened it, in ms. */
  at: number;
  /** Whether it is the copy the app kept of a hosted page, which opens as a page though it is marked as downloaded. */
  hosted?: true;
  /** What one name goes by across every computer. */
  id: string;
  /** The `group` the link named, which the list groups by as its topic. */
  topic?: string;
  /** A web address, or a file's or folder's `file://` address on this computer. */
  url: string;
}
