/** A visible character or picture, in reading order, with where it is drawn. */
interface Piece {
  bottom: number;
  isPicture: boolean;
  text: string;
  top: number;
}

/**
 * Every picture in `host` drawn on another line than what it touches, at each
 * of a run of widths of `box`: an icon left behind by its label, a bracket by
 * the chip it opens, a comma by the keys before it. A line can break on either
 * side of a picture with no space there, so each one has to be held.
 */
export function partedPictures(
  host: HTMLElement,
  pictures: string,
  box: HTMLElement = host,
) {
  const parted: string[] = [];
  for (let width = 200; width <= 440; width += 4) {
    box.style.width = `${width}px`;
    const pieces = piecesOf(host, pictures);
    for (const [index, piece] of pieces.entries()) {
      const next = pieces[index + 1];
      if (
        next &&
        (piece.isPicture || next.isPicture) &&
        piece.text.trim() &&
        next.text.trim() &&
        (piece.bottom <= next.top || next.bottom <= piece.top)
      ) {
        parted.push(`${width}px: ${piece.text} | ${next.text}`);
      }
    }
  }
  return parted;
}

function piecesOf(node: Node, pictures: string): Piece[] {
  if (node instanceof Text) {
    // Zero size is how the Markdown editor hides a folded link's address.
    const parent = node.parentElement;
    if (!parent || getComputedStyle(parent).fontSize === "0px") {
      return [];
    }
    return node.data.split("").flatMap((text, index) => {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const box = range.getClientRects()[0];
      // A space at a line's end has no width, and still parts what it is between.
      return box && (box.width > 0 || !text.trim())
        ? [{ bottom: box.bottom, isPicture: false, text, top: box.top }]
        : [];
    });
  }
  if (node instanceof Element && node.matches(pictures)) {
    const box = node.getBoundingClientRect();
    return box.width
      ? [{ bottom: box.bottom, isPicture: true, text: "picture", top: box.top }]
      : [];
  }
  return [...node.childNodes].flatMap((child) => piecesOf(child, pictures));
}
