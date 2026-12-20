/**
 * All Tabs' switch: the pictures beside its list grow from the menu into the
 * places their tabs take in the window, over the menu as it goes and the
 * group as it comes up, then give way to the tabs themselves. They are the
 * pictures the menu already shows, moved on transform alone. None with
 * reduced motion.
 */

/** How long a picture takes to reach its tab's place, and to give way there. */
const GROW = { fadeMs: 90, ms: 240 } as const;

const GROW_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** How many frames the pictures wait for their tabs to be drawn in the window. */
const WAIT_FRAMES = 12;

/** The corner a picture has beside the list (`rounded-lg`), in px. */
const PICTURE_CORNER_PX = 8;

/** Marks a picture beside the list with the tab it is of, for `takePictures`. */
export const TAB_PICTURE = "data-tab-picture";

function placeAt(element: HTMLElement, box: DOMRect) {
  element.style.left = `${box.left.toString()}px`;
  element.style.top = `${box.top.toString()}px`;
  element.style.width = `${box.width.toString()}px`;
  element.style.height = `${box.height.toString()}px`;
}

/** Where `tab` is drawn in the window once it is up in the group on screen. */
const placeOf = (tab: string) =>
  document
    .querySelector(
      `[data-group-up] [data-group-side][data-tab-up="${CSS.escape(tab)}"] [data-side-page]`,
    )
    ?.getBoundingClientRect();

/**
 * Copies the pictures under `holder` to a layer over the window, each where
 * it stands, and gives back what grows them into their tabs' places once
 * the switch has been asked for. Nothing unless every side there has a
 * picture and they are of `tabs`, the ones the switch brings up.
 */
export function takePictures(holder: Element | null, tabs: readonly string[]) {
  const boxes = [
    ...(holder?.querySelectorAll<HTMLElement>(`[${TAB_PICTURE}]`) ?? []),
  ];
  const taken = boxes.flatMap((box) => {
    const tab = box.getAttribute(TAB_PICTURE);
    const src = box.querySelector("img")?.currentSrc;
    return tab !== null && src
      ? [{ from: box.getBoundingClientRect(), src, tab }]
      : [];
  });
  if (
    taken.length === 0 ||
    taken.length !== boxes.length ||
    taken.length !== tabs.length ||
    taken.some(({ tab }) => !tabs.includes(tab)) ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return undefined;
  }
  const layer = document.createElement("div");
  layer.className = "pointer-events-none fixed inset-0 z-(--layer-drag)";
  const flights = taken.map(({ from, src, tab }) => {
    const card = document.createElement("div");
    card.className =
      "absolute origin-top-left overflow-hidden rounded-lg bg-background shadow-lg";
    placeAt(card, from);
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "sync";
    image.src = src;
    image.className = "block size-full object-cover object-top-left";
    card.append(image);
    layer.append(card);
    return { card, from, tab };
  });
  document.body.append(layer);

  // The frame the pictures are waiting on for their tabs, if any.
  let frame = 0;
  const leave = () => {
    cancelAnimationFrame(frame);
    const remove = () => {
      layer.remove();
    };
    layer
      .animate(
        { opacity: [1, 0] },
        { duration: GROW.fadeMs, easing: "ease-out", fill: "forwards" },
      )
      .finished.then(remove, remove);
  };
  return () => {
    let waited = 0;
    const grow = () => {
      const places = flights.map(({ tab }) => placeOf(tab));
      if (places.some((to) => to === undefined || to.width === 0)) {
        waited += 1;
        if (waited < WAIT_FRAMES) {
          frame = requestAnimationFrame(grow);
        } else {
          leave();
        }
        return;
      }
      const landed = flights.map(({ card, from }, at) => {
        const to = places[at];
        if (to === undefined) {
          return Promise.resolve();
        }
        placeAt(card, to);
        const scale = from.width / to.width;
        return card
          .animate(
            [
              {
                borderRadius: `${(PICTURE_CORNER_PX / scale).toString()}px`,
                transform: `translate(${(from.left - to.left).toString()}px, ${(from.top - to.top).toString()}px) scale(${scale.toString()}, ${(from.height / to.height).toString()})`,
              },
              { borderRadius: "0px", transform: "none" },
            ],
            { duration: GROW.ms, easing: GROW_EASE, fill: "both" },
          )
          .finished.catch(() => undefined);
      });
      void Promise.all(landed).then(leave);
    };
    frame = requestAnimationFrame(grow);
  };
}
