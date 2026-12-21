import { TOOLBAR_HEIGHT, WINDOW_CARD_GAP } from "@/shared/constants";

/**
 * All Tabs' switch: the pictures beside its list grow from the menu into the
 * places their tabs take in the window, then give way to the tabs
 * themselves. The pictures are the ones the menu already shows. They move on
 * transform and opacity alone and are on their way before the menu is closed
 * and the switch asked for, so that work, which holds the window's thread,
 * does not hold them. A plate in the ground's color covers
 * the group on screen meanwhile, so nothing of the change shows behind
 * them, and the menu goes out of sight at once, since the pictures and the
 * plate stand over part of it. Where the pictures land is worked out
 * before the switch, from the group on screen and how much wider or
 * narrower the side panel leaves the one coming up. None with reduced
 * motion.
 */

/** How long a picture takes to reach its tab's place, and the layer to give way there. */
const GROW = { fadeMs: 90, ms: 240 } as const;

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

/** The page of `tab`'s side, where the tab is up in the group on screen. */
const pageOf = (tab: string) =>
  document.querySelector(
    `[data-group-up] [data-group-side][data-tab-up="${CSS.escape(tab)}"] [data-side-page]`,
  );

/**
 * Where the window draws a tab group, read from the one on screen: from its
 * first side's card to its last's, the gap between two cards, and how tall
 * a side's row of tabs stands over its page, in on-screen px, and the
 * window's zoom. Another group comes up in the same place unless its side
 * panel is open where this one's is not, or the other way round.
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
    zoom,
  };
}

/**
 * Copies the pictures under `holder` to a layer over the window and starts
 * them growing into the places their tabs will take there, the menu around
 * `holder` out of sight under them. A picture lands as tall as its side's
 * page, under the side's row of tabs when it has one, and as wide as that
 * makes it: the width of its side when it was taken at this size, and
 * narrower or wider, in the middle of its side, when the side was another
 * width then, so what it shows is the size the page shows it. The group's
 * area cuts what is wider. That area is the one of the group on screen,
 * `widerBy` layout px wider at its far edge, and two sides share it as
 * `leftWidth` says: the left side's width where the two have `room` between
 * them, both in layout px. The pictures under `holder`
 * are hidden, their copies having left. Gives back what runs the switch
 * once they are on their way. Nothing unless every side under `holder` has
 * a picture and they are of `sides`, the group's sides with the tabs the
 * switch brings up, and no pictures are growing already.
 */
export function takePictures(
  holder: Element | null,
  sides: readonly { hasTabsRow: boolean; tab: string }[],
  {
    leftWidth,
    widerBy,
  }: { leftWidth: (room: number) => number; widerBy: number },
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
            tab: side.tab,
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
  const right = area.right + widerBy * area.zoom;
  const whole = new DOMRect(
    area.left,
    area.top,
    right - area.left,
    area.bottom - area.top,
  );
  // Covers the group on screen and the one coming up, whichever is wider.
  const plate = document.createElement("div");
  plate.className = "absolute bg-ground";
  placeAt(
    plate,
    new DOMRect(
      area.left,
      area.top,
      Math.max(area.right, right) - area.left,
      whole.height,
    ),
  );
  // What the pictures grow in: the area of the group coming up, which cuts
  // them when each starts inside it, the menu standing over the group.
  const within = document.createElement("div");
  placeAt(within, whole);
  within.className = taken.every(
    ({ from }) =>
      from.left >= area.left &&
      from.right <= right &&
      from.top >= area.top &&
      from.bottom <= area.bottom,
  )
    ? "absolute overflow-hidden rounded-pane"
    : "absolute";
  layer.append(plate, within);
  const room = whole.width - area.gap * (taken.length - 1);
  const leftSide = leftWidth(room / area.zoom) * area.zoom;
  let left = 0;
  const cards = taken.map(
    ({ from, hasTabsRow, height, src, tab, width }, at) => {
      const side =
        taken.length === 2 ? (at === 0 ? leftSide : room - leftSide) : room;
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
        "absolute origin-top-left overflow-hidden rounded-pane bg-background shadow-lg will-change-transform";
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
        tab,
        start: `translate(${(from.left - area.left - to.left).toString()}px, ${(from.top - area.top - to.top).toString()}px) scale(${scale.toString()})`,
      };
    },
  );
  document.body.append(layer);
  for (const box of boxes) {
    box.style.visibility = "hidden";
  }
  const menu = holder?.closest<HTMLElement>('[role="dialog"]');
  const dim = menu?.previousElementSibling;
  // Held out of sight by an animation, which goes with the menu when it
  // closes and can be taken back off one that did not.
  const hidden = [
    menu,
    dim instanceof HTMLElement && dim.matches('[data-slot="dialog-overlay"]')
      ? dim
      : undefined,
  ].flatMap((each) =>
    each
      ? [each.animate({ opacity: 0 }, { duration: 0, fill: "forwards" })]
      : [],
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
      // A menu the switch left open is shown again.
      if (menu?.dataset.state === "open") {
        for (const each of hidden) {
          each.cancel();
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
  // The layer gives way once the pictures have landed and the tabs have
  // been drawn under them for two frames, the second for a side panel the
  // window brings in a frame after the group.
  const watch = () => {
    let drawnFor = 0;
    let waited = 0;
    const check = () => {
      drawnFor = cards.every(({ tab }) => pageOf(tab) !== null)
        ? drawnFor + 1
        : 0;
      waited += 1;
      if (drawnFor > 1 || waited > WAIT_FRAMES) {
        leave();
      } else {
        frame = requestAnimationFrame(check);
      }
    };
    void landed.then(check);
  };
  return (show: () => void) => {
    // Two frames on, the pictures are moving off the window's thread, which
    // the switch then takes.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        try {
          show();
        } finally {
          watch();
        }
      });
    });
  };
}
