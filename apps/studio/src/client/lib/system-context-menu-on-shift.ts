/**
 * Shift with a right click shows the system's own context menu anywhere in the
 * window, over a surface that draws a menu of its own too, as Firefox does over
 * a page. In developer mode that menu ends with Inspect Element.
 *
 * Caught on the window before React's listeners on the root, and stopped
 * there without being canceled: the surface's handler never runs, and the
 * right click reaches the main process's menu as it would over a surface with
 * no handler.
 */
export function initSystemContextMenuOnShift(target: Window = window) {
  const passToSystem = (event: MouseEvent) => {
    if (event.shiftKey) {
      event.stopPropagation();
    }
  };
  target.addEventListener("contextmenu", passToSystem, { capture: true });
  return () => {
    target.removeEventListener("contextmenu", passToSystem, { capture: true });
  };
}
