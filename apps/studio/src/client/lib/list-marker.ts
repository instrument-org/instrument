/**
 * A list item's marker at the start of a line of a message: its indent, the
 * marker (a bullet, or a number and its delimiter), and the space after it.
 */
export const LIST_MARKER = /^( *)(?:([-*•])|(\d{1,3})([.)]))( +)/u;

/**
 * Measures text in an element's own font, for the hanging indent that lines a
 * list item's wrapped lines up under its first word (`message-list-line` in
 * globals.css). Undefined where the document has no canvas to measure with (a
 * jsdom test), and asking it for one only logs that it has none.
 */
export function textMeasureOf(element: Element) {
  const context =
    typeof CanvasRenderingContext2D === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d");
  if (!context) {
    return undefined;
  }
  const style = getComputedStyle(element);
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return (text: string) => context.measureText(text).width;
}

/** The variable `message-list-line` hangs a line by. */
export const LIST_HANG = "--message-list-hang";
