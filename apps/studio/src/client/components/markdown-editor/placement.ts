import { cssZoomOf } from "@/client/lib/middle-truncate";

/**
 * Calls back each time Crepe places one of its floating elements, named by
 * its class: the selection toolbar, the block handle. Crepe appends them on
 * its first update and places them by writing `left`/`top` and `data-show`,
 * so every placement shows up as an attribute change somewhere under the
 * editor's root. Returns the teardown.
 */
export function watchPlacement(
  root: HTMLElement,
  className: string,
  onPlace: (element: HTMLElement) => void,
): () => void {
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      if (
        target instanceof HTMLElement &&
        target.classList.contains(className)
      ) {
        onPlace(target);
      }
    }
  });
  observer.observe(root, {
    attributeFilter: ["style", "data-show"],
    subtree: true,
  });
  return () => {
    observer.disconnect();
  };
}

/**
 * Puts a menu or popover on the body in a box of its own, drawn at the zoom
 * `beside` is drawn at. The body is outside the app's zoom, so the box is
 * what floating-ui measures and `placeFloat` moves, in on-screen px, and what
 * is in it zooms itself, with `--content-zoom` to divide a window length by.
 * Taking the box off the body takes the float with it.
 */
export function mountFloat(float: HTMLElement, beside: Element): HTMLElement {
  const zoom = String(cssZoomOf(beside));
  float.style.setProperty("zoom", zoom);
  float.style.setProperty("--content-zoom", zoom);
  const box = document.createElement("div");
  box.className = "md-float";
  box.append(float);
  document.body.append(box);
  return box;
}

/** Moves a float's box to where floating-ui says it goes. */
export function placeFloat(
  box: HTMLElement,
  { x, y }: { x: number; y: number },
) {
  box.style.left = `${String(x)}px`;
  box.style.top = `${String(y)}px`;
}
