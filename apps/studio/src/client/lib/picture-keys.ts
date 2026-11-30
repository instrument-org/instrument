import {
  answerCommands,
  insideViewer,
  type ZoomChord,
} from "@/client/lib/keyboard-place";

/**
 * What the keyboard does to the picture holding it. A picture can hold the
 * keyboard from its own pane, from its zoom menu, or from the Quick Look panel
 * it fills, which keeps the keyboard on the panel itself.
 */
export type PictureKeys = {
  canPan: () => boolean;
  pan: (dx: number, dy: number) => void;
  zoom: (chord: PictureChord) => void;
};

export type PictureChord = ZoomChord;

const HOLDER_SELECTOR = "[data-picture-keys]";

const keysOf = new WeakMap<Element, PictureKeys>();

/**
 * Makes `element`, marked `data-picture-keys`, answer for a picture: its
 * arrows while it holds the keyboard, and the zoom chords as
 * `commandTarget` sends them.
 */
export function setPictureKeys(element: Element, keys: PictureKeys) {
  keysOf.set(element, keys);
  const stopZoom = answerCommands({
    answers: { zoom: keys.zoom },
    element: () => element,
  });
  return () => {
    keysOf.delete(element);
    stopZoom();
  };
}

/** The file viewer an element is in, its toolbar drawn outside it included. */
const viewerOf = (element: Element | null) =>
  insideViewer(element)?.closest("[data-find-surface]") ?? null;

/**
 * Makes the file viewer a zoom control is in (a PDF, a Word document, a
 * deck or a spreadsheet) answer the zoom chords with its own zoom, as a
 * picture does.
 */
export function setViewerZoomKeys(
  control: Element,
  zoom: PictureKeys["zoom"],
): () => void {
  const viewer = viewerOf(control);
  if (!viewer) {
    return () => {};
  }
  return answerCommands({ answers: { zoom }, element: () => viewer });
}

/** The picture whose arrows the keyboard means, for panning it. */
export function pictureHoldingKeyboard(): null | PictureKeys {
  const place = document.activeElement;
  const holder =
    place?.closest(HOLDER_SELECTOR) ??
    (place?.getAttribute("role") === "dialog"
      ? place.querySelector(HOLDER_SELECTOR)
      : null);
  return (holder && keysOf.get(holder)) ?? null;
}
