/** An element's top in the viewport's scroll coordinates, in layout px. */
export function scrollTopOf(element: HTMLElement, viewport: HTMLElement) {
  return layoutTop(element) - layoutTop(viewport) - viewport.clientTop;
}

function layoutTop(element: HTMLElement) {
  let top = 0;
  for (
    let at: Element | null = element;
    at instanceof HTMLElement;
    at = at.offsetParent
  ) {
    top += at.offsetTop;
  }
  return top;
}
