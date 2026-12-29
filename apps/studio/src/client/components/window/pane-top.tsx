import { createContext, type ReactNode, use } from "react";

/**
 * What a pane of one tab puts in its tab's own top row, since it draws no
 * strip: the sidebar's toggle at the row's start, for the window's first
 * pane, and its corner (+, split or ×, and the window's own end) at the
 * row's end. With no strip it has no tab to right-click either, so the
 * tab's menu comes up from a right click on the row's field, and where the
 * menu can put the tab heads the page's ⋮ menu. Absent where the pane has a
 * strip, which holds them itself.
 */
export interface PaneTop {
  corner: ReactNode;
  lead: ReactNode;
  /** Where the tab's menu can put the tab, for the top of the page's ⋮ menu (`OneTabPlaceItems`). */
  placeItems: ReactNode;
  /** The tab's menu (`OneTabMenu`), given what the tab is called, which a bookmark of it is named. */
  tabMenu: (title: string) => ReactNode;
}

export const PaneTopContext = createContext<null | PaneTop>(null);

/**
 * Each pane top by its row's element: a page's controls are drawn into the
 * row from the window's browser, outside the pane's context, so the page's
 * ⋮ menu finds the pane's top by the row it opens from (`useFoldedRowItems`).
 */
const topsOfRows = new WeakMap<Element, PaneTop>();

/** The pane top whose row `row` is, as the row last drew. */
export function paneTopOfRow(row: Element): PaneTop | undefined {
  return topsOfRows.get(row);
}

/** Keeps `top` as the pane top whose row `row` is, for `paneTopOfRow`. */
export function keepPaneTopOfRow(row: Element, top: null | PaneTop) {
  if (top) {
    topsOfRows.set(row, top);
  } else {
    topsOfRows.delete(row);
  }
}

/** The pane's top row ends, where the tab's row is the pane's top (`PaneTop`). */
export function usePaneTop(): null | PaneTop {
  return use(PaneTopContext);
}

/**
 * A row at its pane's top, or the one right under the pane's strip: the
 * window moves by it, as by a strip, and its controls still take a press.
 */
export const PANE_TOP_ROW =
  "[-webkit-app-region:drag] [&_a]:[-webkit-app-region:no-drag] [&_button]:[-webkit-app-region:no-drag] [&_input]:[-webkit-app-region:no-drag] [&_[contenteditable]]:[-webkit-app-region:no-drag] [&_[role=button]]:[-webkit-app-region:no-drag] [&_[draggable=true]]:[-webkit-app-region:no-drag]";
