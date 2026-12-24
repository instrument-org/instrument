import { type PointerEvent } from "react";

/**
 * Titles an app's cell with its name as the pointer comes over it, while the
 * name under its icon is cut short, and with nothing while it shows whole.
 * The name is the cell's element marked `data-cell-name`.
 */
export function titleCutName({ currentTarget }: PointerEvent<HTMLElement>) {
  const name = currentTarget.querySelector("[data-cell-name]");
  if (name && name.scrollWidth > name.clientWidth) {
    currentTarget.title = name.textContent;
  } else {
    currentTarget.removeAttribute("title");
  }
}
