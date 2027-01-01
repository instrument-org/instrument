/**
 * A right-click on a local page whose menu's Comment… was picked. The point
 * is from the window's corner, in the window's px, as Electron tells it.
 */
export interface PagePress {
  /** What the page has selected: on a Mac, at least the word pressed. */
  selectionText: string;
  x: number;
  y: number;
}

/**
 * A spot of a local page a person right-clicked to comment on, as main read
 * it from the page.
 */
export interface PageSpot {
  /** Where it is, in the window's px from the page's corner. */
  box: { height: number; width: number; x: number; y: number };
  /** How the agent finds it in the page's document. */
  context: string;
  /** The words there, if it has any. */
  excerpt: string;
  /** What it is, as a person says it: "Heading", "Picture". */
  target: string;
}
