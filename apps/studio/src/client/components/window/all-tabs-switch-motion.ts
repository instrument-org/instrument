import { WINDOW_CARD_GAP } from "@/shared/constants";

/**
 * All Tabs' switch: the pictures beside its list grow from the menu into the
 * places their tabs take in the window, then give way to the tabs
 * themselves. The pictures are the ones the menu already shows. They move on
 * transform and opacity alone and are on their way before the menu is closed
 * and the switch asked for, so that work, which holds the window's thread,
 * does not hold them. A plate in the ground's color covers
 * the group on screen meanwhile, so nothing of the change shows behind
 * them. None with reduced motion.
 */

/** How long the plate takes to cover the group, a picture to reach its tab's place, and the layer to give way there. */
const GROW = { coverMs: 80, fadeMs: 90, ms: 240 } as const;

const GROW_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** How many frames the pictures, grown, wait for their tabs to be drawn under them. */
const WAIT_FRAMES = 30;

/** Marks the layer the pictures grow in. */
const GROWING = "data-tab-pictures-growing";

/** Marks a picture beside the list with the tab it is of, for `takePictures`. */
export const TAB_PICTURE = "data-tab-picture";

function placeAt(element: HTMLElement, box: DOMRect) {
  element.style.left = `${box.left.toString()}px`;
  element.style.top = `${box.top.toString()}px`;
  element.style.width = `${box.width.toString()}px`;
  element.style.height = `${box.height.toString()}px`;
}

/** Whether `tab` is drawn in the window, up in the group on screen. */
const isDrawn = (tab: string) =>
  (document
    .querySelector(
      `[data-group-up] [data-group-side][data-tab-up="${CSS.escape(tab)}"] [data-side-page]`,
    )
    ?.getBoundingClientRect().width ?? 0) > 0;

/**
 * Where the window draws a tab group, read from the one on screen: from its
 * first side's card to its last's, and the gap between two cards, in
 * on-screen px. Any group comes up in the same place.
 */
function groupArea() {
  const cards = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-group-up] [data-group-side]",
    ),
  ];
  const first = cards[0];
  const last = cards.at(-1);
  if (!first || !last || first.offsetWidth === 0) {
    return undefined;
  }
  const box = first.getBoundingClientRect();
  return {
    bottom: box.bottom,
    // A card's width on screen over its layout width is the window's zoom.
    gap: WINDOW_CARD_GAP * (box.width / first.offsetWidth),
    left: box.left,
    right: last.getBoundingClientRect().right,
    top: box.top,
  };
}

/**
 * Copies the pictures under `holder` to a layer over the window and starts
 * them growing into the places their tabs will take there: each side as
 * wide as its share of the pictures' row, as tall as its picture was taken,
 * and down to the group's bottom edge, where a side's page ends. The
 * pictures under `holder` are hidden, their copies having left. Gives back
 * what runs the switch once they are on their way. Nothing unless every side
 * under `holder` has a picture and they are of `tabs`, the ones the switch
 * brings up, and no pictures are growing already.
 */
export function takePictures(holder: Element | null, tabs: readonly string[]) {
  const boxes = [
    ...(holder?.querySelectorAll<HTMLElement>(`[${TAB_PICTURE}]`) ?? []),
  ];
  const taken = boxes.flatMap((box) => {
    const tab = box.getAttribute(TAB_PICTURE);
    const image = box.querySelector("img");
    return tab !== null && image?.currentSrc && image.naturalWidth > 0
      ? [
          {
            from: box.getBoundingClientRect(),
            shape: image.naturalHeight / image.naturalWidth,
            src: image.currentSrc,
            tab,
          },
        ]
      : [];
  });
  const area = groupArea();
  if (
    area === undefined ||
    document.querySelector(`[${GROWING}]`) !== null ||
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
  layer.setAttribute(GROWING, "");
  const plate = document.createElement("div");
  plate.className = "absolute bg-ground";
  placeAt(
    plate,
    new DOMRect(
      area.left,
      area.top,
      area.right - area.left,
      area.bottom - area.top,
    ),
  );
  layer.append(plate);
  const room = area.right - area.left - area.gap * (taken.length - 1);
  const across = taken.reduce((sum, { from }) => sum + from.width, 0);
  let left = area.left;
  const cards = taken.map(({ from, shape, src }) => {
    const width = (room * from.width) / across;
    const height = Math.min(width * shape, area.bottom - area.top);
    const to = new DOMRect(left, area.bottom - height, width, height);
    left += width + area.gap;
    const card = document.createElement("div");
    card.className =
      "absolute origin-top-left overflow-hidden rounded-[10px] bg-background shadow-lg will-change-transform";
    placeAt(card, to);
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "sync";
    image.src = src;
    image.className = "block size-full object-cover object-top-left";
    card.append(image);
    layer.append(card);
    return { card, from, to };
  });
  document.body.append(layer);
  for (const box of boxes) {
    box.style.visibility = "hidden";
  }
  plate.animate(
    { opacity: [0, 1] },
    { duration: GROW.coverMs, easing: "ease-out", fill: "both" },
  );
  const landed = Promise.all(
    cards.map(({ card, from, to }) => {
      // The picture starts at the size it has beside the list, where it
      // covers its box.
      const scale = Math.max(from.width / to.width, from.height / to.height);
      return card
        .animate(
          {
            transform: [
              `translate(${(from.left - to.left).toString()}px, ${(from.top - to.top).toString()}px) scale(${scale.toString()})`,
              "none",
            ],
          },
          { duration: GROW.ms, easing: GROW_EASE, fill: "both" },
        )
        .finished.catch(() => undefined);
    }),
  );

  // The frame being waited on, if any.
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
  // The layer gives way once the tabs are drawn under the pictures.
  const settle = () => {
    let waited = 0;
    const check = () => {
      waited += 1;
      if (tabs.every(isDrawn) || waited > WAIT_FRAMES) {
        leave();
      } else {
        frame = requestAnimationFrame(check);
      }
    };
    check();
  };
  return (show: () => void) => {
    // Two frames on, the pictures are moving off the window's thread, which
    // the switch then takes.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        try {
          show();
        } finally {
          void landed.then(settle);
        }
      });
    });
  };
}
