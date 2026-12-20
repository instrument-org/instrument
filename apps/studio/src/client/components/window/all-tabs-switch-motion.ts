import { TOOLBAR_HEIGHT, WINDOW_CARD_GAP } from "@/shared/constants";

/**
 * All Tabs' switch: the pictures beside its list grow from the menu into the
 * places their tabs take in the window, then give way to the tabs
 * themselves. The pictures are the ones the menu already shows. They move on
 * transform and opacity alone and are on their way before the menu is closed
 * and the switch asked for, so that work, which holds the window's thread,
 * does not hold them. A plate in the ground's color covers
 * the group on screen meanwhile, so nothing of the change shows behind
 * them, and the menu fades out with it. None with reduced motion.
 */

/** How long the plate takes to cover the group and the menu to fade, a picture to reach its tab's place, and the layer to give way there. */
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
 * first side's card to its last's, the gap between two cards, and how tall
 * a side's row of tabs stands over its page, in on-screen px. Any group
 * comes up in the same place.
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
  // A card's width on screen over its layout width is the window's zoom.
  const zoom = box.width / first.offsetWidth;
  return {
    bottom: box.bottom,
    gap: WINDOW_CARD_GAP * zoom,
    left: box.left,
    right: last.getBoundingClientRect().right,
    tabsRow: TOOLBAR_HEIGHT * zoom,
    top: box.top,
  };
}

/**
 * Copies the pictures under `holder` to a layer over the window and starts
 * them growing into the places their tabs will take there, the menu around
 * `holder` fading out under them. A picture lands as tall as its side's
 * page, under the side's row of tabs when it has one, and as wide as that
 * makes it: the width of its side when it was taken at this size, and
 * narrower or wider, in the middle of its side, when the side was another
 * width then, so what it shows is the size the page shows it. The group's
 * area cuts what is wider. The pictures under `holder` are hidden, their
 * copies having left. Gives back what runs the switch once they are on
 * their way. Nothing unless every side under `holder` has a picture and
 * they are of `sides`, the group's sides with the tabs the switch brings up,
 * and no pictures are growing already.
 */
export function takePictures(
  holder: Element | null,
  sides: readonly { hasTabsRow: boolean; tab: string }[],
) {
  const boxes = [
    ...(holder?.querySelectorAll<HTMLElement>(`[${TAB_PICTURE}]`) ?? []),
  ];
  const taken = boxes.flatMap((box) => {
    const side = sides.find(
      (each) => each.tab === box.getAttribute(TAB_PICTURE),
    );
    const image = box.querySelector("img");
    return side !== undefined && image?.currentSrc && image.naturalWidth > 0
      ? [
          {
            from: box.getBoundingClientRect(),
            hasTabsRow: side.hasTabsRow,
            height: image.naturalHeight,
            src: image.currentSrc,
            width: image.naturalWidth,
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
    taken.length !== sides.length ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return undefined;
  }
  const layer = document.createElement("div");
  layer.className = "pointer-events-none fixed inset-0 z-(--layer-drag)";
  layer.setAttribute(GROWING, "");
  const whole = new DOMRect(
    area.left,
    area.top,
    area.right - area.left,
    area.bottom - area.top,
  );
  const plate = document.createElement("div");
  plate.className = "absolute bg-ground";
  placeAt(plate, whole);
  // What the pictures grow in: the group's area, which cuts them when each
  // starts inside it, the menu standing over the group.
  const within = document.createElement("div");
  placeAt(within, whole);
  within.className = taken.every(
    ({ from }) =>
      from.left >= area.left &&
      from.right <= area.right &&
      from.top >= area.top &&
      from.bottom <= area.bottom,
  )
    ? "absolute overflow-hidden rounded-[10px]"
    : "absolute";
  layer.append(plate, within);
  const room = whole.width - area.gap * (taken.length - 1);
  const across = taken.reduce((sum, { from }) => sum + from.width, 0);
  let left = 0;
  const cards = taken.map(({ from, hasTabsRow, height, src, width }) => {
    const side = (room * from.width) / across;
    const top = hasTabsRow ? area.tabsRow : 0;
    const to = new DOMRect(
      left + (side - ((whole.height - top) * width) / height) / 2,
      top,
      ((whole.height - top) * width) / height,
      whole.height - top,
    );
    left += side + area.gap;
    const card = document.createElement("div");
    card.className =
      "absolute origin-top-left overflow-hidden rounded-[10px] bg-background shadow-lg will-change-transform";
    placeAt(card, to);
    const image = document.createElement("img");
    image.alt = "";
    image.decoding = "sync";
    image.src = src;
    image.className = "block size-full";
    card.append(image);
    within.append(card);
    // The picture starts at the size it has beside the list, where it
    // covers its box from the box's top left corner.
    const scale =
      Math.max(from.width / width, from.height / height) / (to.width / width);
    return {
      card,
      start: `translate(${(from.left - area.left - to.left).toString()}px, ${(from.top - area.top - to.top).toString()}px) scale(${scale.toString()})`,
    };
  });
  document.body.append(layer);
  for (const box of boxes) {
    box.style.visibility = "hidden";
  }
  const cover = { duration: GROW.coverMs, easing: "ease-out" } as const;
  plate.animate({ opacity: [0, 1] }, { ...cover, fill: "both" });
  const menu = holder?.closest<HTMLElement>('[role="dialog"]');
  const dim = menu?.previousElementSibling;
  const fades = [
    menu,
    dim instanceof HTMLElement && dim.matches('[data-slot="dialog-overlay"]')
      ? dim
      : undefined,
  ].flatMap((each) =>
    each ? [each.animate({ opacity: 0 }, { ...cover, fill: "forwards" })] : [],
  );
  const landed = Promise.all(
    cards.map(({ card, start }) =>
      card
        .animate(
          { transform: [start, "none"] },
          { duration: GROW.ms, easing: GROW_EASE, fill: "both" },
        )
        .finished.catch(() => undefined),
    ),
  );

  // The frame being waited on, if any.
  let frame = 0;
  const leave = () => {
    cancelAnimationFrame(frame);
    const remove = () => {
      layer.remove();
      // A menu the switch left open is shown again; one it closed goes with
      // its fade.
      if (menu?.dataset.state === "open") {
        for (const fade of fades) {
          fade.cancel();
        }
      }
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
      if (sides.every(({ tab }) => isDrawn(tab)) || waited > WAIT_FRAMES) {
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
