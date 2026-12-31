/** How long a picture stays at most, over a document that never gets ready. */
const LONGEST_MS = 3000;

/**
 * Lays a picture of `element` over it until `isReady`, asked each frame, says
 * what is under it can be seen. For a document its library clears and draws
 * from the start when the file is saved, which would otherwise flash empty and
 * show its top on the way back to the reader's place.
 *
 * `element` fills its parent, and so does the picture. Presses and scrolls go
 * through to what is under it. Answers a way to take it down sooner.
 */
export function holdPicture(element: HTMLElement, isReady: () => boolean) {
  const host = element.parentElement;
  if (!host || element.clientHeight === 0) {
    return () => {
      // Nothing on screen to hold.
    };
  }
  const copy = element.cloneNode(true) as HTMLElement;
  const picture = document.createElement("div");
  picture.className =
    "pointer-events-none absolute inset-0 z-10 overflow-hidden bg-background";
  picture.dataset.heldPicture = "";
  picture.ariaHidden = "true";
  picture.inert = true;
  picture.append(copy);

  // A copy has neither what a canvas shows nor where a scroller is.
  const canvases = copy.querySelectorAll("canvas");
  for (const [index, canvas] of element.querySelectorAll("canvas").entries()) {
    if (canvas.width > 0 && canvas.height > 0) {
      canvases[index]?.getContext("2d")?.drawImage(canvas, 0, 0);
    }
  }
  const copies = [copy, ...copy.querySelectorAll("*")];
  const scrolled = [element, ...element.querySelectorAll("*")].flatMap(
    ({ scrollLeft, scrollTop }, index) =>
      scrollLeft !== 0 || scrollTop !== 0
        ? [{ copied: copies[index], scrollLeft, scrollTop }]
        : [],
  );
  host.append(picture);
  for (const { copied, scrollLeft, scrollTop } of scrolled) {
    copied?.scrollTo({ behavior: "instant", left: scrollLeft, top: scrollTop });
  }

  const until = performance.now() + LONGEST_MS;
  let frame = 0;
  const letGo = () => {
    cancelAnimationFrame(frame);
    picture.remove();
    // Chromium keeps a canvas's memory until it is collected, unless emptied.
    for (const canvas of canvases) {
      canvas.width = 0;
    }
  };
  const look = () => {
    if (isReady() || performance.now() > until) {
      letGo();
    } else {
      frame = requestAnimationFrame(look);
    }
  };
  frame = requestAnimationFrame(look);
  return letGo;
}
