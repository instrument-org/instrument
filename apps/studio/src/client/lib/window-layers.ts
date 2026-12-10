/**
 * The window's layers, bottom to top: the `z-index` of what stands on the
 * body over the window's own content and has to agree across files, among
 * them the web pages the pool stands there (`browser-pool.ts`). Classes name
 * them as `z-(--layer-menu)`; `globals.css` declares the same numbers as
 * `--layer-*`, and `window-layers.test.ts` holds the two equal. A `z-index`
 * that only orders siblings inside one component stays a plain number.
 */
export const WINDOW_LAYERS = {
  /** A shown page in a pane: over the window's content, under everything below. */
  page: 0,
  /** A dialog a page raised (`alert`, `confirm`), over its page. */
  pageDialog: 20,
  /** What the window floats over its tabs: the file info card, the upgrade intro's ring. */
  float: 40,
  /** The Quick Look panel and its backdrop. */
  look: 45,
  /** The page Quick Look shows, over its panel. */
  lookPage: 46,
  /** Menus, popovers, tooltips, dialogs and sheets. */
  menu: 50,
  /** What a drag shows of where it would land. */
  drag: 60,
  /**
   * A parked page, still laid out and painted: over everything, at next to no
   * opacity and taking no presses, so nothing in the window hides it from
   * Chromium's paint.
   */
  parked: 2_147_483_647,
} as const;
