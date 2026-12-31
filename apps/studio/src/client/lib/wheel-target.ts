/** What a menu, dialog or popover drawn over a page or a chat is inside, whose wheel is its own. */
export const OVER_WINDOW_UI =
  '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [data-radix-popper-content-wrapper]';

/** An element as a log names it: its tag, id and first few classes. */
export function describeElement(element: Element) {
  const id = element.id ? `#${element.id}` : "";
  const classes = [...element.classList]
    .slice(0, 4)
    .map((name) => `.${name}`)
    .join("");
  return `${element.tagName.toLowerCase()}${id}${classes}`.slice(0, 200);
}
