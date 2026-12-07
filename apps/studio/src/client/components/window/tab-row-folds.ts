/**
 * How a tab's row gives up its controls as it narrows, a rung at a time, so
 * the address keeps its room down to the narrowest side (`SIDE_WIDTH_MIN`).
 * Each rung is a `@container/tabrow` width: below it the control is out of
 * the row, and the row's ⋮ menu lists it in its place (`rowFoldsOf`), so a
 * control folds only in a row whose menu says so (`data-row-menu` on its
 * trigger). Back, reload, the address, ⋮ and the pane's close never fold.
 *
 * - Below 36rem: Downloads, while nothing downloads; and the pinned
 *   extensions' buttons and the shield, which the puzzle piece's menu lists
 *   (`PINNED_EXTENSIONS_FOLD`).
 * - Below 32rem: Forward.
 * - Below 28rem: Chat, the pane's New Tab, and the whole extensions group.
 * - Below 22rem: the bookmark star.
 *
 * Ahead of every rung, below 42rem a search field at the row's end folds to
 * its icon until it is asked for (`SEARCH_FIELD_FOLD`), in any row. Files'
 * four view buttons become one button with a menu below 50rem
 * (`FILES_VIEW_BUTTONS_PX`), and its view and sort go into its ⋯ with
 * Forward (`FILES_CONTROLS_FOLD_PX`).
 *
 * A control whose own menu or card is open stays in the row while it is, so
 * what it opens has it to hang from (`rowFold`'s `isHeld`).
 */
const ROW_FOLDS = {
  chat: "@max-[28rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
  downloads: "@max-[36rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
  extensions: "@max-[28rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
  forward: "@max-[32rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
  newTab: "@max-[28rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
  star: "@max-[22rem]/tabrow:group-has-[[data-row-menu]]/tabrow:hidden",
} as const;

/** A search field at the row's end, out of the row below 42rem until it is asked for. */
export const SEARCH_FIELD_FOLD = "@max-[42rem]/tabrow:hidden";

/** The icon a folded search field leaves, in the row only below 42rem. */
export const SEARCH_BUTTON_FOLD = "hidden @max-[42rem]/tabrow:grid";

/** The same width in px, for a search that measures its row (Files'). */
export const SEARCH_FOLD_PX = 672;

/** From this width of row, in px, Files shows its four view buttons; below it, one button with a menu. */
export const FILES_VIEW_BUTTONS_PX = 800;

/** Below this width of row, in px, Files' view and sort go into its ⋯ menu, with Forward's rung (32rem). */
export const FILES_CONTROLS_FOLD_PX = 512;

/** The pinned extensions' buttons and the shield, which fold into the puzzle piece's menu. */
export const PINNED_EXTENSIONS_FOLD = "@max-[36rem]/tabrow:hidden";

export type RowFold = keyof typeof ROW_FOLDS;

/** The attributes that mark a control as one its row folds, for `rowFoldsOf`. */
export function rowFold(fold: RowFold, isHeld = false) {
  return {
    className: isHeld ? undefined : ROW_FOLDS[fold],
    "data-row-fold": fold,
  };
}

/**
 * The controls the row around `inside` has folded away at its width, each
 * with its element: a `data-row-fold` control the row draws that is out of
 * sight. A control the row does not draw at all (no download yet, no pane
 * corner) is not listed.
 */
export function rowFoldsOf(
  inside: Element | null | undefined,
): Map<RowFold, HTMLElement> {
  const row = inside?.closest("[data-tab-location]");
  const folds = new Map<RowFold, HTMLElement>();
  if (!row) {
    return folds;
  }
  for (const element of row.querySelectorAll<HTMLElement>("[data-row-fold]")) {
    const fold = element.dataset.rowFold;
    if (isRowFold(fold) && !element.checkVisibility()) {
      folds.set(fold, element);
    }
  }
  return folds;
}

function isRowFold(value: string | undefined): value is RowFold {
  return value !== undefined && value in ROW_FOLDS;
}
